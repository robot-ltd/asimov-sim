import loadMujoco from '../vendor/mujoco/mujoco.js';

const STATE = 64;
const OBSERVATIONS = 41;
const ACTIONS = 10;
const GATES = 4 * STATE;
const DT = 0.002;
const PARKED_Z = -10; // Keep unused obstacles below the floor.
const BRAKE_TIME = 0.38; // Seconds of clearance to finish the current stride.
export const H1_DECIMATION = 10;
const DEFAULT = [0, 0, -0.1, 0.3, -0.2, 0, 0, -0.1, 0.3, -0.2];
const KP = [150, 150, 150, 200, 40, 150, 150, 150, 200, 40];
const KD = [2, 2, 2, 4, 2, 2, 2, 2, 4, 2];
const TENSORS = [GATES * OBSERVATIONS, GATES * STATE, GATES, GATES, 32 * STATE, 32, ACTIONS * 32, ACTIONS];
const sigmoid = value => 1 / (1 + Math.exp(-value));
let mujoco;

export function getMujoco() {
  mujoco ??= loadMujoco().catch(error => {
    mujoco = undefined;
    throw error;
  });
  return mujoco;
}

function dot(weights, offset, vector) {
  let sum = 0;
  for (let index = 0; index < vector.length; index++) sum += weights[offset + index] * vector[index];
  return sum;
}

export class H1Actor {
  constructor(buffer) {
    const header = new DataView(buffer);
    if (buffer.byteLength !== 8 + 4 * TENSORS.reduce((total, count) => total + count, 0)
        || header.getUint32(0, false) !== 0x4831524c || header.getUint32(4, true) !== 1) {
      throw new Error('Invalid H1 policy weights.');
    }
    let cursor = 8;
    this.weights = TENSORS.map(count => Float32Array.from({ length: count }, () => {
      const value = header.getFloat32(cursor, true);
      cursor += 4;
      if (!Number.isFinite(value)) throw new Error('H1 policy contains a non-finite weight.');
      return value;
    }));
    this.hidden = new Float32Array(STATE);
    this.cell = new Float32Array(STATE);
    this.gates = new Float32Array(GATES);
    this.layer = new Float32Array(32);
    this.action = new Float32Array(ACTIONS);
  }

  reset() {
    this.hidden.fill(0);
    this.cell.fill(0);
    this.action.fill(0);
  }

  evaluate(observation) {
    const [inputWeight, recurrentWeight, inputBias, recurrentBias, hiddenWeight, hiddenBias, outputWeight, outputBias] = this.weights;
    for (let row = 0; row < GATES; row++) {
      this.gates[row] = inputBias[row] + recurrentBias[row]
        + dot(inputWeight, row * OBSERVATIONS, observation)
        + dot(recurrentWeight, row * STATE, this.hidden);
    }
    for (let i = 0; i < STATE; i++) {
      const input = sigmoid(this.gates[i]);
      const forget = sigmoid(this.gates[i + STATE]);
      const candidate = Math.tanh(this.gates[i + 2 * STATE]);
      const output = sigmoid(this.gates[i + 3 * STATE]);
      this.cell[i] = forget * this.cell[i] + input * candidate;
      this.hidden[i] = output * Math.tanh(this.cell[i]);
    }
    for (let i = 0; i < this.layer.length; i++) {
      const value = hiddenBias[i] + dot(hiddenWeight, i * STATE, this.hidden);
      this.layer[i] = value >= 0 ? value : Math.expm1(value);
    }
    for (let i = 0; i < ACTIONS; i++) {
      this.action[i] = outputBias[i] + dot(outputWeight, i * this.layer.length, this.layer);
    }
    return this.action;
  }
}

export class PolicySimulation {
  static async create(asset, weights) {
    const mj = await getMujoco();
    const vfs = new mj.MjVFS();
    for (const [filename, buffer] of asset.meshes) vfs.addBuffer(filename, new Uint8Array(buffer));
    return new PolicySimulation(mj, vfs, asset.xml, new H1Actor(weights));
  }

