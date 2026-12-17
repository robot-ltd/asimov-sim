import * as THREE from 'three';
import { palette, material, mesh, box, round, groupAt, furnishing, plant, softBox, sphere } from './interior.js';

const steel = material(0xb9b9b4, 0.32, 0.75);
const bronze = material(0xaf8655, 0.33, 0.74);
const enamel = material(0xa54f32, 0.3, 0.1);
const porcelain = material(0xeee9db, 0.3);
const glass = material(0x161919, 0.13, 0.36);
const sage = material(0x788170, 0.55);
const top = 0.9175;
const baseZ = -3.12;

function turned(parent, finish, profile) {
  const shape = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 28);
  return mesh(parent, shape, finish, [0, 0, 0], [1, 1, 1]);
}

function cupboards(env) {
  const room = env.visual;
  // Recess the plinth and leave room for the sink inside the original cabinet volumes.
  box(room, palette.oliveDark, [2.05, 0.056, baseZ], [3.76, 0.11, 0.54]);
  for (let i = 0; i < 6; i++) {
    const x = 0.45 + i * 0.64;
    const body = furnishing(env, palette.oliveDark, [x, 0.42, baseZ], [0.63, 0.84, 0.64]);
    body.scale.y *= (i === 2 ? 0.63 : 0.77) / 0.84;
    body.position.y = i === 2 ? 0.415 : 0.485;
    if (i === 4) continue;
    const front = groupAt(room, i === 5 ? 3.46 : x, 0.1, -2.8);
    const rows = i === 0 || i === 3 ? [0.305, 0.305, 0.16] : [0.77];
    let bottom = 0;
    for (const h of rows) {
      softBox(front, sage, [0, bottom + h / 2, 0.014], [i === 5 ? 0.25 : 0.634, h - 0.006, 0.028], 0.004);
      if (i !== 5) {
        box(front, bronze, [0, bottom + h - 0.01, 0.042], [0.185, 0.01, 0.03]);
        box(front, bronze, [0, bottom + h - 0.02, 0.055], [0.185, 0.022, 0.004]);
      }
      bottom += h;
    }
  }

  // Keep two simple colliders and cut the visible stone around the sink.
  furnishing(env, palette.counter, [2.05, 0.875, baseZ], [3.89, 0.085, 0.72]).removeFromParent();
  furnishing(env, palette.counter, [3.96, 0.875, -2.46], [0.71, 0.085, 1.35]).removeFromParent();
  const slab = (x1, x2, z1, z2) => softBox(room, palette.counter,
    [(x1 + x2) / 2, top - 0.025, (z1 + z2) / 2], [x2 - x1, 0.05, z2 - z1], 0.004);
  slab(0.105, 1.46, -3.48, -2.76);
  slab(2, 4.315, -3.48, -2.76);
  slab(1.46, 2, -3.48, -3.28);
  slab(1.46, 2, -2.9, -2.76);
  slab(3.605, 4.315, -2.76, -1.785);
  const end = furnishing(env, palette.oliveDark, [3.96, 0.42, -2.45], [0.63, 0.84, 1.31]);
  end.position.y = 0.484;
  end.scale.y *= 0.77 / 0.84;
  box(room, palette.oliveDark, [3.96, 0.056, -2.29], [0.51, 0.11, 0.85]);
  softBox(room, sage, [3.96, 0.484, -1.81], [0.638, 0.761, 0.026], 0.004);
  softBox(room, sage, [3.634, 0.484, -2.286], [0.028, 0.761, 0.958], 0.004);
  box(room, bronze, [3.607, 0.846, -2.18], [0.033, 0.02, 0.19]);
}

