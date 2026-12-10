import { getMujoco, PolicySimulation } from './policy.js?v=c11efccc7168';
import { readDenseActor } from './velocity-policy.js?v=ce8a4c6230bd';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const elu = value => value < 0 ? Math.expm1(value) : value;
const STEP = 0.02;

export async function createJointWalking(id) {
  const assets = new URL(`../assets/${id}/`, import.meta.url);
  const read = async (filename, type) => {
    const response = await fetch(new URL(filename, assets));
    if (!response.ok) throw new Error(`Could not load ${id}/${filename} (${response.status}).`);
    return response[type]();
  };
  const [mj, xml, settings, weights] = await Promise.all([
    getMujoco(), read('dynamics.xml', 'text'), read('controller.json', 'json'), read('policy.f32', 'arrayBuffer'),
  ]);
  return id === 'oli' ? new OliWalking(mj, xml, settings, weights) : new ErgoWalking(mj, xml, settings, weights);
}

class JointWalking extends PolicySimulation {
  constructor(mj, xml, settings, actor) {
    super(mj, new mj.MjVFS(), xml, actor);
    const robot = new DOMParser().parseFromString(xml, 'application/xml');
    this.joints = [...robot.querySelectorAll('worldbody joint')]
      .filter(joint => joint.getAttribute('type') !== 'free').map(joint => joint.getAttribute('name'));
    const motors = [...robot.querySelectorAll('actuator motor')].map(motor => motor.getAttribute('joint'));
    this.jointOrder = settings.joints.map(name => this.joints.indexOf(name));
    this.motorOrder = settings.joints.map(name => motors.indexOf(name));
    this.config = settings;
  }

  matchesModel(model) {
    const count = this.config.joints.length;
    return this.joints.length === count && model.nq === count + 7 && model.nv === count + 6 && model.nu === count
      && this.jointOrder.every(index => index >= 0) && this.motorOrder.every(index => index >= 0);
  }

  reset([x, floor, z]) {
    const { mj, model, data, config } = this;
    mj.mj_resetData(model, data);
    data.qpos[0] = x;
    data.qpos[1] = -z;
    this.jointOrder.forEach((address, i) => { data.qpos[7 + address] = config.stand[i]; });
    mj.mj_forward(model, data);

    let bottom = Infinity;
    for (const name of config.feet) {
      const geom = mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, name);
      if (geom < 0) throw new Error(`The walking model is missing its ${name} foot collider.`);
      let height = data.geom_xpos[3 * geom + 2];
      for (let axis = 0; axis < 3; axis++) {
        height -= Math.abs(data.geom_xmat[9 * geom + 6 + axis]) * model.geom_size[3 * geom + axis];
      }
      bottom = Math.min(bottom, height);
    }
    data.qpos[2] += floor - bottom;
    this.standingHeight = data.qpos[2];
    this.fallen = false;
    mj.mj_forward(model, data);
  }

  checkFall() {
    const position = this.data.qpos;
    this.fallen = !Number.isFinite(position[2]) || position[2] < this.standingHeight - 0.30
      || 1 - 2 * (position[4] ** 2 + position[5] ** 2) < 0.5;
  }
}

class OliWalking extends JointWalking {
  constructor(mj, xml, settings, weights) {
    super(mj, xml, settings, readDenseActor(weights, [510, 512, 256, 128, 31]));
    this.timestep = 0.001;
    this.history = new Float32Array(510);
    this.actions = new Float64Array(31);
  }

  reset(spawn) {
    super.reset(spawn);
    this.actions.fill(0);
    this.historyInitialized = false;
  }

