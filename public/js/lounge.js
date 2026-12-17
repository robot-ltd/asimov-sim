import * as THREE from 'three';
import {
  palette as p, material, mesh, box, round, groupAt, furnishing, plant, softBox, rugTexture,
} from './interior.js';

const brass = material(0xb18a52, 0.34, 0.75);
const unit = [1, 1, 1];

// Lay the weave out in metres on the flat fabric before shaping it.
function fabric(width, height, depth, columns, rows) {
  const shape = new THREE.BoxGeometry(width, height, depth, columns, 1, rows);
  shape.userData.fabric = true;
  const { normal, uv } = shape.attributes;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * (normal.getX(i) ? depth : width),
      uv.getY(i) * (normal.getY(i) ? depth : height));
  }
  return shape;
}

// Keep the closed edge of the pillow thin, with a fuller centre and little
// compression creases where the two pieces of fabric meet.
function pillow(parent, mat, position, width, thickness, depth) {
  const shape = fabric(width, 0.006, depth, 20, 16);
  const pos = shape.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const u = 2 * x / width, v = 2 * z / depth;
    const fullness = Math.max(0, (1 - u * u) * (1 - v * v)) ** 0.42;
    const wrinkle = Math.sin(15 * v + 2 * u) * u ** 4 + Math.sin(20 * u + v) * v ** 4;
    const lift = 0.5 * thickness * fullness * (1 - 0.09 * wrinkle);
    pos.setXYZ(i, x * (0.94 + 0.06 * v * v), y + Math.sign(y) * lift + 0.011 * u * v,
      z * (0.94 + 0.06 * u * u));
  }
  shape.computeVertexNormals();
  return mesh(parent, shape, mat, position, unit);
}

// Wrap both layers of bedding over the mattress edge. Follow the same folds
// on the coverlet, its turned-back edge and the woven runner.
function bedding(room, x) {
  function drape(mat, z, length, height, thickness, edge, drop, rows) {
    const radius = 0.08;
    const arc = radius * Math.PI / 2;
    const span = 0.69 + arc + drop;
    const shape = fabric(2 * span, thickness, length, 48, rows);
    const pos = shape.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i), v = pos.getZ(i);
      const side = Math.sign(u), reach = Math.abs(u);
      const angle = THREE.MathUtils.clamp((reach - 0.69) / radius, 0, Math.PI / 2);
      const fall = Math.max(0, reach - 0.69 - arc);
      const t = z + v;
      const fold = 0.008 * Math.sin(12 * u + 5 * t) + 0.006 * Math.cos(9 * t - 6 * u)
        + 0.004 * Math.sin(27 * u + 9 * t) + 0.003 * Math.sin(19 * t + 4 * u);
      const r = radius + pos.getY(i) + fold;
      pos.setXYZ(i, side * (Math.min(reach, 0.69) + Math.sin(angle) * (r + edge + fall * Math.sin(31 * t) * 0.09)),
        r * Math.cos(angle) - radius - fall, v + 0.014 * Math.sin(9 * u + t));
    }
    shape.computeVertexNormals();
    mesh(room, shape, mat, [x, height, z], unit);
  }
  drape(p.linen, -1.596, 1.46, 0.578, 0.078, 0, 0.225, 28);
  drape(p.flax, -2.185, 0.269, 0.63, 0.037, 0.042, 0.168, 6);
  drape(p.russet, -1.267, 0.512, 0.631, 0.032, 0.044, 0.284, 12);
}

function turned(parent, mat, position, profile) {
  const points = profile.map(([radius, y]) => new THREE.Vector2(radius, y));
  return mesh(parent, new THREE.LatheGeometry(points, 24), mat, position, unit);
}

