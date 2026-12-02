import * as THREE from 'three';
import { STLLoader } from '../vendor/three/loaders/STLLoader.js';

const RUN_CYCLE = 0.92;
const JUMP_CYCLE = 0.71;
const HIP_HEIGHT = 1.018;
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
    this.actions = [this.idle, this.walk, this.jump];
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
  }

  animate(controller, dt) {
    const [x, y, z] = controller.position;
    this.stride = THREE.MathUtils.damp(this.stride, Math.min(1, controller.speed / 0.65), 12, dt);
    const jumping = !controller.grounded && controller.airTime > 0 && (controller.verticalSpeed > 0 || this.air > 0);
    this.air = THREE.MathUtils.damp(this.air, Number(jumping), 18, dt);
    this.walk.time = (this.walk.time + dt * (0.45 + 0.54 * controller.speed)) % RUN_CYCLE;
    this.jump.time = Math.min(controller.airTime, JUMP_CYCLE - 0.001);
    this.idle.setEffectiveWeight((1 - this.air) * (1 - this.stride));
    this.walk.setEffectiveWeight((1 - this.air) * this.stride);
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