  readObservation(forward, turn) {
    const { history, config, data, jointOrder, actions } = this;
    const [w, x, y, z] = data.qpos.subarray(3, 7);
    history.copyWithin(102, 0, 408);
    history.set([0.25 * data.qvel[3], 0.25 * data.qvel[4], 0.25 * data.qvel[5],
      2 * (w * y - x * z), -2 * (w * x + y * z), 2 * (x * x + y * y) - 1,
      clamp(forward, -config.max_vx, config.max_vx), 0, clamp(turn, -config.max_vz, config.max_vz)]);
    jointOrder.forEach((index, i) => {
      history[9 + i] = data.qpos[7 + index] - config.default_angle[i];
      history[40 + i] = 0.05 * data.qvel[6 + index];
      history[71 + i] = actions[i];
    });
    if (!this.historyInitialized) {
      for (let frame = 1; frame < 5; frame++) history.copyWithin(frame * 102, 0, 102);
      this.historyInitialized = true;
    }
    actions.set(this.actor.evaluate(history).map(action => clamp(action, -100, 100)));
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    const { data, model, config, jointOrder, motorOrder, actions } = this;
    const { default_angle: rest, action_scale: scale, user_torque_limit: limits, kp, kd } = config;
    // LimX's controller uses 100 Hz inference and 1 kHz motor control.
    for (let tick = 0; tick < 2; tick++) {
      this.readObservation(forward, turn);
      for (let substep = 0; substep < 10; substep++) {
        jointOrder.forEach((address, i) => {
          const error = data.qpos[7 + address] - rest[i];
          const damping = kd[i] * data.qvel[6 + address];
          const limit = 0.95 * limits[i];
          actions[i] = clamp(actions[i], (error + (damping - limit) / kp[i]) / scale[i],
            (error + (damping + limit) / kp[i]) / scale[i]);
          data.ctrl[motorOrder[i]] = kp[i] * (scale[i] * actions[i] - error) - damping;
        });
        this.mj.mj_step(model, data);
      }
    }
    this.checkFall();
  }
}

// The released IIT network mixes four experts before each motion layer's activation.
export class MannActor {
  constructor(buffer) {
    const values = new Float32Array(buffer);
    let offset = 0;
    const take = size => {
      const start = offset;
      offset += size;
      return values.subarray(start, offset);
    };
    const layers = (sizes, experts) => sizes.slice(1).map((count, i) => ({
      weight: take(experts * count * sizes[i]), bias: take(experts * count), output: new Float32Array(count),
    }));
    this.inputScale = take(124);
    this.inputBias = take(124);
    this.gate = layers([124, 32, 32, 4], 1);
    this.motion = layers([124, 512, 512, 91], 4);
    this.outputScale = take(91);
    this.outputBias = take(91);
    this.normalized = new Float32Array(124);
    this.output = new Float32Array(91);
    if (values.length !== offset) throw new Error('Invalid ergoCub walking weights.');
  }

  evaluate(input) {
    for (let i = 0; i < input.length; i++) this.normalized[i] = input[i] * this.inputScale[i] + this.inputBias[i];
    let hidden = this.normalized;
    for (let layer = 0; layer < this.gate.length; layer++) {
      const { weight, bias, output } = this.gate[layer];
      for (let row = 0; row < output.length; row++) {
        let sum = bias[row];
        const offset = row * hidden.length;
        for (let j = 0; j < hidden.length; j++) sum += weight[offset + j] * hidden[j];
        output[row] = layer === this.gate.length - 1 ? sum : elu(sum);
      }
      hidden = output;
    }
    const mixing = hidden;
    const max = Math.max(...mixing);
    let total = 0;
    for (let i = 0; i < mixing.length; i++) {
      mixing[i] = Math.exp(mixing[i] - max);
      total += mixing[i];
    }
    for (let i = 0; i < mixing.length; i++) mixing[i] /= total;

    hidden = this.normalized;
    for (let layer = 0; layer < this.motion.length; layer++) {
      const { weight, bias, output } = this.motion[layer];
      const width = hidden.length;
      const pitch = output.length * width;
      output.fill(0);
      for (let expert = 0; expert < mixing.length; expert++) {
        for (let row = 0; row < output.length; row++) {
          let sum = bias[expert * output.length + row];
          const offset = expert * pitch + row * width;
          for (let j = 0; j < width; j++) sum += weight[offset + j] * hidden[j];
          output[row] += mixing[expert] * sum;
        }
      }
      if (layer < this.motion.length - 1) for (let i = 0; i < output.length; i++) output[i] = elu(output[i]);
      hidden = output;
    }
    for (let i = 0; i < this.output.length; i++) this.output[i] = hidden[i] * this.outputScale[i] + this.outputBias[i];
    return this.output;
  }
}

class ErgoWalking extends JointWalking {
  constructor(mj, xml, settings, weights) {
    super(mj, xml, settings, new MannActor(weights));
    this.input = new Float32Array(124);
    this.prediction = new Float32Array(91);
    this.history = Array.from({ length: 51 }, () => new Float64Array(5));
    this.kp = settings.joints.map(name => /hip|knee/.test(name) ? 185 : name.includes('ankle') ? 110 : 53);
    this.kd = settings.joints.map(name => /hip|knee/.test(name) ? 9 : name.includes('ankle') ? 5 : 2.8);
  }