function sink(room) {
  const basin = groupAt(room, 1.73, top, -3.09);
  box(basin, palette.metal, [0, -0.16, 0], [0.54, 0.016, 0.38]);
  round(basin, steel, [0, -0.151, 0], 0.044, 0.005);
  round(basin, palette.metal, [0, -0.148, 0], 0.031, 0.004);
  for (const sign of [-1, 1]) {
    box(basin, steel, [sign * 0.265, -0.076, 0], [0.011, 0.152, 0.38]);
    box(basin, steel, [0, -0.076, sign * 0.185], [0.54, 0.152, 0.011]);
  }
  const spout = new THREE.CatmullRomCurve3([[0, -0.232], [0.247, -0.232], [0.321, -0.2],
    [0.35, -0.13], [0.321, -0.06], [0.249, -0.032]].map(([y, z]) => new THREE.Vector3(0, y, z)));
  mesh(basin, new THREE.TubeGeometry(spout, 26, 0.014, 10), steel, [0, 0, 0], [1, 1, 1]);
  round(basin, steel, [0, 0.055, -0.232], 0.025, 0.11);
  round(basin, steel, [0, 0.246, -0.032], 0.018, 0.047);
  round(basin, steel, [0.034, 0.076, -0.232], 0.008, 0.11).rotation.x = -0.28;
}

function range(room) {
  const oven = groupAt(room, 3.01, 0, -2.79);
  softBox(oven, palette.metal, [0, 0.484, 0], [0.632, 0.764, 0.043], 0.008);
  softBox(oven, steel, [0, 0.794, 0.024], [0.61, 0.117, 0.02], 0.005);
  for (const x of [-0.216, 0.216]) {
    round(oven, palette.metal, [x, 0.795, 0.055], 0.036, 0.042).rotation.x = Math.PI / 2;
    box(oven, steel, [x, 0.819, 0.077], [0.004, 0.018, 0.002]);
    box(oven, steel, [x, 0.667, 0.052], [0.025, 0.025, 0.062]);
  }
  box(oven, glass, [0, 0.795, 0.037], [0.155, 0.064, 0.009]);
  softBox(oven, glass, [0, 0.457, 0.026], [0.522, 0.315, 0.02], 0.008);
  softBox(oven, steel, [0, 0.667, 0.083], [0.51, 0.025, 0.026], 0.008);
  const hob = groupAt(room, 3.01, top, baseZ);
  softBox(hob, glass, [0, 0.007, 0], [0.588, 0.014, 0.49], 0.006);
  const ring = new THREE.RingGeometry(0.097, 0.099, 36);
  for (const x of [-0.134, 0.134]) for (const z of [-0.12, 0.1]) {
    mesh(hob, ring, steel, [x, 0.015, z], [1, 1, 1]).rotation.x = -Math.PI / 2;
  }
  const pot = groupAt(hob, -0.134, 0.015, 0.1, -0.28);
  turned(pot, enamel, [[0, 0], [0.083, 0], [0.095, 0.008], [0.111, 0.095],
    [0.107, 0.097], [0.113, 0.101], [0.106, 0.109], [0.068, 0.118], [0, 0.12]]);
  round(pot, palette.metal, [0, 0.129, 0], 0.026, 0.023);
  for (const x of [-0.12, 0.12]) softBox(pot, enamel, [x, 0.08, 0], [0.056, 0.015, 0.066], 0.007);
}

function fridge(env) {
  // Face the dining area and leave 4 cm between the back and the wall.
  const front = groupAt(env.visual, 4.01, 0, -0.9, -Math.PI / 2);
  const cabinet = groupAt(front, 0, 0, 0);
  softBox(cabinet, steel, [0, 0.84, -0.335], [0.78, 1.68, 0.68], 0.027);
  box(cabinet, palette.metal, [0, 0.83, 0], [0.75, 1.645, 0.03]);
  for (const [y, height] of [[0.302, 0.473], [1.12, 1.105]]) {
    softBox(cabinet, steel, [0, y, 0.03], [0.775, height, 0.054], 0.017);
  }
  const handle = groupAt(front, -0.326, 0, 0);
  for (const y of [0.63, 1.16]) box(handle, palette.metal, [0, y, 0.083], [0.024, 0.03, 0.06]);
  softBox(handle, steel, [0, 0.895, 0.115], [0.027, 0.61, 0.026], 0.01);
  front.updateMatrixWorld();
  for (const part of [cabinet, handle]) {
    const bounds = new THREE.Box3().setFromObject(part);
    env.boxes.push({
      center: bounds.getCenter(new THREE.Vector3()).toArray(),
      size: bounds.getSize(new THREE.Vector3()).toArray(),
    });
  }
}