  constructor(mj, vfs, robotXML, actor) {
    this.mj = mj;
    this.vfs = vfs;
    this.robotXML = robotXML;
    this.actor = actor;
    this.observation = new Float32Array(OBSERVATIONS);
    this.target = new Float32Array(ACTIONS);
    this.models = new WeakMap();
  }

  load(environment, { obstacleCount = 0, capsule } = {}) {
    this.obstacles = [];
    this.capsule = capsule;
    let compiled = this.models.get(environment);
    if (!compiled) {
      const colliders = environment.boxes.map(({ center: [x, y, z], size: [w, h, d] }) =>
        `<geom type="box" pos="${x} ${-z} ${y}" size="${w / 2} ${d / 2} ${h / 2}"/>`).join('');
      // Append movable, massless obstacles so robot joint indices, mass and
      // policy inputs stay unchanged when another robot joins or leaves.
      let xml = this.robotXML;
      if (obstacleCount) {
        // Bit 4 pairs the pelvis only with parked robots. Keep the same
        // clearance as PhysX so a switch in contact starts outside the other capsule.
        const core = `<geom type="capsule" size="${capsule.radius + capsule.contactOffset} ${capsule.radius}"
          mass="0" contype="4" conaffinity="0"/>`;
        const obstacle = `<body mocap="true" pos="0 0 ${PARKED_Z}">
          <geom type="capsule" size=".4 1" mass="0" contype="1" conaffinity="4"/></body>`;
        xml = xml.replace(/<worldbody>\s*<body\b[^>]*>/, '$&' + core)
          .replace('</worldbody>', obstacle.repeat(obstacleCount) + '</worldbody>');
      }
      xml = xml.replace('<worldbody>', `<option timestep="${this.timestep ?? DT}"/><worldbody>
        <geom name="floor" type="plane" pos="0 0 ${environment.groundY ?? 0}" size="0 0 0.05"/>${colliders}`);
      const model = this.mj.MjModel.from_xml_string(xml, this.vfs);
      if (!this.matchesModel(model)) {
        model.delete();
        throw new Error('The robot’s physics model and policy dimensions do not match.');
      }
      compiled = { model, data: new this.mj.MjData(model) };
      this.models.set(environment, compiled);
    }
    this.model = compiled.model;
    this.data = compiled.data;
    this.reset(environment.spawn);
  }

  setRobotObstacles(others) {
    const { model, data } = this;
    this.obstacles = others;
    for (let slot = 0; slot < model.nmocap; slot++) {
      const geom = model.ngeom - model.nmocap + slot;
      const body = others[slot];
      if (!body) {
        data.mocap_pos.set([0, 0, PARKED_Z - model.geom_rbound[geom]], 3 * slot);
        continue;
      }
      const { position: [x, y, z], radius, height } = body;
      const half = height / 2; // PhysX reports the shaft length without end caps.
      const extent = half + radius;
      data.mocap_pos.set([x, -z, y + extent], 3 * slot);
      // Each appended body has one centred, upright geom. Resize its bounds
      // too, including for imported rigs taller than the built-in robots.
      const node = model.body_bvhadr[model.geom_bodyid[geom]];
      model.geom_size.set([radius, half], 3 * geom);
      model.geom_rbound[geom] = extent;
      model.geom_aabb.set([radius, radius, extent], 6 * geom + 3);
      model.bvh_aabb.set([radius, radius, extent], 6 * node + 3);
    }
  }

