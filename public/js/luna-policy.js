import { getMujoco, PolicySimulation } from './policy.js?v=c11efccc7168';

const STEP = 0.02;
const SUBSTEPS = 10;
const STANCE = 0.60;
const PERIOD = 0.89;
const PELVIS_HEIGHT = 0.795;
const HIP_HEIGHT = 0.028124;
const HIP_WIDTH = 0.10843;
const SOLE_HEIGHT = 0.07327;
const STANDING_REACH = 0.048;
const THIGH = 0.360;
const SHIN = 0.417;
const HIP_AXIS_Y = Math.sqrt(3) / 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export class LunaWalkingSimulation extends PolicySimulation {
  static async create() {
    const [mujoco, response] = await Promise.all([
      getMujoco(), fetch(new URL('../assets/luna/dynamics.xml', import.meta.url)),
    ]);
    if (!response.ok) throw new Error(`Could not load Luna's dynamics (${response.status}).`);
    return new LunaWalkingSimulation(mujoco, new mujoco.MjVFS(), await response.text());
  }

  constructor(mujoco, vfs, xml) {
    super(mujoco, vfs, xml, null);
    const model = new DOMParser().parseFromString(xml, 'application/xml');
    this.joints = [...model.querySelectorAll('actuator motor')].map(motor => motor.getAttribute('joint'));
    this.soleGeoms = [...model.querySelectorAll('worldbody geom[name*="_sole_"]')].map(geom => ({
      name: geom.getAttribute('name'), box: geom.getAttribute('type') === 'box',
    }));
    this.target = new Float64Array(this.joints.length);
    this.previousTarget = new Float64Array(this.joints.length);
    this.legs = ['left', 'right'].map(side => [
      'hip_pitch', 'hip_roll', 'hip_yaw', 'knee', 'ankle_pitch', 'ankle_roll',
      'shoulder_pitch', 'shoulder_roll', 'elbow',
    ].map(joint => this.joints.indexOf(`${side}_${joint}_joint`)));
    this.kp = this.joints.map(name => /_hip_|_knee_/.test(name) ? 444 : name.includes('_ankle_') ? 259 : 96);
    this.kd = this.joints.map(name => /_hip_|_knee_/.test(name) ? 13.6 : name.includes('_ankle_') ? 8.2 : 3.4);
  }

  matchesModel(model) {
    return this.joints.length === 27 && this.legs.every(leg => leg.every(index => index >= 0))
      && model.nq === 34 && model.nv === 33 && model.nu === 27
      && this.soleGeoms.length === 18 && this.soleGeoms.every(({ name }) =>
        this.mj.mj_name2id(model, this.mj.mjtObj.mjOBJ_GEOM.value, name) >= 0);
  }

  reset([x, y, z]) {
    const { mj, model, data } = this;
    mj.mj_resetData(model, data);
    if (this.referenceModel !== model) {
      this.reference?.delete();
      this.reference = new mj.MjData(model);
      this.referenceModel = model;
      this.mass = model.body_mass.reduce((total, mass) => total + mass, 0);
      this.soles = this.soleGeoms.map(({ name, box }) => ({
        id: mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, name), box,
      }));
    }
    mj.mj_resetData(model, this.reference);
    this.floor = y;
    this.bodyHeight = y + PELVIS_HEIGHT;
    this.heightTarget = this.bodyHeight;
    this.heading = this.phase = this.speed = this.turn = this.stride = 0;
    this.fallen = false;
    this.updateTargets(0, 0, PERIOD);
    data.qpos.set([x, -z, this.bodyHeight + 0.005]);
    data.qpos.set(this.target, 7);
    mj.mj_forward(model, data);
  }

  updateTargets(roll, pitch, period) {
    const speed = Math.abs(this.speed);
    const turn = Math.abs(this.turn);
    // Keep enough clearance to take a step with a lightly deflected joystick.
    const effort = Math.min(1, Math.max(speed / 0.20, turn / 0.45)) ** 0.25;
    const stepHeight = (0.061 + 0.046 * speed + 0.06 * Math.max(0, turn - 0.65 * speed)) * this.stride * effort;
    const reachScale = this.speed >= 0 ? 0.91 : 0.84;
    this.legs.forEach(([hipPitch, hipRoll, hipYaw, knee, anklePitch, ankleRoll, shoulderPitch, shoulderRoll, elbow], side) => {
      const sign = side === 0 ? 1 : -1;
      const phase = (this.phase + side * 0.5) % 1;
      const swingPhase = Math.max(0, (phase - STANCE) / (1 - STANCE));
      // Give the swing foot time to clear the floor and come down smoothly.
      const swing = swingPhase ** 3 * (10 + swingPhase * (-15 + 6 * swingPhase));
      const travel = phase < STANCE ? 0.5 - phase / STANCE : swing - 0.5;
      const clearance = Math.sin(Math.PI * swingPhase) ** 2 * stepHeight;
      const stride = (this.speed - this.turn * sign * HIP_WIDTH) * period * STANCE * reachScale;
      const reach = STANDING_REACH + stride * travel;
      const drop = PELVIS_HEIGHT + HIP_HEIGHT - SOLE_HEIGHT - clearance;
      const bend = Math.acos(clamp((drop ** 2 + reach ** 2 - THIGH ** 2 - SHIN ** 2) / (2 * THIGH * SHIN), -0.98, 0.999));
      const hip = -Math.atan2(reach, drop) - Math.atan2(SHIN * Math.sin(bend), THIGH + SHIN * Math.cos(bend)) - pitch * 0.9;
      const lean = -roll * 0.75 - 0.020 * Math.sin(2 * Math.PI * this.phase) * this.stride;

      this.target[hipPitch] = hip / HIP_AXIS_Y;
      this.target[hipRoll] = lean;
      this.target[hipYaw] = this.turn * travel * period * STANCE + sign * 0.5 * this.target[hipPitch];
      this.target[knee] = bend;
      this.target[anklePitch] = -hip - bend - pitch;
      this.target[ankleRoll] = -lean - roll * 0.75;
      this.target[shoulderPitch] = stride * travel * 0.63;
      this.target[shoulderRoll] = sign * 0.105;
      this.target[elbow] = -0.21;
    });
  }

  updateSupportHeight() {
    const { reference, model } = this;
    reference.qpos.set(this.target, 7);
    this.mj.mj_kinematics(model, reference);
    const { geom_xpos: positions, geom_xmat: rotations } = reference;
    const sizes = model.geom_size;
    let lowest = Infinity;
    for (const { id, box } of this.soles) {
      const offset = 3 * id;
      const row = 9 * id + 6;
      const extent = box ? Math.abs(rotations[row]) * sizes[offset]
        + Math.abs(rotations[row + 1]) * sizes[offset + 1] + Math.abs(rotations[row + 2]) * sizes[offset + 2]
        : sizes[offset];
      lowest = Math.min(lowest, positions[offset + 2] - extent);
    }
    // Use the lower sole's geometry to track support throughout the stride.
    const height = this.floor + reference.qpos[2] - lowest;
    this.heightTarget += 0.55 * (this.bodyHeight + 0.85 * (height - this.bodyHeight) - this.heightTarget);
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    this.speed += 0.12 * (forward - this.speed);
    this.turn += 0.11 * (turn - this.turn);
    const moving = Math.abs(forward) + Math.abs(turn) > 0.01;
    this.stride += (moving ? 0.14 : 0.11) * (Number(moving) - this.stride);
    const period = PERIOD + 0.28 * (0.9 - Math.max(Math.abs(this.speed), Math.abs(this.turn) * 0.25));
    this.phase = this.stride > 0.01 ? (this.phase + STEP / period) % 1 : 0;
    this.heading = wrapAngle(this.heading + STEP * this.turn);

    const { qpos, qvel, ctrl, qfrc_applied: assist, qfrc_bias: bias } = this.data;
    this.previousTarget.set(this.target);
    for (let substep = 0; substep < SUBSTEPS; substep++) {
      const [w, x, y, z] = qpos.subarray(3, 7);
      const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
      const pitch = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
      const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
      const [vx, vy, vz, wx, wy, wz] = qvel;

      if (substep === 0) {
        this.updateTargets(roll, pitch, period);
        this.updateSupportHeight();
      }
      const alpha = (substep + 1) / SUBSTEPS;
      for (let joint = 0; joint < ctrl.length; joint++) {
        const target = this.previousTarget[joint] + alpha * (this.target[joint] - this.previousTarget[joint]);
        ctrl[joint] = this.kp[joint] * (target - qpos[7 + joint]) - this.kd[joint] * qvel[6 + joint] + 0.7 * bias[6 + joint];
      }

      const cosine = Math.cos(yaw);
      const sine = Math.sin(yaw);
      const forwardSpeed = cosine * vx + sine * vy;
      const limit = Math.abs(this.speed);
      const drive = this.speed - 0.8 * (forwardSpeed - clamp(forwardSpeed, -limit, limit));
      assist[0] = this.mass * clamp(10 * (cosine * drive - vx), -3, 3);
      assist[1] = this.mass * clamp(10 * (sine * drive - vy), -3, 3);
      assist[2] = this.mass * clamp(2.6 + 75 * (this.heightTarget - qpos[2]) - 5 * vz, -2, 6.5);
      assist[3] = clamp(-1100 * roll - 65 * wx, -300, 300);
      assist[4] = clamp(-1200 * pitch - 85 * wy, -300, 300);
      assist[5] = clamp(230 * wrapAngle(this.heading - yaw) + 16 * (this.turn - wz), -115, 115);
      this.mj.mj_step(this.model, this.data);
    }
    this.fallen = !Number.isFinite(qpos[2]) || qpos[2] < this.bodyHeight - 0.30;
  }
}