function dining(env) {
  const room = env.visual;
  furnishing(env, palette.walnut, [2.5, 0.74, -0.68], [1.48, 0.085, 0.82], 0.023);
  const leg = new THREE.CylinderGeometry(1, 0.64, 1, 12);
  for (const x of [1.89, 3.11]) for (const z of [-0.99, -0.37]) {
    const post = mesh(room, leg, palette.walnut, [x, 0.35, z], [0.041, 0.704, 0.041]);
    post.rotation.z = Math.sign(x - 2.5) * 0.084;
    post.rotation.x = -Math.sign(z + 0.68) * 0.056;
  }
  // A bentwood back wraps around the upholstered seat.
  const arc = new THREE.Shape();
  arc.moveTo(-0.195, -0.052);
  arc.quadraticCurveTo(0, 0.052, 0.195, -0.052);
  arc.lineTo(0.195, -0.076);
  arc.quadraticCurveTo(0, 0.028, -0.195, -0.076);
  arc.closePath();
  const back = new THREE.ExtrudeGeometry(arc, { depth: 0.13, bevelSegments: 2, bevelSize: 0.004, bevelThickness: 0.004 });
  back.rotateX(Math.PI / 2);
  for (const x of [2.13, 2.85]) for (const z of [-1.33, 0.025]) {
    const sign = z > -0.68 ? 1 : -1;
    furnishing(env, palette.flax, [x, 0.43, z], [0.39, 0.065, 0.38], 0.031);
    const backZ = z + sign * 0.17;
    const rest = furnishing(env, palette.walnut, [x, 0.63, backZ], [0.39, 0.26, 0.05]);
    rest.geometry = back;
    rest.scale.setScalar(1);
    rest.position.set(x, 0.76, backZ + 0.038 * sign);
    rest.rotation.y = sign < 0 ? Math.PI : 0;
    softBox(room, palette.walnut, [x, 0.393, z], [0.377, 0.035, 0.36], 0.016);
    for (const side of [-1, 1]) {
      const upright = round(room, palette.walnut, [x + 0.148 * side, 0.536, z + sign * 0.155], 0.015, 0.333);
      upright.rotation.x = 0.07 * sign;
      for (const end of [-1, 1]) {
        const post = mesh(room, leg, palette.walnut, [x + side * 0.145, 0.193, z + end * 0.144], [0.022, 0.39, 0.022]);
        post.rotation.z = side * 0.086;
        post.rotation.x = -end * 0.116;
      }
    }
  }
  const bowl = groupAt(room, 2.48, 0.7825, -0.71);
  turned(bowl, porcelain, [[0, 0], [0.083, 0], [0.09, 0.012], [0.136, 0.032],
    [0.174, 0.074], [0.17, 0.079], [0.132, 0.043], [0.08, 0.018], [0, 0.015]]);
  const orange = material(0xe58925, 0.52);
  const apple = material(0xa33121, 0.38);
  for (let i = 0; i < 7; i++) {
    const x = i === 6 ? 0 : 0.089 * Math.sin(i * Math.PI / 3);
    const z = i === 6 ? 0 : 0.089 * Math.cos(i * Math.PI / 3);
    const fruit = groupAt(bowl, x, i === 6 ? 0.112 : 0.074, z);
    fruit.rotation.z = 0.41 * Math.cos(4 * i);
    mesh(fruit, sphere, i % 3 === 0 ? apple : orange, [0, 0, 0], [0.045, 0.043, 0.045]);
    round(fruit, palette.frame, [0, 0.044, 0], 0.003, 0.016);
  }
}

export function kitchen(env) {
  const room = env.visual;
  cupboards(env);
  sink(room);
  range(room);
  plant(room, 0.5, -3.12, top, 0.43);
  softBox(room, palette.walnut, [2.35, top + 0.013, -3.09], [0.353, 0.026, 0.26], 0.012, 0.13);
  const shelf = groupAt(room, 3.74, 1.52, -3.346);
  softBox(shelf, palette.walnut, [0, 0, 0], [1.085, 0.049, 0.267], 0.006);
  for (const [x, h] of [[-0.4, 0.23], [-0.227, 0.18], [-0.054, 0.13]]) {
    round(shelf, porcelain, [x, 0.025 + h / 2, 0], 0.068, h);
    round(shelf, palette.walnut, [x, 0.036 + h, 0], 0.071, 0.022);
  }
  plant(shelf, 0.31, 0, 0.025, 0.35);
  fridge(env);
  dining(env);
}