  limitApproach(forward) {
    if (!forward || !this.obstacles.length) return forward;
    // Brake along the intended path before the next stride hits a robot.
    // MuJoCo still resolves actual contact, including lateral drift and limbs.
    const [x, y, z, w, qx, qy, qz] = this.data.qpos;
    const yaw = Math.atan2(2 * (w * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
    const sign = Math.sign(forward);
    const ux = sign * Math.cos(yaw), uy = sign * Math.sin(yaw);
    const half = this.capsule.height / 2 + this.capsule.radius;
    let speed = Math.abs(forward);
    for (const { position, radius, height } of this.obstacles) {
      if (z + half < position[1] || z - half > position[1] + height + 2 * radius) continue;
      const dx = position[0] - x, dy = -position[2] - y;
      const ahead = dx * ux + dy * uy;
      const across = dx * uy - dy * ux;
      const reach = radius + this.capsule.radius + 2 * this.capsule.contactOffset;
      if (ahead <= 0 || Math.abs(across) >= reach) continue;
      const gap = ahead - Math.sqrt(reach ** 2 - across ** 2);
      speed = Math.min(speed, Math.max(0, gap / BRAKE_TIME));
    }
    return sign * speed;
  }

  matchesModel(model) {
    return model.nq === 7 + ACTIONS && model.nv === 6 + ACTIONS && model.nu === ACTIONS;
  }

  reset([x, y, z]) {
    this.mj.mj_resetData(this.model, this.data);
    const q = this.data.qpos;
    q[0] = x;
    q[1] = -z;
    q[2] += y;
    this.mj.mj_forward(this.model, this.data);
    this.target.set(DEFAULT);
    this.actor.reset();
    this.counter = 0;
    this.fallen = false;
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    this.advanceH1(H1_DECIMATION);
    const height = this.data.qpos[2];
    if (!Number.isFinite(height) || height < 0.54) {
      this.fallen = true;
      return;
    }
    this.updateH1Targets(forward, turn);
  }

  advanceH1(steps, stiffnessScale = 1, dampingScale = 1) {
    const q = this.data.qpos;
    const v = this.data.qvel;
    const torque = this.data.ctrl;
    for (let step = 0; step < steps; step++) {
      for (let i = 0; i < ACTIONS; i++) {
        torque[i] = KP[i] * stiffnessScale * (this.target[i] - q[7 + i]) - KD[i] * dampingScale * v[6 + i];
      }
      this.mj.mj_step(this.model, this.data);
    }
    this.counter += steps;
  }

  // The H1 checkpoint expects angular rates and gait phase on its training clock.
  updateH1Targets(forward, turn, rateScale = 1, lateral = 0, gaitAmplitude = 1) {
    const q = this.data.qpos;
    const v = this.data.qvel;
    const observation = this.observation;
    const [w, x, y, z] = q.subarray(3, 7);
    observation[0] = v[3] * 0.25 * rateScale;
    observation[1] = v[4] * 0.25 * rateScale;
    observation[2] = v[5] * 0.25 * rateScale;
    observation[3] = 2 * (-z * x + w * y);
    observation[4] = -2 * (z * y + w * x);
    observation[5] = 1 - 2 * (w * w + z * z);
    observation[6] = 2 * forward;
    observation[7] = 2 * lateral;
    observation[8] = 0.25 * turn;
    for (let i = 0; i < ACTIONS; i++) {
      observation[9 + i] = q[7 + i] - DEFAULT[i];
      observation[19 + i] = v[6 + i] * 0.05 * rateScale;
      observation[29 + i] = this.actor.action[i];
    }
    const phase = 2 * Math.PI * (this.counter * DT % 0.8) / 0.8;
    observation[39] = gaitAmplitude * Math.sin(phase);
    observation[40] = gaitAmplitude * Math.cos(phase);
    const action = this.actor.evaluate(observation);
    for (let i = 0; i < ACTIONS; i++) this.target[i] = DEFAULT[i] + 0.25 * action[i];
  }

  discard(environment) {
    const compiled = this.models.get(environment);
    if (!compiled) return;
    compiled.data.delete();
    compiled.model.delete();
    this.models.delete(environment);
    if (this.model === compiled.model) {
      this.data = null;
      this.model = null;
    }
  }
}
