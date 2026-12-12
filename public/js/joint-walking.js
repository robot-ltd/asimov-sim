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
    const actor = new MannActor(weights);
    const stand = settings.stand.map((angle, i) => (angle + actor.outputBias[36 + i]) / 2);
    super(mj, xml, { ...settings, stand }, actor);
    this.input = new Float32Array(124);
    this.prediction = new Float32Array(91);
    this.history = Array.from({ length: 51 }, () => new Float64Array(5));
    this.poseTarget = new Float64Array(stand.length);
    this.target = Float64Array.from(stand);
    this.previousTarget = new Float64Array(stand.length);
    this.legs = ['l', 'r'].map(side => ({
      hip: settings.joints.indexOf(`${side}_hip_pitch`),
      yaw: settings.joints.indexOf(`${side}_hip_yaw`),
      roll: settings.joints.indexOf(`${side}_hip_roll`),
      knee: settings.joints.indexOf(`${side}_knee`),
      ankle: settings.joints.indexOf(`${side}_ankle_pitch`),
      ankleRoll: settings.joints.indexOf(`${side}_ankle_roll`),
    }));
    this.torsoPitch = settings.joints.indexOf('torso_pitch');
    this.neckPitch = settings.joints.indexOf('neck_pitch');
    this.referencePosition = new Float64Array(2);
    this.referenceVelocity = new Float64Array(2);
    this.referenceDelta = new Float64Array(2);
    this.supportPoint = new Float64Array(2);
    this.kp = settings.joints.map(name => /hip|knee/.test(name) ? 350 : name.includes('ankle') ? 210 : 100);
    this.kd = settings.joints.map(name => /hip|knee/.test(name) ? 12.4 : name.includes('ankle') ? 6.9 : 3.9);
  }

  reset(spawn) {
    super.reset(spawn);
    const { mj, model, config } = this;
    if (this.referenceModel !== model) {
      this.reference?.delete();
      this.reference = new mj.MjData(model);
      this.referenceModel = model;
      this.mass = model.body_mass.reduce((sum, mass) => sum + mass, 0);
      const sizes = model.geom_size;
      // The model has a heel and forefoot collider on each side, in left/right order.
      this.footBoxes = config.feet.map((name, i) => {
        const geom = mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, name);
        return { position: 3 * geom, rotation: 9 * geom, size: sizes.slice(3 * geom, 3 * geom + 3), side: i >> 1 };
      });
    }
    mj.mj_resetData(model, this.reference);
    this.speed = this.gaitSpeed = this.turn = this.yaw = this.heading = this.sample = this.walkBlend = 0;
    this.turnPhase = 0;
    this.floor = spawn[1];
    this.heightTarget = this.standingHeight;
    this.target.set(config.stand);
    this.referencePosition.set([spawn[0], -spawn[2]]);
    this.referenceVelocity.fill(0);
    this.referenceDelta.fill(0);
    this.support = null;
    this.resetPrediction();
    this.history.forEach(row => row.set([...this.referencePosition, 0, 0, 0]));
  }

  resetPrediction() {
    this.prediction.fill(0);
    for (let i = 12; i < 24; i += 2) this.prediction[i] = 1;
    this.prediction.set(this.config.stand, 36);
  }

  updateTrajectory() {
    const { input, prediction, history, yaw, gaitSpeed, turn } = this;
    const [px, py] = this.referencePosition;
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    for (let i = 0; i < 6; i++) {
      const [x, y, angle, dx, dy] = history[(this.sample + 10 * i) % history.length];
      // The MANN uses its own trajectory history in the pelvis heading frame.
      const column = 2 * i;
      input.set([cosine * (x - px) + sine * (y - py), -sine * (x - px) + cosine * (y - py)], column);
      input.set([Math.cos(angle - yaw), Math.sin(angle - yaw)], 24 + column);
      input.set(i === 5 ? [0, 0] : [cosine * dx + sine * dy, -sine * dx + cosine * dy], 48 + column);

      const time = (i + 1) / 6;
      const angleGoal = turn * time;
      const desired = [gaitSpeed * time * Math.cos(angleGoal / 2), gaitSpeed * time * Math.sin(angleGoal / 2),
        Math.cos(angleGoal), Math.sin(angleGoal), gaitSpeed * Math.cos(angleGoal), gaitSpeed * Math.sin(angleGoal)];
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

  adjustPosture(blend) {
    const { poseTarget, config: { stand }, prediction, torsoPitch, neckPitch } = this;
    for (let i = 0; i < poseTarget.length; i++) {
      poseTarget[i] = stand[i] + blend * (prediction[36 + i] - stand[i]);
    }

    // Preserve the learned timing and knee lift. Bring the swing foot forward
    // as the knee bends, and counter-rotate the ankle to preserve the sole angle.
    const stride = clamp(Math.abs(this.speed) / 0.30, 0, 1) * blend;
    for (const { hip, knee, ankle } of this.legs) {
      const flex = Math.max(0, stand[knee] - poseTarget[knee]);
      const reach = stride * (0.08 + (this.speed > 0 ? 0.55 * flex : 0));
      poseTarget[hip] += reach;
      poseTarget[ankle] += reach;
    }

    // Keep the upper body over the feet while retaining the learned torso motion.
    const walking = clamp(Math.abs(this.speed) / 0.20, 0, 1);
    poseTarget[torsoPitch] = stand[torsoPitch] + 0.7 * (poseTarget[torsoPitch] - stand[torsoPitch] - 0.12 * walking);
    poseTarget[neckPitch] -= 0.048 * walking;
  }

  stepInPlace() {
    const { poseTarget, config: { stand }, speed, turn } = this;
    // The MANN mainly steps for forward velocity. Blend in a turning step at low linear speeds.
    const strength = clamp(Math.abs(turn) / 0.14, 0, 1) * clamp((0.075 - Math.abs(speed)) / 0.05, 0, 1);
    if (strength < 0.001) return;
    const frequency = 0.78 + 0.45 * Math.abs(turn);
    this.turnPhase = (this.turnPhase + frequency * STEP) % 1;
    const swing = this.legs.map((_, side) => {
      const phase = (this.turnPhase + side * 0.5) % 1;
      const progress = Math.min(1, phase / 0.44);
      return { phase, travel: progress ** 2 * (3 - 2 * progress), lift: Math.sin(Math.PI * progress) ** 2 };
    });
    const weightShift = 0.065 * (swing[0].lift - swing[1].lift);
    this.legs.forEach(({ hip, yaw, roll, knee, ankle, ankleRoll }, side) => {
      const { phase, travel, lift } = swing[side];
      const mirror = side === 0 ? 1 : -1;
      // Counter-rotate the supporting foot as the pelvis turns. Reposition it during swing.
      const footYaw = turn / frequency * (travel - phase - 0.28);
      const targets = [[hip, 0.34 * lift], [yaw, mirror * footYaw], [roll, mirror * weightShift],
        [knee, -0.65 * lift], [ankle, -0.31 * lift], [ankleRoll, -mirror * weightShift]];
      for (const [joint, offset] of targets) {
        poseTarget[joint] += strength * (stand[joint] + offset - poseTarget[joint]);
      }
    });
  }

  trackSupportFoot() {
    const { reference, model, mj, referenceDelta, referenceVelocity, referencePosition, supportPoint } = this;
    const { qpos, geom_xpos: positions, geom_xmat: rotations } = reference;
    qpos[3] = Math.cos(this.heading / 2);
    qpos[6] = Math.sin(this.heading / 2);
    mj.mj_kinematics(model, reference);

    let lowest = Infinity;
    let nextSupport;
    for (const box of this.footBoxes) {
      const row = box.rotation + 6;
      const offset = box.size.map((size, axis) => -size * Math.sign(rotations[row + axis]));
      const bottom = positions[box.position + 2] + offset.reduce((sum, value, axis) => sum + rotations[row + axis] * value, 0);
      if (bottom < lowest) {
        lowest = bottom;
        nextSupport = { box, offset };
      }
    }

    // Keep the same contact corner while its foot supports the learned pose.
    // Moving the reference pelvis around this corner supplies both stride velocity and foot clearance.
    const sameFoot = this.support?.box.side === nextSupport.box.side;
    if (!sameFoot) this.support = nextSupport;
    const { box, offset } = this.support;
    for (let axis = 0; axis < 2; axis++) {
      const row = box.rotation + 3 * axis;
      const point = positions[box.position + axis] + offset.reduce((sum, value, localAxis) => sum + rotations[row + localAxis] * value, 0);
      referenceDelta[axis] = sameFoot ? supportPoint[axis] - point : 0.7 * referenceDelta[axis];
      referencePosition[axis] += referenceDelta[axis];
      referenceVelocity[axis] += 0.3 * (clamp(referenceDelta[axis] / STEP, -1, 1) - referenceVelocity[axis]);
      supportPoint[axis] = point;
    }
    this.heightTarget += 0.45 * (this.floor + qpos[2] - lowest - this.heightTarget);
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    const targetSpeed = clamp(forward, -0.40, 0.40);
    const targetTurn = clamp(turn, -0.45, 0.45);
    // The generator shuffles at very low commands. Keep a stepping reference even when the stick asks for a slow pace.
    const gaitSpeed = Math.abs(targetSpeed) <= 0.01 ? 0 : 0.4 * targetSpeed + (targetSpeed > 0 ? 0.24 : -0.12);
    this.speed += 0.12 * (targetSpeed - this.speed);
    this.gaitSpeed += 0.12 * (gaitSpeed - this.gaitSpeed);
    this.turn += 0.11 * (targetTurn - this.turn);
    this.heading = wrapAngle(this.heading + STEP * this.turn);
    const moving = Math.abs(targetSpeed) + Math.abs(targetTurn) > 0.01;
    this.walkBlend += (moving ? 0.06 : 0.085) * (Number(moving) - this.walkBlend);
    this.history[this.sample].set([...this.referencePosition, this.yaw, ...this.referenceVelocity]);
    this.sample = (this.sample + 1) % this.history.length;
    if (this.walkBlend > 0.01) this.updateTrajectory();
    else this.resetPrediction();

    const limits = this.model.jnt_range;
    this.adjustPosture(Math.min(1, 1.45 * this.walkBlend));
    this.stepInPlace();
    this.previousTarget.set(this.target);
    this.jointOrder.forEach((address, i) => {
      const limit = 2 * (address + 1);
      const angle = clamp(this.poseTarget[i], limits[limit], limits[limit + 1]);
      this.reference.qpos[7 + address] = angle;
      this.target[i] += 0.7 * (angle - this.target[i]);
    });
    this.trackSupportFoot();

    const { qpos, qvel, ctrl, qfrc_applied: assist, qfrc_bias: bias } = this.data;
    for (let substep = 0; substep < 10; substep++) {
      const [w, x, y, z] = qpos.subarray(3, 7);
      const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
      const pitch = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
      this.yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
      const [vx, vy, vz, wx, wy, wz] = qvel;
      const alpha = (substep + 1) / 10;
      this.jointOrder.forEach((address, i) => {
        const target = this.previousTarget[i] + alpha * (this.target[i] - this.previousTarget[i]);
        ctrl[this.motorOrder[i]] = this.kp[i] * (target - qpos[7 + address])
          - this.kd[i] * qvel[6 + address] + 0.7 * bias[6 + address];
      });

      // Track the stance-derived reference with bounded assistance and dynamic contacts.
      const cosine = Math.cos(this.yaw);
      const sine = Math.sin(this.yaw);
      const forwardSpeed = cosine * vx + sine * vy;
      const limit = Math.abs(this.speed);
      const excess = forwardSpeed - clamp(forwardSpeed, -limit, limit);
      const drive = 0.7 * this.speed - 1.6 * excess;
      const goalX = drive * cosine + 0.3 * this.referenceVelocity[0];
      const goalY = drive * sine + 0.3 * this.referenceVelocity[1];
      assist[0] = this.mass * clamp(14 * (goalX - vx), -2.8, 2.8);
      assist[1] = this.mass * clamp(14 * (goalY - vy), -2.8, 2.8);
      assist[2] = this.mass * clamp(2.5 + 75 * (this.heightTarget - qpos[2]) - 5 * vz, -2, 6.5);
      assist[3] = clamp(-1150 * roll - 66 * wx, -260, 260);
      assist[4] = clamp(-1150 * pitch - 77 * wy, -260, 260);
      assist[5] = clamp(220 * wrapAngle(this.heading - this.yaw) + 18 * (this.turn - wz), -115, 115);
      this.mj.mj_step(this.model, this.data);
    }
    this.checkFall();
  }
}