export function bedroom(env) {
  const room = env.visual;
  const bedX = -3.08;
  const bedZ = -1.88;
  furnishing(env, p.walnut, [bedX, 0.19, bedZ], [1.58, 0.31, 2.11], 0.025);
  furnishing(env, p.walnut, [bedX, 0.47, -2.98], [1.63, 0.94, 0.12], 0.035);
  furnishing(env, p.linen, [bedX, 0.42, bedZ], [1.47, 0.26, 2.02], 0.048);
  box(room, p.frame, [bedX, 0.021, bedZ], [1.44, 0.042, 1.92]);
  softBox(room, p.flax, [bedX, 0.653, -2.906], [1.532, 0.475, 0.074], 0.035);
  bedding(room, bedX);
  for (const side of [-1, 1]) {
    const pillowX = bedX + side * 0.359;
    pillow(room, p.linen, [pillowX, 0.697, -2.675], 0.739, 0.192, 0.451)
      .rotation.set(0.7, -0.05 * side, side * 0.071);
    pillow(room, p.linen, [pillowX, 0.641, -2.429], 0.69, 0.187, 0.405)
      .rotation.set(0.22, 0.09 * side, side * 0.043);
    const x = bedX + side * 1.09;
    furnishing(env, p.walnut, [x, 0.25, -2.62], [0.44, 0.48, 0.45], 0.014);
    box(room, p.frame, [x, 0.01, -2.62], [0.38, 0.02, 0.40]);
    for (const y of [0.15, 0.357]) {
      softBox(room, p.walnut, [x, y, -2.39], [0.412, 0.197, 0.018], 0.006);
      box(room, brass, [x, y + 0.044, -2.37], [0.102, 0.011, 0.024]);
    }
  }
  const lamp = groupAt(room, -4.17, 0.49, -2.62);
  turned(lamp, p.ceramic, [0, 0, 0], [[0, 0], [0.068, 0], [0.094, 0.042], [0.097, 0.09],
    [0.086, 0.116], [0.037, 0.158], [0.036, 0.18], [0, 0.18]]);
  round(lamp, brass, [0, 0.192, 0], 0.022, 0.039);
  turned(lamp, p.linen, [0, 0.189, 0], [[0.146, 0], [0.154, 0], [0.117, 0.174],
    [0.111, 0.174], [0.146, 0]]);
  plant(room, -1.99, -2.62, 0.49, 0.42);
}

function cushion(parent, position, width, height, depth, radius, angle = 0) {
  const cushion = groupAt(parent, ...position);
  cushion.rotation.z = angle;
  softBox(cushion, p.olive, [0, 0, 0], [width, height, depth], radius);

  // Sew a narrow cord around the shoulder of each cushion.
  const points = [];
  const edge = radius * Math.cos(Math.PI / 6);
  for (let corner = 0; corner < 4; corner++) {
    const x = (corner === 0 || corner === 3 ? 1 : -1) * (width / 2 - radius);
    const z = (corner < 2 ? 1 : -1) * (depth / 2 - radius);
    for (let step = 0; step <= 6; step++) {
      const a = (corner + step / 6) * Math.PI / 2;
      points.push(new THREE.Vector3(x + edge * Math.cos(a), (height - radius) / 2, z + edge * Math.sin(a)));
    }
  }
  const seam = new THREE.CatmullRomCurve3(points, true);
  mesh(cushion, new THREE.TubeGeometry(seam, 88, 0.0035, 5, true), p.olive, [0, 0, 0], unit);
}

function sofa(env) {
  const room = env.visual;
  furnishing(env, p.oliveDark, [-3.45, 0.25, 1.97], [0.95, 0.33, 2.26], 0.055);
  furnishing(env, p.olive, [-3.83, 0.51, 1.97], [0.19, 0.68, 2.24], 0.07);
  softBox(room, p.walnut, [-3.45, 0.091, 1.97], [0.893, 0.04, 2.195], 0.01);
  for (const side of [-1, 1]) {
    const z = 1.97 + side * 0.463;
    furnishing(env, p.olive, [-3.46, 0.47, 1.97 + side * 1.03], [0.92, 0.44, 0.19], 0.063);
    cushion(room, [-3.35, 0.473, z], 0.745, 0.164, 0.918, 0.066);
    cushion(room, [-3.662, 0.695, z], 0.468, 0.208, 0.919, 0.094, 0.18 - Math.PI / 2);
    pillow(room, side > 0 ? p.flax : p.russet, [-3.444, 0.718, 1.97 + side * 0.697], 0.411, 0.212, 0.417)
      .rotation.set(0.28 * side, 0.13 * side, -1.12);
    for (const x of [-3.81, -3.09]) round(room, p.frame, [x, 0.04, 1.97 + side], 0.037, 0.08);
  }
}