  reset(spawn) {
    super.reset(spawn);
    this.mass = this.model.body_mass.reduce((sum, mass) => sum + mass, 0);
    this.speed = this.turn = this.yaw = this.heading = this.sample = 0;
    this.prediction.fill(0);
    for (let i = 12; i < 24; i += 2) this.prediction[i] = 1;
    this.prediction.set(this.config.stand, 36);
    this.history.forEach(row => row.set([spawn[0], -spawn[2], 0, 0, 0]));
  }

  updateTrajectory() {
    const { input, prediction, history, yaw, speed, turn } = this;
    const [px, py] = this.data.qpos;
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    for (let i = 0; i < 6; i++) {
      const [x, y, angle, dx, dy] = history[(this.sample + 10 * i) % history.length];
      // The network consumes six measured samples and six projected samples, in the pelvis heading frame.
      const column = 2 * i;
      input.set([cosine * (x - px) + sine * (y - py), -sine * (x - px) + cosine * (y - py)], column);
      input.set([Math.cos(angle - yaw), Math.sin(angle - yaw)], 24 + column);
      input.set([cosine * dx + sine * dy, -sine * dx + cosine * dy], 48 + column);

      const time = (i + 1) / 6;
      const angleGoal = turn * time;
      const desired = [speed * time * Math.cos(angleGoal / 2), speed * time * Math.sin(angleGoal / 2),
        Math.cos(angleGoal), Math.sin(angleGoal), speed * Math.cos(angleGoal), speed * Math.sin(angleGoal)];
      for (let group = 0; group < 3; group++) {
        const blend = time ** (group === 0 ? 1.5 : 1.3);
        for (let axis = 0; axis < 2; axis++) {
          input[24 * group + 12 + column + axis] = (1 - blend) * prediction[12 * group + column + axis]
            + blend * desired[2 * group + axis];
        }
      }
    }
    input.set(prediction.subarray(36, 88), 72);
    this.prediction.set(this.actor.evaluate(input));
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    const targetSpeed = clamp(forward, -0.40, 0.40);
    const targetTurn = clamp(turn, -0.45, 0.45);
    this.speed += 0.12 * (targetSpeed - this.speed);
    this.turn += 0.11 * (targetTurn - this.turn);
    this.heading = wrapAngle(this.heading + STEP * this.turn);
    const { qpos, qvel, ctrl, qfrc_applied: assist } = this.data;
    this.history[this.sample].set([qpos[0], qpos[1], this.yaw, qvel[0], qvel[1]]);
    this.sample = (this.sample + 1) % this.history.length;
    if (Math.abs(targetSpeed) + Math.abs(targetTurn) > 0.01 || Math.abs(this.speed) + Math.abs(this.turn) > 0.02) {
      this.updateTrajectory();
    } else {
      this.prediction.set(this.config.stand, 36);
      this.prediction.fill(0, 62, 88);
    }

    const limits = this.model.jnt_range;
    for (let substep = 0; substep < 10; substep++) {
      const [w, x, y, z] = qpos.subarray(3, 7);
      const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
      const pitch = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
      this.yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
      const [vx, vy, vz, wx, wy, wz] = qvel;
      this.jointOrder.forEach((address, i) => {
        const limit = 2 * (address + 1);
        const target = clamp(this.prediction[36 + i], limits[limit], limits[limit + 1]);
        ctrl[this.motorOrder[i]] = this.kp[i] * (target - qpos[7 + address]) - this.kd[i] * qvel[6 + address];
      });

      // Track the learned pose with a simulated torso stabilizer. Foot contacts remain dynamic.
      assist[0] = this.mass * clamp(13 * (Math.cos(this.yaw) * this.speed - vx), -3, 3);
      assist[1] = this.mass * clamp(13 * (Math.sin(this.yaw) * this.speed - vy), -3, 3);
      assist[2] = this.mass * clamp(60 * (this.standingHeight - qpos[2]) - 5 * vz, -2, 5.2);
      assist[3] = clamp(-1150 * roll - 66 * wx, -260, 260);
      assist[4] = clamp(-1150 * pitch - 77 * wy, -260, 260);
      assist[5] = clamp(220 * wrapAngle(this.heading - this.yaw) + 18 * (this.turn - wz), -115, 115);
      this.mj.mj_step(this.model, this.data);
    }
    this.checkFall();
  }
}
