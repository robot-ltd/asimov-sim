import * as THREE from 'three';

const material = (color, roughness = 0.84, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

const palette = {
  plaster: material(0xd4c5ad),
  cream: material(0xe4d7bd),
  stone: material(0xa4a494),
  frame: material(0x574331),
  walnut: material(0x775136),
  counter: material(0xd3c9ac),
  olive: material(0x7b8364),
  oliveDark: material(0x444e3b),
  linen: material(0xdad2bb),
  flax: material(0xb9ab8f),
  russet: material(0xaa6248),
  ceramic: material(0xc1a27a),
  metal: material(0x323833, 0.45, 0.38),
  screen: material(0x232b27, 0.24, 0.35),
  soil: material(0x3a3026),
};

function seeded(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function surface(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function woodTexture() {
  const random = seeded(31);
  return surface(1536, 1024, (ctx, w, h) => {
    const row = 32;
    for (let y = 0; y < h; y += row) {
      for (let x = -Math.floor(random() * 250); x < w;) {
        const length = 160 + random() * 190;
        const light = 55 + random() * 11;
        ctx.fillStyle = `hsl(${27 + random() * 8} 39% ${light}%)`;
        ctx.fillRect(x, y, length + 1, row);
        for (let i = 0; i < 28; i++) {
          ctx.fillStyle = i % 2 ? '#3a251310' : '#fceac018';
          ctx.fillRect(x + random() * length, y + random() * row, random() * length * 0.49, 0.5 + random());
        }
        ctx.strokeStyle = '#55423055';
        ctx.strokeRect(x, y, length + 1, row);
        x += length;
      }
    }
  });
}

function rugTexture(color, line) {
  const random = seeded(14);
  return surface(512, 512, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 22000; i++) {
      ctx.fillStyle = i % 2 ? '#fff2c82b' : '#35291f25';
      ctx.fillRect(random() * w, random() * h, 1 + random() * 3, 1);
    }
    ctx.strokeStyle = line;
    for (const [inset, width] of [[14, 2], [24, 6], [35, 2], [47, 1]]) {
      ctx.lineWidth = width;
      ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    }
    ctx.lineWidth = 1;
    for (let y = 65; y < h - 60; y += 21) {
      for (let x = 65; x < w - 60; x += 23) {
        ctx.beginPath();
        ctx.moveTo(x, y - 3);
        ctx.lineTo(x + 5, y);
        ctx.lineTo(x, y + 3);
        ctx.lineTo(x - 5, y);
        ctx.closePath();
        ctx.stroke();
      }
    }
  });
}

const cube = new THREE.BoxGeometry();
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 20);
const sphere = new THREE.SphereGeometry(1, 14, 10);

function mesh(parent, geometry, mat, position, scale, rotation = 0) {
  const object = new THREE.Mesh(geometry, mat);
  object.position.set(...position);
  object.scale.set(...scale);
  object.rotation.y = rotation;
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

const box = (parent, mat, position, size, ry = 0) => mesh(parent, cube, mat, position, size, ry);
const round = (parent, mat, position, radius, height) =>
  mesh(parent, cylinder, mat, position, [radius, height, radius]);

function groupAt(parent, x, y, z, rotation = 0) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = rotation;
  parent.add(group);
  return group;
}

function furnishing(environment, mat, center, size) {
  environment.boxes.push({ center, size });
  return box(environment.visual, mat, center, size);
}

function addWall(environment, x, z, width, depth, height = 2.55, bottom = 0) {
  const slab = furnishing(environment, palette.plaster, [x, bottom + height / 2, z], [width, height, depth]);
  if (!bottom) {
    box(environment.visual, palette.cream, [x, 0.065, z], [width + 0.036, 0.13, depth + 0.036]);
  }
  if (bottom + height > 2.5) {
    box(environment.visual, palette.cream, [x, bottom + height, z], [width + 0.024, 0.056, depth + 0.024]);
  }
  return slab;
}

function windowFrame(environment, x, z, w) {
  const visual = environment.visual;
  const y = 1.59;
  const top = 0.64;
  for (const height of [y - top, y + top]) box(visual, palette.frame, [x, height, z], [w + 0.03, 0.053, 0.18]);
  for (const offset of [-w / 2, 0, w / 2]) box(visual, palette.frame, [x + offset, y, z], [0.047, 1.28, 0.18]);
  box(visual, palette.cream, [x, y - top - 0.04, z + 0.035], [w + 0.34, 0.08, 0.32]);
  const glass = new THREE.MeshStandardMaterial({ color: 0xb6c9ac, transparent: true, opacity: 0.18, side: THREE.DoubleSide, roughness: 0.24 });
  const panel = box(visual, glass, [x, y, z], [w, 1.24, 0.008]);
  panel.castShadow = false;
}

