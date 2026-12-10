import { getMujoco, PolicySimulation } from './policy.js?v=c11efccc7168';

const STEP = 0.02;
const SUBSTEPS = 10;
const PERIOD = 0.89;
const STANCE = 0.58;
const PELVIS_HEIGHT = 0.795;
const HIP_HEIGHT = 0.028124;
const HIP_WIDTH = 0.10843;
const SOLE_HEIGHT = 0.07327;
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
    this.target = new Float64Array(this.joints.length);
    this.legs = ['left', 'right'].map(side => [
      'hip_pitch', 'hip_roll', 'hip_yaw', 'knee', 'ankle_pitch', 'ankle_roll',
      'shoulder_pitch', 'shoulder_roll', 'elbow',
    ].map(joint => this.joints.indexOf(`${side}_${joint}_joint`)));
    this.kp = this.joints.map(name => /_hip_|_knee_/.test(name) ? 240 : name.includes('_ankle_') ? 140 : 52);
    this.kd = this.joints.map(name => /_hip_|_knee_/.test(name) ? 10 : name.includes('_ankle_') ? 6 : 2.5);
  }

  matchesModel(model) {
    return this.joints.length === 27 && this.legs.every(leg => leg.every(index => index >= 0))
      && model.nq === 34 && model.nv === 33 && model.nu === 27;
  }

  reset([x, y, z]) {
    this.mj.mj_resetData(this.model, this.data);
    this.bodyHeight = y + PELVIS_HEIGHT;
    this.mass = this.model.body_mass.reduce((total, mass) => total + mass, 0);
    this.heading = this.phase = this.speed = this.turn = this.stride = 0;
    this.fallen = false;
    this.updateTargets(0, 0);
    this.data.qpos.set([x, -z, this.bodyHeight + 0.005]);
    this.data.qpos.set(this.target, 7);
    this.mj.mj_forward(this.model, this.data);
  }

  updateTargets(roll, pitch) {
    this.legs.forEach(([hipPitch, hipRoll, hipYaw, knee, anklePitch, ankleRoll, shoulderPitch, shoulderRoll, elbow], side) => {
      const sign = side === 0 ? 1 : -1;
      const phase = (this.phase + side * 0.5) % 1;
      const swingPhase = Math.max(0, (phase - STANCE) / (1 - STANCE));
      // Move the stance foot rearward at the commanded speed. Lift it on the return stroke.
      const travel = phase < STANCE ? 0.5 - phase / STANCE : -0.5 * Math.cos(Math.PI * swingPhase);
      const clearance = Math.sin(Math.PI * swingPhase) ** 1.3 * (0.047 + 0.035 * Math.abs(this.speed)) * this.stride;
      const stride = (this.speed - this.turn * sign * HIP_WIDTH) * PERIOD * STANCE;
      const reach = 0.022 + stride * travel;
      const drop = PELVIS_HEIGHT + HIP_HEIGHT - SOLE_HEIGHT - clearance;
      const bend = Math.acos(clamp((drop ** 2 + reach ** 2 - THIGH ** 2 - SHIN ** 2) / (2 * THIGH * SHIN), -0.98, 0.999));
      const hip = -Math.atan2(reach, drop) - Math.atan2(SHIN * Math.sin(bend), THIGH + SHIN * Math.cos(bend)) - pitch * 0.9;
      const lean = -roll * 0.75 - 0.020 * Math.sin(2 * Math.PI * this.phase) * this.stride;

      this.target[hipPitch] = hip / HIP_AXIS_Y;
      this.target[hipRoll] = lean;
      this.target[hipYaw] = this.turn * travel * PERIOD * STANCE + sign * 0.5 * this.target[hipPitch];
      this.target[knee] = bend;
      this.target[anklePitch] = -hip - bend - pitch;
      this.target[ankleRoll] = -lean - roll * 0.75;
      this.target[shoulderPitch] = stride * travel * 0.63;
      this.target[shoulderRoll] = sign * 0.105;
      this.target[elbow] = -0.21;
    });
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    this.speed += 0.12 * (forward - this.speed);
    this.turn += 0.11 * (turn - this.turn);
    this.stride += 0.14 * (Number(Math.abs(forward) + Math.abs(turn) > 0.01) - this.stride);
    if (this.stride > 0.01) this.phase = (this.phase + STEP / PERIOD) % 1;
    this.heading = wrapAngle(this.heading + STEP * this.turn);

    const { qpos, qvel, ctrl, qfrc_applied: assist } = this.data;
    for (let substep = 0; substep < SUBSTEPS; substep++) {
      const [w, x, y, z] = qpos.subarray(3, 7);
      const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
      const pitch = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
      const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
      const [vx, vy, vz, wx, wy, wz] = qvel;

      this.updateTargets(roll, pitch);
      for (let joint = 0; joint < ctrl.length; joint++) {
        ctrl[joint] = this.kp[joint] * (this.target[joint] - qpos[7 + joint]) - this.kd[joint] * qvel[6 + joint];
      }

      // Virtual torso forces assist velocity tracking and balance. The feet carry the rest of the weight.
      assist[0] = this.mass * clamp(7 * (Math.cos(yaw) * this.speed - vx), -3, 3);
      assist[1] = this.mass * clamp(7 * (Math.sin(yaw) * this.speed - vy), -3, 3);
      assist[2] = this.mass * clamp(36 * (this.bodyHeight - qpos[2]) - 4 * vz, -1, 3.2);
      assist[3] = clamp(-1100 * roll - 65 * wx, -300, 300);
      assist[4] = clamp(-1200 * pitch - 85 * wy, -300, 300);
      assist[5] = clamp(230 * wrapAngle(this.heading - yaw) + 16 * (this.turn - wz), -115, 115);
      this.mj.mj_step(this.model, this.data);
    }
    this.fallen = !Number.isFinite(qpos[2]) || qpos[2] < this.bodyHeight - 0.30;
  }
}
