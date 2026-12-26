import { getMujoco, H1Actor, H1_DECIMATION, PolicySimulation } from './policy.js?v=74bb2d43e9aa';
import { loadWeights } from './robot.js?v=343890e5a851';

// Under gravity a motion with length scale L takes sqrt(L) times as long.
// Torque scales with mass * length. The actor still sees H1 units and timing.
const LEG_LINK = 0.215; // Equal thigh and shin lengths in dynamics.xml, metres.
const LENGTH_SCALE = LEG_LINK / 0.4; // H1 thigh and shin are both 400 mm.
const TIME_SCALE = Math.sqrt(LENGTH_SCALE);
const TORQUE_SCALE = 22.7 / 51.649896 * LENGTH_SCALE;
const STEP = 0.02;
const SUBSTEPS = Math.round(H1_DECIMATION / TIME_SCALE);
const SETTLE_TICKS = 20;
const FADE_TICKS = 28;
const MAX_ROLL_CORRECTION = 0.09; // Radians per hip.
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

export async function createAndroidPolicy({ physicalArms = true } = {}) {
  const dynamics = physicalArms ? '../assets/android/dynamics.xml?v=7e2f96c6734d'
    : '../assets/android/dynamics-rigid.xml?v=4973265531de';
  const [mj, weights, response] = await Promise.all([
    getMujoco(), loadWeights(), fetch(new URL(dynamics, import.meta.url)),
  ]);
  if (!response.ok) throw new Error(`Android A1 dynamics request returned HTTP ${response.status}.`);
  return new AndroidWalking(mj, await response.text(), new H1Actor(weights), physicalArms);
}

class AndroidWalking extends PolicySimulation {
  constructor(mj, xml, actor, physicalArms) {
    super(mj, new mj.MjVFS(), xml, actor);
    this.timestep = STEP / SUBSTEPS;
    this.physicalArms = physicalArms;
    this.joints = ['left', 'right'].flatMap(side =>
      ['hip_yaw', 'hip_roll', 'hip_pitch', 'knee', 'ankle_pitch'].map(joint => `${side}_${joint}_joint`));
    if (physicalArms) {
      this.joints.push('left_shoulder_pitch_joint', 'left_elbow_pitch_joint',
        'right_shoulder_pitch_joint', 'right_elbow_pitch_joint');
    }
    this.leftPitch = 7 + this.joints.indexOf('left_hip_pitch_joint');
    this.rightPitch = 7 + this.joints.indexOf('right_hip_pitch_joint');
    this.leftRoll = this.joints.indexOf('left_hip_roll_joint');
    this.rightRoll = this.joints.indexOf('right_hip_roll_joint');
  }

  matchesModel(model) {
    const count = this.joints.length;
    if (model.nq !== 7 + count || model.nv !== 6 + count || model.nu !== count) return false;
    return this.joints.every((name, i) => {
      const id = this.mj.mj_name2id(model, this.mj.mjtObj.mjOBJ_JOINT.value, name);
      return id === i + 1 && model.actuator_trnid[2 * i] === id;
    });
  }

  reset(spawn) {
    super.reset(spawn);
    // Start with both soles on the floor in the actor's bent-knee neutral pose.
    this.data.qpos.set(this.target, 7);
    const hip = this.target[2];
    const shin = hip + this.target[3];
    this.data.qpos[2] -= LEG_LINK * (2 - Math.cos(hip) - Math.cos(shin));
    this.mj.mj_forward(this.model, this.data);
    this.fallHeight = spawn[1] + 0.345;
    this.x = spawn[0];
    this.y = -spawn[2];
    this.heading = 0;
    if (!this.physicalArms) this.armSwing = 0;
    this.speed = 0;
    this.turn = 0;
    this.commanded = false;
    this.idleTicks = SETTLE_TICKS + FADE_TICKS;
  }

