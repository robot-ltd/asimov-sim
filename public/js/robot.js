import * as THREE from 'three';
import { STLLoader } from '../vendor/three/loaders/STLLoader.js';

const RUN_CYCLE = 0.92;
const JUMP_CYCLE = 0.71;
const HIP_HEIGHT = 1.018;
const CONTACT_OFFSET = 0.027; // Clearance around the robot in both physics engines.
const TURN_CYCLE_ANGLE = 0.9;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const REST = [0, 0, -0.10, 0.18, -0.08, 0, 0, -0.10, 0.18, -0.08];
const shell = new THREE.MeshStandardMaterial({ color: 0x444a4e, roughness: 0.42, metalness: 0.43 });
const graphite = new THREE.MeshStandardMaterial({ color: 0x272c2d, roughness: 0.48, metalness: 0.32 });
const metal = new THREE.MeshStandardMaterial({ color: 0x8e9a95, roughness: 0.46, metalness: 0.43 });
const logo = new THREE.MeshStandardMaterial({ color: 0xf18b64, roughness: 0.63 });

const values = (element, field, fallback) =>
  element.getAttribute(field)?.trim().split(/\s+/).map(Number) ?? fallback;

async function fetchAsset(path, reader) {
  const response = await fetch(new URL(`../assets/h1/${path}`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load H1 ${path} (${response.status}).`);
  return response[reader]();
}

export async function loadRobotAsset() {
  const xml = await fetchAsset('h1.xml', 'text');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const assets = Array.from(document.querySelectorAll('asset > mesh'), element =>
    [element.getAttribute('name'), element.getAttribute('file')]);
  const meshes = new Map(await Promise.all(assets.map(async ([, file]) => [file, await fetchAsset(`meshes/${file}`, 'arrayBuffer')])));
  return { xml, document, assets, meshes };
}

export const loadWeights = () => fetchAsset('policy.f32', 'arrayBuffer');

class TurnGait {
  reset() {
    this.rate = 0;
    this.phase = 0;
  }

  update(controller, stride, dt) {
    this.rate = THREE.MathUtils.damp(this.rate, controller.grounded ? (controller.turnRate ?? 0) : 0, 16, dt);
    this.phase = (this.phase + Math.abs(this.rate) * dt / TURN_CYCLE_ANGLE) % 1;
    return controller.grounded ? Math.min(1, Math.abs(this.rate) / 1.5) * (1 - 0.8 * stride) : 0;
  }

  foot(side) {
    return turnFoot(this.phase, side, Math.sign(this.rate));
  }
}

function turnFoot(fraction, side, direction) {
  const phase = (fraction + (direction < 0 ? 1 - side : side) / 2) % 1;
  const swing = Math.min(1, phase * 2);
  const travel = THREE.MathUtils.smoothstep(swing, 0, 1);
  return {
    // During stance, counter-rotate the foot by the angle the pelvis has turned.
    yaw: direction * TURN_CYCLE_ANGLE * (travel - phase - 0.25),
    lift: Math.sin(Math.PI * swing) ** 2,
  };
}

function buildTurningLeg(joints) {
  const [hipYaw, hipRoll, hipPitch, knee, ankle] = joints;
  const yawPivot = hipYaw.bone.position;
  const rollPivot = hipRoll.bone.position;
  const pitchPivot = hipPitch.bone.position;
  const upper = -knee.bone.position.z;
  const lower = -ankle.bone.position.z;
  const restAnkle = yawPivot.clone().add(rollPivot).add(pitchPivot);
  restAnkle.x -= upper * Math.sin(REST[2]) + lower * Math.sin(REST[2] + REST[3]);
  restAnkle.z -= upper * Math.cos(REST[2]) + lower * Math.cos(REST[2] + REST[3]);
  return { yawPivot, rollPivot, pitchPivot, upper, lower, restAnkle };
}

function turnAngles({ yawPivot, rollPivot, pitchPivot, upper, lower, restAnkle }, { yaw, lift }, target) {
  // Solve the turn step from the ankle target in pelvis space.
  target.copy(restAnkle).applyAxisAngle(AXIS_Z, yaw);
  target.z += 0.07 * lift;
  target.sub(yawPivot).applyAxisAngle(AXIS_Z, -yaw).sub(rollPivot);
  const roll = Math.atan2(target.y, -target.z) - Math.asin(pitchPivot.y / Math.hypot(target.y, target.z));
  target.applyAxisAngle(AXIS_X, -roll).sub(pitchPivot);
  const cosine = (target.lengthSq() - upper ** 2 - lower ** 2) / (2 * upper * lower);
  const knee = Math.acos(THREE.MathUtils.clamp(cosine, -1, 1));
  const hip = Math.atan2(-target.x, -target.z) - Math.atan2(lower * Math.sin(knee), upper + lower * Math.cos(knee));
  return [yaw, roll, hip, knee, -hip - knee];
}

function makeClip(name, duration, targets, getAngles) {
  const samples = 24;
  const times = Array.from({ length: samples + 1 }, (_, i) => i * duration / samples);
  const frames = times.map(time => getAngles(time / duration));
  const q = new THREE.Quaternion();
  const tracks = targets.map(({ bone, axis }, index) => {
    const rotations = [];
    for (const frame of frames) rotations.push(...q.setFromAxisAngle(axis, frame[index]).toArray());
    return new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, rotations);
  });
  return new THREE.AnimationClip(name, duration, tracks);
}

export class H1Rig {
  constructor({ document, assets, meshes }) {
    this.capsule = { radius: 0.28, height: 0.94, contactOffset: CONTACT_OFFSET };
    const stl = new STLLoader();
    const geometries = new Map(assets.map(([name, file]) => [name, stl.parse(meshes.get(file))]));
    this.space = new THREE.Group();
    this.space.rotation.x = -Math.PI / 2; // Unitree/MJCF Z-up to the renderer's Y-up.
    this.root = new THREE.Group();
    this.space.add(this.root);
    this.joints = [];
    this.arms = [];
    this.buildBody(document.querySelector('worldbody > body'), this.root, geometries, true);
    this.mixer = new THREE.AnimationMixer(this.root);
    const targets = this.joints.concat(this.arms);
    this.idle = this.mixer.clipAction(makeClip('Idle', 1, targets, () => [...REST, 0, 0])).play();
    this.walk = this.mixer.clipAction(makeClip('Walk', RUN_CYCLE, targets, fraction => {
      const angles = [...REST, 0, 0];
      for (const side of [0, 1]) {
        const cycle = fraction * Math.PI * 2 + side * Math.PI;
        const swing = Math.sin(cycle);
        const lift = Math.max(0, Math.cos(cycle));
        const base = side * 5;
        angles[base + 2] -= 0.31 * swing + 0.12 * lift;
        angles[base + 3] += 0.56 * lift;
        angles[base + 4] -= 0.23 * lift;
        angles[10 + side] = 0.22 * swing;
      }
      return angles;
    })).play();
    this.jump = this.mixer.clipAction(makeClip('Jump', JUMP_CYCLE, targets, fraction => {
      const bend = Math.sin(fraction * Math.PI);
      return [0, 0, -0.10 - 0.42 * bend, 0.18 + 0.91 * bend, -0.08 - 0.27 * bend,
        0, 0, -0.10 - 0.42 * bend, 0.18 + 0.91 * bend, -0.08 - 0.27 * bend, -0.58 * bend, -0.58 * bend];
    })).play();
    this.turnGait = new TurnGait();
    const turnLegs = [this.joints.slice(0, 5), this.joints.slice(5, 10)].map(buildTurningLeg);
    const turnTarget = new THREE.Vector3();
    const makeTurn = (name, direction) => this.mixer.clipAction(makeClip(name, 1, targets, fraction => [
      ...turnLegs.flatMap((leg, side) => turnAngles(leg, turnFoot(fraction, side, direction), turnTarget)), 0, 0,
    ])).play();
    this.turnLeft = makeTurn('Turn left', 1);
    this.turnRight = makeTurn('Turn right', -1);
    this.actions = [this.idle, this.walk, this.jump, this.turnLeft, this.turnRight];
    this.reset();
  }

  buildBody(element, parent, geometries, isPelvis = false) {
    if (isPelvis) {
      for (const side of ['left', 'right']) {
        const pivot = new THREE.Group();
        pivot.name = `${side}_arm`;
        const pitch = element.querySelector(`geom[mesh="${side}_shoulder_pitch_link"]`);
        pivot.position.set(...values(pitch, 'pos', [0, 0, 0]));
        parent.add(pivot);
        this.arms.push({ bone: pivot, axis: new THREE.Vector3(0, 1, 0) });
      }
    }
    for (const child of element.children) {
      if (child.tagName === 'body') {
        const bone = new THREE.Group();
        bone.name = child.getAttribute('name');
        bone.position.set(...values(child, 'pos', [0, 0, 0]));
        parent.add(bone);
        const joint = child.querySelector(':scope > joint');
        this.joints.push({ bone, axis: new THREE.Vector3(...values(joint, 'axis', [0, 0, 1])) });
        this.buildBody(child, bone, geometries);
      }
      if (child.tagName !== 'geom' || child.getAttribute('group') !== '1') continue;
      const name = child.getAttribute('mesh');
      const finish = name === 'logo_link' ? logo
        : /torso|hip_pitch|elbow/.test(name) ? shell : /ankle|knee/.test(name) ? metal : graphite;
      const mesh = new THREE.Mesh(geometries.get(name), finish);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(...values(child, 'pos', [0, 0, 0]));
      const [w, x, y, z] = values(child, 'quat', [1, 0, 0, 0]);
      mesh.quaternion.set(x, y, z, w);
      const arm = isPelvis && /shoulder|elbow/.test(name) ? this.arms[Number(name.startsWith('right'))].bone : null;
      if (arm) mesh.position.sub(arm.position);
      (arm ?? parent).add(mesh);
    }
  }

  reset() {
    this.walk.time = 0;
    this.jump.time = 0;
    this.stride = 0;
    this.air = 0;
    this.turnGait.reset();
  }

  animate(controller, dt) {
    const [x, y, z] = controller.position;
    this.stride = THREE.MathUtils.damp(this.stride, Math.min(1, controller.speed / 0.65), 12, dt);
    const jumping = !controller.grounded && controller.airTime > 0 && (controller.verticalSpeed > 0 || this.air > 0);
    this.air = THREE.MathUtils.damp(this.air, Number(jumping), 18, dt);
    this.walk.time = (this.walk.time + dt * (0.45 + 0.54 * controller.speed)) % RUN_CYCLE;
    this.jump.time = Math.min(controller.airTime, JUMP_CYCLE - 0.001);
    const turn = this.turnGait.update(controller, this.stride, dt) * (1 - this.air);
    const baseWeight = 1 - this.air - turn;
    this.turnLeft.time = this.turnRight.time = this.turnGait.phase;
    this.turnLeft.setEffectiveWeight(this.turnGait.rate >= 0 ? turn : 0);
    this.turnRight.setEffectiveWeight(this.turnGait.rate < 0 ? turn : 0);
    this.idle.setEffectiveWeight(baseWeight * (1 - this.stride));
    this.walk.setEffectiveWeight(baseWeight * this.stride);
    this.jump.setEffectiveWeight(this.air);
    this.mixer.update(0);
    this.root.position.set(x, -z, y + HIP_HEIGHT + 0.022 * this.stride * Math.cos(this.walk.time * 4 * Math.PI / RUN_CYCLE));
    this.root.quaternion.setFromAxisAngle(AXIS_Z, controller.yaw);
  }

  applyPolicy(qpos) {
    this.root.position.set(qpos[0], qpos[1], qpos[2]);
    this.root.quaternion.set(qpos[4], qpos[5], qpos[6], qpos[3]);
    this.joints.forEach(({ bone, axis }, index) => bone.quaternion.setFromAxisAngle(axis, qpos[7 + index]));
    this.arms.forEach(({ bone }) => bone.quaternion.identity());
  }

  get position() {
    return [this.root.position.x, this.root.position.z, -this.root.position.y];
  }
}

export class ImportedHumanoidRig {
  static fromGLB(scene) {
    let model;
    scene.traverse(node => {
      if (!model && node.userData.open_robots?.kind === 'humanoid') model = node;
    });
    if (!model) return null;

    const joints = new Map();
    model.traverse(node => {
      const joint = node.userData.robot_joint;
      if (!joint || joint.type !== 'revolute' || !Array.isArray(joint.axis)
          || joint.axis.length !== 3 || !joint.axis.every(Number.isFinite)) return;
      const axis = new THREE.Vector3(...joint.axis);
      if (axis.lengthSq() === 0) return;
      joints.set(node.name, {
        node,
        axis: axis.normalize(),
        rest: node.quaternion.clone(),
        min: Number.isFinite(joint.lower) ? joint.lower : -Infinity,
        max: Number.isFinite(joint.upper) ? joint.upper : Infinity,
      });
    });
    const legs = ['left', 'right'].map(side => {
      const joint = name => joints.get(`${side}_${name}_joint`) ?? joints.get(`${side[0]}_${name}`);
      return {
        yaw: joint('hip_yaw'), hip: joint('hip_pitch'), knee: joint('knee'),
        ankle: joint('ankle_pitch') ?? joint('ankle'), shoulder: joint('shoulder_pitch'),
      };
    });
    if (!legs.every(({ hip, knee, ankle }) => hip && knee && ankle)) return null;
    const bounds = new THREE.Box3().setFromObject(model);
    const height = bounds.max.y - bounds.min.y;
    if (!Number.isFinite(height) || height <= 0) return null;
    return new ImportedHumanoidRig(scene, model, legs, joints, bounds.min.y, height);
  }

  constructor(scene, model, legs, joints, baseY, height) {
    const { id, title } = model.userData.open_robots;
    this.name = typeof title === 'string' && title.trim() ? title.trim().slice(0, 64) : 'Imported humanoid';
    this.isAndroid = id === 'android';
    if (this.isAndroid) {
      this.legReach = legs[0].knee.node.position.length() + legs[0].ankle.node.position.length();
    }
    // ergoCub's near-straight rest legs need more knee bend to clear the floor during a pivot.
    this.turnBend = id === 'ergocub_sn003' ? 0.72 : 0.38;
    this.joints = joints;
    this.jointCount = joints.size;
    this.legs = legs;
    this.baseY = baseY;
    this.policyOrigin = model.getWorldPosition(new THREE.Vector3());
    this.pelvisY = this.policyOrigin.y;
    // The Open Robots GLBs preserve URDF's local +X heading under a Y-up root.
    const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(model.getWorldQuaternion(new THREE.Quaternion()));
    this.headingOffset = Math.atan2(forward.z, forward.x);
    this.policyHeading = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, this.headingOffset);
    this.policyPosition = new THREE.Vector3();
    const radius = THREE.MathUtils.clamp(height * 0.16, 0.16, 0.4);
    this.capsule = { radius, height: Math.max(0.2, height * 0.94 - radius * 2), contactOffset: CONTACT_OFFSET };
    this.space = new THREE.Group();
    this.space.add(scene);
    this.rotation = new THREE.Quaternion();
    this.turnGait = new TurnGait();
    this.reset();
  }

  reset() {
    // The walking policy may only drive the legs. Clear the previous arm swing too.
    for (const { node, rest } of this.joints.values()) node.quaternion.copy(rest);
    this.phase = 0;
    this.walkVelocity = 0;
    this.stride = 0;
    this.air = 0;
    this.turnGait.reset();
  }

  pose(joint, angle) {
    if (!joint) return;
    const limited = THREE.MathUtils.clamp(angle, joint.min, joint.max);
    joint.node.quaternion.copy(joint.rest).multiply(this.rotation.setFromAxisAngle(joint.axis, limited));
  }

  animate(controller, dt) {
    if (this.policyActive) {
      for (const { node, rest } of this.joints.values()) node.quaternion.copy(rest);
    }
    this.policyActive = false;
    const [x, y, z] = controller.position;
    this.space.position.set(x, y - this.baseY, z);
    // Animation owns the full root orientation, including after a tilted policy pose.
    this.space.quaternion.setFromAxisAngle(AXIS_Y, controller.yaw + this.headingOffset);

    this.stride = THREE.MathUtils.damp(this.stride, Math.min(1, controller.speed / 0.7), 12, dt);
    const rising = controller.verticalSpeed > 0 || this.air > 0;
    const jumpBend = controller.grounded || !rising ? 0 : Math.sin(Math.PI * Math.min(1, controller.airTime / JUMP_CYCLE));
    this.air = THREE.MathUtils.damp(this.air, jumpBend, 22, dt);
    const turn = this.turnGait.update(controller, this.stride, dt) * (1 - this.air);
    const walk = this.stride * (1 - this.air) * (1 - turn);
    if (this.isAndroid) {
      this.animateAndroid(controller, dt, walk, turn);
      return;
    }
    if (controller.speed > 0.02) {
      this.phase += dt * 2 * Math.PI * (0.55 + 0.67 * controller.speed) * controller.direction;
    }

    this.legs.forEach(({ yaw, hip, knee, ankle, shoulder }, side) => {
      const phase = this.phase + side * Math.PI;
      const swing = Math.sin(phase) * walk;
      const lift = Math.max(0, Math.cos(phase)) * walk;
      const step = this.turnGait.foot(side);
      const turnLift = step.lift * turn;
      const turnSwing = step.yaw * turn * (side === 0 ? 0.3 : -0.3);
      this.pose(yaw, step.yaw * turn * (yaw?.axis.z < 0 ? -1 : 1));
      const pitch = (joint, angle) => this.pose(joint, joint?.axis.y < 0 ? -angle : angle);
      const turnBend = this.turnBend * turnLift;
      pitch(hip, -0.33 * swing - 0.10 * lift + turnSwing - 0.5 * turnBend - 0.39 * this.air);
      pitch(knee, 0.48 * lift + turnBend + 0.78 * this.air);
      pitch(ankle, 0.17 * swing - 0.23 * lift - turnSwing - 0.5 * turnBend - 0.30 * this.air);
      pitch(shoulder, 0.21 * swing - 0.37 * this.air);
    });
  }

  // Android A1 has two equal leg links. Match stance foot travel to the
  // controller and solve both knees from the ankle targets to keep the soles flat.
  animateAndroid(controller, dt, walk, turn) {
    this.walkVelocity = THREE.MathUtils.damp(this.walkVelocity, controller.speed * controller.direction, 14, dt);
    const cadence = 0.85 + 0.9 * Math.abs(this.walkVelocity);
    this.phase = (this.phase + dt * cadence) % 1;
    const t = (this.phase * 2) % 1;
    const halfStep = this.walkVelocity * (1 - this.air) / (4 * cadence);
    const stance = halfStep * (1 - 2 * t);
    const reach = this.legReach;
    const hipHeight = Math.sqrt((reach - 0.004 * walk) ** 2 - stance ** 2);
    this.space.position.y += hipHeight - reach;
    this.legs.forEach((leg, side) => {
      const swing = Math.floor(this.phase * 2) === side;
      const step = this.turnGait.foot(side);
      const yaw = step.yaw * turn;
      const travel = swing ? halfStep * (4 * t * t * (3 - 2 * t) - 2 * t - 1) : stance;
      const forward = travel - yaw * (side ? -0.04375 : 0.04375);
      const lift = swing ? 0.055 * walk * Math.sin(Math.PI * t) ** 2 : 0;
      const down = hipHeight - lift - 0.042 * step.lift * turn - 0.055 * this.air;
      const knee = 2 * Math.acos(Math.min(1, Math.hypot(forward, down) / reach));
      const hip = -Math.atan2(forward, down) - knee / 2;
      this.pose(leg.yaw, yaw);
      this.pose(leg.hip, hip);
      this.pose(leg.knee, knee);
      this.pose(leg.ankle, -hip - knee);
      this.pose(leg.shoulder, 1.55 * travel - 0.37 * this.air);
    });
  }

  applyPolicy(qpos, joints, armSwing) {
    this.policyActive = true;
    this.policyPosition.set(qpos[0], qpos[2], -qpos[1]);
    this.space.quaternion.set(qpos[4], qpos[6], -qpos[5], qpos[3]).multiply(this.policyHeading);
    this.space.position.copy(this.policyOrigin).applyQuaternion(this.space.quaternion)
      .multiplyScalar(-1).add(this.policyPosition);
    joints.forEach((name, index) => this.pose(this.joints.get(name), qpos[7 + index]));
    if (this.isAndroid && armSwing !== undefined) {
      this.pose(this.legs[0].shoulder, armSwing);
      this.pose(this.legs[1].shoulder, -armSwing);
    }
  }

  get position() {
    if (this.policyActive) return this.policyPosition.toArray();
    const { x, y, z } = this.space.position;
    return [x, y + this.pelvisY, z];
  }
}