function plant(parent, x, z, y = 0, scale = 1) {
  const g = groupAt(parent, x, y, z);
  g.scale.setScalar(scale);
  const pot = new THREE.CylinderGeometry(0.22, 0.16, 0.33, 16);
  mesh(g, pot, palette.ceramic, [0, 0.165, 0], [1, 1, 1]);
  round(g, palette.soil, [0, 0.318, 0], 0.195, 0.02);
  const random = seeded(63);
  for (let i = 0; i < 10; i++) {
    const angle = i * 2.4;
    const distance = 0.07 + random() * 0.24;
    const height = 0.46 + random() * 0.56;
    const leaf = mesh(g, sphere, i % 3 === 0 ? palette.olive : palette.oliveDark,
      [Math.sin(angle) * distance, height, Math.cos(angle) * distance],
      [0.085 + random() * 0.055, 0.18 + random() * 0.09, 0.024], angle);
    leaf.rotateX(0.3 + random() * 0.86);
  }
}

function art(parent, x, y, z, w, h, kind) {
  const tex = surface(192, 220, (ctx, width, height) => {
    ctx.fillStyle = '#dbc6a7'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = kind ? '#94765c' : '#626c54';
    ctx.beginPath(); ctx.ellipse(96, 93, 53, 67, kind ? 0.4 : -0.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = kind ? '#cec092' : '#b46e52';
    ctx.beginPath(); ctx.ellipse(127, 145, 35, 31, 0, 0, Math.PI * 2); ctx.fill();
  });
  box(parent, palette.frame, [x, y, z], [w + 0.07, h + 0.07, 0.044]);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex }));
  face.position.set(x, y, z + 0.024);
  parent.add(face);
}

function bedroom(env) {
  const room = env.visual;
  const bedX = -3.08;
  const bedZ = -1.88;
  furnishing(env, palette.walnut, [bedX, 0.19, bedZ], [1.58, 0.31, 2.11]);
  furnishing(env, palette.walnut, [bedX, 0.47, -2.98], [1.63, 0.94, 0.12]);
  furnishing(env, palette.linen, [bedX, 0.42, bedZ], [1.47, 0.26, 2.02]);
  box(room, palette.flax, [bedX, 0.57, -1.61], [1.49, 0.10, 1.31]);
  box(room, palette.flax, [bedX - 0.726, 0.43, -1.61], [0.052, 0.29, 1.30]);
  box(room, palette.russet, [bedX, 0.63, -1.22], [1.49, 0.034, 0.38]);
  for (const side of [-1, 1]) {
    mesh(room, sphere, palette.linen, [bedX + side * 0.36, 0.592, -2.55], [0.34, 0.1, 0.215], side * 0.15);
    const x = bedX + side * 1.09;
    furnishing(env, palette.walnut, [x, 0.25, -2.62], [0.44, 0.48, 0.45]);
    box(room, palette.flax, [x, 0.33, -2.385], [0.11, 0.019, 0.016]);
  }
  round(room, palette.metal, [-4.17, 0.58, -2.62], 0.024, 0.22);
  mesh(room, new THREE.CylinderGeometry(0.096, 0.17, 0.18, 20), palette.linen, [-4.17, 0.77, -2.62], [1, 1, 1]);
  plant(room, -1.99, -2.62, 0.49, 0.42);
}