  step(input) {
    if (this.fallen) return;
    this.turn += clamp(input.turn - this.turn, 3.5 * STEP);
    // Shorten the stride in tight turns and ramp reversals across a full step.
    const targetSpeed = input.forward * (1 - 0.6 * Math.abs(this.turn));
    // At full speed, allow 0.2 s for braking and 0.4 s for the last footfall
    // before fading the gait, about one complete A1 stride in total.
    const acceleration = targetSpeed === 0 ? 2.5 : 1.2;
    this.speed += clamp(targetSpeed - this.speed, acceleration * STEP);
    const { speed: forward, turn } = this;
    const q = this.data.qpos;
    const yaw = Math.atan2(2 * (q[3] * q[6] + q[4] * q[5]), 1 - 2 * (q[5] ** 2 + q[6] ** 2));

    // Drop accumulated tracking error on release, then anchor the stance where
    // the robot actually stopped. Turning in place still needs the full gait.
    const commanded = input.forward !== 0 || input.turn !== 0;
    const released = this.commanded && !commanded;
    this.commanded = commanded;
    this.idleTicks = forward || turn ? 0 : Math.min(this.idleTicks + 1, SETTLE_TICKS + FADE_TICKS);
    if (released || this.idleTicks === SETTLE_TICKS + 1) {
      this.x = q[0];
      this.y = q[1];
      this.heading = yaw;
    }
    // Let the last stride settle before fading both gait-clock inputs to zero.
    const standing = Math.max(0, this.idleTicks - SETTLE_TICKS) / FADE_TICKS;

    // Tighten drift correction while standing. The free base remains driven
    // entirely by MuJoCo contacts and the policy's joint torques.
    const angle = this.heading - yaw;
    const error = clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), 0.18);
    const dx = clamp(this.x - q[0], 0.12);
    const dy = clamp(this.y - q[1], 0.12);
    this.heading = yaw + error + turn * STEP;
    this.x = q[0] + dx + Math.cos(this.heading) * forward * STEP;
    this.y = q[1] + dy + Math.sin(this.heading) * forward * STEP;
    const positionGain = 1.2 + 1.2 * standing;
    const yawGain = 1.2 + 4.8 * standing;
    // Limit catch-up speed so a reversal cannot overextend the longer legs.
    const speed = clamp(forward + positionGain * (Math.cos(yaw) * dx + Math.sin(yaw) * dy), 0.54);
    const side = positionGain * (Math.cos(yaw) * dy - Math.sin(yaw) * dx);
    const rate = clamp(turn + yawGain * error, 1);

    // Advance exactly 20 ms per UI tick. Carry partial actor periods across ticks.
    for (let left = SUBSTEPS; left > 0;) {
      const steps = Math.min(left, H1_DECIMATION - this.counter % H1_DECIMATION);
      this.advanceH1(steps, TORQUE_SCALE, TORQUE_SCALE * TIME_SCALE);
      left -= steps;
      this.fallen = !Number.isFinite(q[2]) || q[2] < this.fallHeight || 1 - 2 * (q[4] ** 2 + q[5] ** 2) < 0.5;
      if (this.fallen) return;
      if (this.counter % H1_DECIMATION === 0) {
        const gait = 1 - standing;
        this.updateH1Targets(speed / TIME_SCALE, rate * TIME_SCALE, TIME_SCALE, side / TIME_SCALE, gait);
        // Counter the H1 actor's inward leg roll on the A1. The difference
        // cancels shared lean in a turn. Fade with the gait to avoid pushing
        // the feet apart once planted. The free base takes the first 7 qpos.
        const inward = q[7 + this.rightRoll] - q[7 + this.leftRoll];
        const correction = gait * Math.max(0, Math.min(inward, MAX_ROLL_CORRECTION));
        this.target[this.leftRoll] += correction;
        this.target[this.rightRoll] -= correction;
      }
    }

    this.updateArms(forward);
  }

  updateArms(forward) {
    const q = this.data.qpos;
    // With equal leg links, the hip-to-ankle direction bisects the knee bend.
    // Follow the measured stride, including when walking backwards.
    const left = q[this.leftPitch] + 0.5 * q[this.leftPitch + 1];
    const right = q[this.rightPitch] + 0.5 * q[this.rightPitch + 1];
    const effort = Math.min(1, Math.abs(forward) / 0.25);
    const swing = clamp(0.46 * (right - left), 0.16) * effort;
    if (!this.physicalArms) {
      this.armSwing += (swing - this.armSwing) * (1 - Math.exp(-24 * STEP));
      return;
    }
    // PW1 owns the first ten controls. The remaining four are position
    // targets in radians. MuJoCo applies bounded PD torque every substep.
    // Flex the elbow a little more as that arm swings forward.
    const ctrl = this.data.ctrl;
    const start = this.target.length;
    const flex = -0.04 * effort;
    ctrl[start] = swing;
    ctrl[start + 1] = flex + 0.25 * swing;
    ctrl[start + 2] = -swing;
    ctrl[start + 3] = flex - 0.25 * swing;
  }
}