function coffeeTable(env) {
  const room = env.visual;
  const x = -1.97;
  furnishing(env, p.walnut, [x, 0.39, 2.0], [0.68, 0.10, 1.21], 0.047);
  for (const dx of [-0.24, 0.24]) for (const dz of [-0.48, 0.48]) {
    const leg = new THREE.CylinderGeometry(0.042, 0.024, 0.355, 12);
    mesh(room, leg, p.frame, [x + dx, 0.183, 2.0 + dz], unit).rotation.set(-dz * 0.195, 0, dx * 0.32);
  }
  const table = groupAt(room, x, 0.44, 2.0);
  for (const [y, scale, angle, cover] of [[0, 1, 0.1, p.oliveDark], [0.031, 0.87, -0.16, p.russet]]) {
    const book = groupAt(table, -0.047, y, -0.196, angle);
    book.scale.set(scale, 1, scale);
    box(book, p.linen, [0, 0.015, 0], [0.221, 0.026, 0.292]);
    for (const h of [0.002, 0.029]) box(book, cover, [0, h, 0], [0.232, 0.004, 0.30]);
    box(book, cover, [-0.114, 0.0155, 0], [0.006, 0.031, 0.30]);
  }
  // Small ceramic cup, with a rolled lip and an open handle.
  const cup = groupAt(table, 0.075, 0, 0.248, -0.38);
  round(cup, p.frame, [0, 0.004, 0], 0.088, 0.008);
  turned(cup, p.cream, [0, 0.008, 0], [[0, 0], [0.038, 0], [0.05, 0.021],
    [0.053, 0.091], [0.051, 0.094], [0.047, 0.091], [0.044, 0.02], [0, 0.02]]);
  mesh(cup, new THREE.TorusGeometry(0.027, 0.006, 7, 20), p.cream, [0.058, 0.061, 0], unit);
  round(cup, p.soil, [0, 0.083, 0], 0.047, 0.002);
}

export function living(env) {
  const room = env.visual;
  const rug = new THREE.MeshStandardMaterial({ map: rugTexture('#b5a487', '#76614d'), roughness: 1 });
  box(room, rug, [-2.03, 0.004, 1.96], [3.25, 0.011, 2.48]);
  sofa(env);
  coffeeTable(env);
  plant(room, -4.27, 3.01, 0, 0.86);
  const x = -1.92;
  furnishing(env, p.walnut, [x, 0.25, 3.27], [1.52, 0.43, 0.30], 0.014);
  box(room, p.frame, [x, 0.021, 3.27], [1.401, 0.042, 0.232]);
  for (const side of [-1, 1]) {
    box(room, p.frame, [x + side * 0.37, 0.25, 3.118], [0.732, 0.375, 0.012]);
    for (let i = 0; i < 18; i++) {
      box(room, p.walnut, [x + side * (0.031 + 0.04 * i), 0.25, 3.108], [0.033, 0.375, 0.021]);
    }
  }
  softBox(room, p.metal, [x, 0.789, 3.31], [1.00, 0.572, 0.042], 0.013);
  box(room, p.screen, [x, 0.793, 3.287], [0.98, 0.544, 0.006]);
  softBox(room, p.metal, [x, 0.674, 3.334], [0.66, 0.28, 0.047], 0.018);
  box(room, p.metal, [x, 0.52, 3.32], [0.105, 0.103, 0.058]);
  softBox(room, p.metal, [x, 0.475, 3.27], [0.398, 0.019, 0.218], 0.009);
}