function living(env) {
  const room = env.visual;
  box(room, new THREE.MeshStandardMaterial({ map: rugTexture('#a59a7e', '#716654') }), [-2.03, 0.004, 1.96], [3.25, 0.011, 2.48]);
  furnishing(env, palette.oliveDark, [-3.45, 0.25, 1.97], [0.95, 0.33, 2.26]);
  furnishing(env, palette.olive, [-3.83, 0.51, 1.97], [0.19, 0.68, 2.24]);
  for (const side of [-1, 1]) {
    furnishing(env, palette.olive, [-3.46, 0.47, 1.97 + side * 1.03], [0.92, 0.44, 0.19]);
    box(room, palette.olive, [-3.37, 0.46, 1.97 + side * 0.46], [0.7, 0.18, 0.86]);
    const pillow = mesh(room, sphere, side < 0 ? palette.russet : palette.flax,
      [-3.68, 0.63, 1.97 + side * 0.68], [0.115, 0.22, 0.23], side * 0.1);
    pillow.rotation.z = 0.24;
  }
  const tableX = -1.97;
  furnishing(env, palette.walnut, [tableX, 0.39, 2.0], [0.68, 0.10, 1.21]);
  for (const x of [-0.24, 0.24]) for (const z of [-0.48, 0.48]) {
    box(room, palette.frame, [tableX + x, 0.18, 2.0 + z], [0.059, 0.35, 0.059]);
  }
  box(room, palette.cream, [-2.07, 0.455, 1.79], [0.27, 0.026, 0.19], -0.14);
  box(room, palette.russet, [-2.06, 0.477, 1.77], [0.21, 0.021, 0.15], 0.11);
  round(room, palette.ceramic, [-1.9, 0.49, 2.33], 0.083, 0.098);
  plant(room, -4.27, 3.01, 0, 0.86);
  furnishing(env, palette.walnut, [-1.92, 0.25, 3.27], [1.52, 0.43, 0.30]);
  box(room, palette.screen, [-1.92, 0.79, 3.31], [0.98, 0.54, 0.057]);
  box(room, palette.metal, [-1.92, 0.50, 3.31], [0.32, 0.06, 0.16]);
}

function kitchen(env) {
  const room = env.visual;
  const baseZ = -3.12;
  for (let i = 0; i < 6; i++) {
    const x = 0.45 + i * 0.64;
    furnishing(env, i === 5 ? palette.metal : palette.oliveDark, [x, 0.42, baseZ], [0.63, 0.84, 0.64]);
    box(room, i === 5 ? palette.metal : palette.olive, [x, 0.42, baseZ + 0.333], [0.59, 0.73, 0.037]);
    box(room, palette.metal, [x, 0.67, baseZ + 0.365], [0.15, 0.022, 0.032]);
  }
  furnishing(env, palette.counter, [2.05, 0.875, baseZ], [3.89, 0.085, 0.72]);
  furnishing(env, palette.counter, [3.96, 0.875, -2.46], [0.71, 0.085, 1.35]);
  furnishing(env, palette.oliveDark, [3.96, 0.42, -2.45], [0.63, 0.84, 1.31]);
  box(room, palette.metal, [1.64, 0.928, baseZ], [0.55, 0.026, 0.39]);
  box(room, palette.stone, [1.64, 0.944, baseZ], [0.47, 0.009, 0.31]);
  round(room, palette.metal, [1.64, 1.015, baseZ - 0.222], 0.029, 0.17);
  box(room, palette.metal, [1.64, 1.10, baseZ - 0.153], [0.048, 0.035, 0.16]);
  box(room, palette.screen, [3.65, 0.935, baseZ], [0.56, 0.025, 0.48]);
  for (const x of [3.51, 3.78]) for (const z of [baseZ - 0.10, baseZ + 0.10]) {
    round(room, palette.metal, [x, 0.954, z], 0.073, 0.025);
  }
  box(room, palette.walnut, [2.47, 0.934, -3.07], [0.31, 0.018, 0.25], 0.13);
  round(room, palette.russet, [2.50, 0.974, -3.07], 0.085, 0.07);
  plant(room, 0.58, -3.08, 0.919, 0.45);
  furnishing(env, palette.stone, [4.29, 0.84, -0.9], [0.78, 1.68, 0.68]);
  box(room, palette.metal, [4.09, 1.02, -0.55], [0.028, 0.29, 0.029]);
  box(room, palette.metal, [4.29, 1.25, -0.548], [0.72, 0.013, 0.016]);
  furnishing(env, palette.walnut, [2.5, 0.74, -0.68], [1.48, 0.085, 0.82]);
  for (const x of [1.89, 3.11]) for (const z of [-0.99, -0.37]) {
    box(room, palette.frame, [x, 0.355, z], [0.061, 0.71, 0.061]);
  }
  for (const x of [2.13, 2.85]) for (const z of [-1.33, 0.025]) {
    furnishing(env, palette.flax, [x, 0.43, z], [0.39, 0.065, 0.38]);
    const backZ = z + (z > -0.68 ? 0.17 : -0.17);
    furnishing(env, palette.walnut, [x, 0.63, backZ], [0.39, 0.26, 0.05]);
    for (const dx of [-0.145, 0.145]) for (const dz of [-0.144, 0.144]) {
      box(room, palette.frame, [x + dx, 0.21, z + dz], [0.038, 0.42, 0.038]);
    }
  }
  round(room, palette.linen, [2.59, 0.796, -0.7], 0.18, 0.045);
  for (const [x, z] of [[2.53, -0.66], [2.63, -0.74], [2.67, -0.65]]) {
    mesh(room, sphere, palette.russet, [x, 0.855, z], [0.055, 0.058, 0.055]);
  }
}

export function buildHome() {
  const env = { name: 'Residential Lab', visual: new THREE.Group(), boxes: [], spawn: [0.27, 0, 1.50], groundY: -0.315 };
  env.boxes.push({ center: [0, -0.15, 0], size: [9.88, 0.30, 7.37] });
  const room = env.visual;
  box(room, palette.frame, [0, -0.16, 0], [9.88, 0.30, 7.37]);
  box(room, palette.stone, [0, -0.275, 0], [10.08, 0.08, 7.58]);
  box(room, new THREE.MeshStandardMaterial({ map: woodTexture() }), [0, -0.012, 0], [9.76, 0.024, 7.23]);
  // The back elevation is full height. The other sides expose the interior.
  const back = -3.57;
  for (const [x, w] of [[-4.46, 0.85], [-0.56, 2.05], [3.95, 1.84]]) {
    addWall(env, x, back, w, 0.18);
  }
  for (const [center, width] of [[-2.81, 2.45], [1.74, 2.58]]) {
    addWall(env, center, back, width, 0.18, 0.95);
    addWall(env, center, back, width, 0.18, 0.32, 2.23);
    windowFrame(env, center, back + 0.012, width);
  }
  addWall(env, -4.81, -1.8, 0.17, 3.48, 1.85);
  addWall(env, -4.81, 1.78, 0.17, 3.55, 0.59);
  addWall(env, -1.33, -2.55, 0.15, 1.81, 1.48);
  addWall(env, -3.83, -0.44, 1.91, 0.15, 0.91);
  addWall(env, -1.57, -0.44, 0.43, 0.15, 0.91);
  addWall(env, 4.81, -1.73, 0.17, 3.47, 0.73);
  addWall(env, 4.81, 2.09, 0.17, 2.96, 0.42);
  box(room, palette.frame, [0, 0.024, 3.61], [9.62, 0.047, 0.071]);
  art(room, -0.87, 1.65, -3.465, 0.52, 0.66, 0);
  art(room, -0.21, 1.60, -3.465, 0.47, 0.54, 1);
  bedroom(env);
  living(env);
  kitchen(env);
  plant(room, 4.22, 2.83, 0, 1.02);
  furnishing(env, palette.walnut, [3.82, 0.23, 2.81], [0.51, 0.44, 0.55]);
  round(room, palette.linen, [3.81, 0.50, 2.82], 0.08, 0.08);
  return env;
}

export function buildFlat() {
  const visual = new THREE.Group();
  const group = new THREE.GridHelper(14, 14, 0xb7986f, 0x657063);
  group.position.y = 0.002;
  visual.add(group);
  box(visual, material(0x515e51), [0, -0.016, 0], [14, 0.032, 14]);
  const line = material(0xa98a63);
  for (const sign of [-1, 1]) {
    box(visual, line, [0, 0.003, 7 * sign], [14, 0.005, 0.035]);
    box(visual, line, [7 * sign, 0.003, 0], [0.035, 0.005, 14]);
  }
  return { name: 'Test Floor', visual, boxes: [], spawn: [0, 0, 0] };
}

export function buildImported(data) {
  const validVector = (vector, min, max) => Array.isArray(vector) && vector.length === 3
    && vector.every(value => Number.isFinite(value) && value >= min && value <= max);
  if (data?.version !== 1 || !Array.isArray(data.boxes) || data.boxes.length > 500
      || data.boxes.some(entry => !validVector(entry?.center, -100, 100)
        || !validVector(entry.size, 0.01, 100)
        || (entry.color != null && !/^#[0-9a-f]{6}$/i.test(entry.color)))) {
    throw new Error('Scene JSON requires version 1 and up to 500 boxes with center and size vectors in metres.');
  }
  const spawn = data.spawn ?? [0, 0, 0];
  if (!validVector(spawn, -100, 100) || spawn[1] < 0) {
    throw new Error('Spawn must be a three-component position at or above the ground plane.');
  }
  const env = {
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 64) : 'Imported Scene',
    visual: new THREE.Group(), boxes: [], spawn,
  };
  const materials = new Map();
  for (const { center, size, color = '#b3a38e' } of data.boxes) {
    if (!materials.has(color)) materials.set(color, material(color));
    furnishing(env, materials.get(color), center, size);
  }
  return env;
}
