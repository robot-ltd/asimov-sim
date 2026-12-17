import * as THREE from 'three';
import {
  palette, material, surface, box, round, softBox, plant, furnishing, batchRoom, photo, finish, loadFinishes, lightingAssets,
} from './interior.js';
import { bedroom, living } from './lounge.js';
import { kitchen } from './kitchen.js?v=2510b10664e0';

const wallHeight = 2.55;

function addWall(environment, x, z, width, depth, height = wallHeight, bottom = 0) {
  const room = environment.visual;
  furnishing(environment, palette.plaster, [x, bottom + height / 2, z], [width, height, depth]);
  if (!bottom) {
    box(room, palette.cream, [x, 0.05, z], [width + 0.034, 0.10, depth + 0.034]);
    box(room, palette.cream, [x, 0.103, z], [width + 0.024, 0.009, depth + 0.024]);
  }
  // Leave the exposed tops of cut-down walls flush with the plaster.
  if (bottom + height >= wallHeight) {
    box(room, palette.cream, [x, wallHeight, z], [width + 0.016, 0.024, depth + 0.016]);
  }
}

function windowFrame(room, x, z, w, view) {
  const y = 1.59;
  for (const h of [0.95, 2.23]) {
    box(room, palette.frame, [x, h, z], [w + 0.03, 0.055, 0.16]);
  }
  for (const offset of [-w / 2, 0, w / 2]) {
    softBox(room, palette.frame, [x + offset, y, z], [0.05, 1.28, 0.16], 0.004);
  }
  for (const offset of [-w / 4, w / 4]) {
    box(room, palette.metal, [x + offset, y, z], [0.014, 1.28, 0.026]);
  }
  box(room, palette.metal, [x, 1.92, z], [w, 0.02, 0.028]);
  softBox(room, palette.counter, [x, 0.928, z + 0.041], [w + 0.17, 0.052, 0.286], 0.005);
  const pane = box(room, view, [x, y, z - 0.025], [w, 1.28, 0.005]);
  pane.castShadow = pane.receiveShadow = false;
}

// Folded linen hangs just inside the bedroom reveal.
function curtains(room) {
  const cloth = material(0xe4ded2, 1);
  cloth.side = THREE.DoubleSide;
  const railZ = -3.30; // Keep the deepest folds clear of the windowsill.
  const rail = round(room, palette.frame, [-2.81, 2.324, railZ], 0.013, 2.98);
  rail.rotation.z = Math.PI / 2;
  for (const side of [-1, 1]) {
    const sheet = new THREE.PlaneGeometry(1, 1, 52, 12);
    const { position, uv } = sheet.attributes;
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const wave = Math.sin(u * Math.PI * 9 + v * 0.28);
      position.setXYZ(i, (u - 0.5) * (0.47 - v * 0.12),
        v * 2.28 + 0.036 + 0.012 * wave * (1 - v), wave * (0.04 + 0.02 * (1 - v)));
    }
    sheet.computeVertexNormals();
    const panel = new THREE.Mesh(sheet, cloth);
    panel.position.set(-2.81 + side * 1.195, 0, railZ);
    panel.castShadow = panel.receiveShadow = true;
    room.add(panel);
    for (let i = -2; i <= 2; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.004, 5, 12), palette.metal);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(panel.position.x + i * 0.078, 2.32, railZ);
      room.add(ring);
    }
  }
}

// The lounge window is single-sided to keep the cutaway open from outside.
function loungeWindow(room, view) {
  const bottom = 0.59, width = 3.55, height = wallHeight - bottom;
  const frame = (mat, u, y, w, h, depth = 0) => {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    panel.rotation.y = Math.PI / 2;
    panel.position.set(-4.81 + depth, y, 1.78 + u);
    room.add(panel);
  };
  frame(view, 0, bottom + height / 2, width, height);
  for (const y of [bottom, wallHeight]) frame(palette.frame, 0, y, width, 0.056, 0.004);
  frame(palette.metal, 0, 1.97, width, 0.019, 0.005);
  for (const i of [-2, -1, 0, 1, 2]) {
    frame(palette.frame, i * (width - 0.04) / 4, bottom + height / 2, 0.042, height, 0.006);
  }
}

function outdoors() {
  const view = new THREE.ShaderMaterial({
    uniforms: { forest: { value: null } },
    vertexShader: `
      varying vec2 wall;
      varying vec3 ray;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        // The rear windows run along +X and the lounge window along -Z.
        wall = vec2(position.x - max(position.z, 0.0), position.y - 1.3);
        ray = world.xyz - cameraPosition;
        if (position.z > 0.0) ray = vec3(-ray.z, ray.y, ray.x);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      varying vec2 wall;
      varying vec3 ray;
      uniform sampler2D forest;
      void main() {
        // Aim 0.8 m past the glass. Soften the projection at grazing angles
        // and within 0.6 m of the pane. Separate axes keep tree trunks vertical.
        vec2 offset = 0.8 * ray.xy * inversesqrt(ray.xy * ray.xy + ray.z * ray.z + 0.36);
        vec2 forestUv = vec2(0.695, 0.50) + (wall + offset) * vec2(0.075, 0.15);
        vec3 trees = texture2D(forest, forestUv, 0.6).rgb;
        gl_FragColor = vec4(vec3(0.043, 0.057, 0.061) + 1.7 * trees, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  photo('woodland', map => { view.uniforms.forest.value = map; });
  return view;
}

function oak() {
  const floor = material(0xbd9165, 1);
  for (const [name, key] of [['oak', 'map'], ['oak-normal', 'normalMap'], ['oak-roughness', 'roughnessMap']]) {
    photo(name, map => {
      map.rotation = Math.PI / 2;
      map.repeat.set(3.1, 4.2);
      if (key === 'map') map.anisotropy = 2;
      floor[key] = map;
      if (key === 'map') floor.color.setScalar(1.36);
      floor.needsUpdate = true;
    }, key === 'map');
  }
  floor.normalScale.setScalar(0.75);
  return floor;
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

export function buildHome() {
  const env = { name: 'Residential Lab', visual: new THREE.Group(), boxes: [], spawn: [0.27, 0, 1.50], groundY: -0.315 };
  env.boxes.push({ center: [0, -0.15, 0], size: [9.88, 0.30, 7.37] });
  loadFinishes();
  const view = outdoors();
  const room = env.visual;
  box(room, palette.frame, [0, -0.16, 0], [9.88, 0.30, 7.37]);
  box(room, palette.stone, [0, -0.275, 0], [10.08, 0.08, 7.58]);
  box(room, oak(), [0, -0.012, 0], [9.76, 0.024, 7.23]);
  // The back and both rear side walls are full height.
  const back = -3.57;
  for (const [x, w] of [[-4.46, 0.85], [-0.56, 2.05], [3.95, 1.84]]) {
    addWall(env, x, back, w, 0.18);
  }
  for (const [center, width] of [[-2.81, 2.45], [1.74, 2.58]]) {
    addWall(env, center, back, width, 0.18, 0.95);
    addWall(env, center, back, width, 0.18, 0.32, 2.23);
    windowFrame(room, center, back + 0.012, width, view);
  }
  addWall(env, -4.81, -1.7375, 0.17, 3.485);
  addWall(env, -4.81, 1.78, 0.17, 3.55, 0.59);
  addWall(env, -1.33, -2.55, 0.15, 1.81, 1.48);
  addWall(env, -3.83, -0.44, 1.91, 0.15, 0.91);
  addWall(env, -1.57, -0.44, 0.43, 0.15, 0.91);
  addWall(env, 4.81, -1.7375, 0.17, 3.485);
  addWall(env, 4.81, 2.09, 0.17, 2.96, 0.42);
  box(room, palette.frame, [0, 0.024, 3.61], [9.62, 0.047, 0.071]);
  art(room, -0.87, 1.65, -3.465, 0.52, 0.66, 0);
  art(room, -0.21, 1.60, -3.465, 0.47, 0.54, 1);
  loungeWindow(room, view);
  curtains(room);
  bedroom(env);
  living(env);
  kitchen(env);
  plant(room, 4.22, 2.83, 0, 1.02);
  furnishing(env, palette.walnut, [3.82, 0.23, 2.81], [0.51, 0.44, 0.55], 0.017);
  round(room, palette.linen, [3.81, 0.50, 2.82], 0.08, 0.08);
  batchRoom(room);
  // Use a second UV channel so baked shade stays fixed as surface textures tile.
  const occlusion = new URL('../assets/interior/occlusion.webp?v=026801b9bed2', import.meta.url);
  new THREE.TextureLoader(lightingAssets).load(occlusion.href, map => {
    map.channel = 1;
    for (const { material } of room.children) {
      if (!material.isMeshStandardMaterial) continue;
      material.aoMap = map;
      material.aoMapIntensity = 1.1;
      material.needsUpdate = true;
    }
  });
  return env;
}

export function buildFlat() {
  const visual = new THREE.Group();
  const group = new THREE.GridHelper(14, 14, 0xffb684, 0x404449);
  group.material.transparent = true;
  group.material.opacity = 0.62;
  group.position.y = 0.002;
  visual.add(group);
  const slab = material(0x92948f, 0.72);
  photo('concrete', map => {
    map.repeat.setScalar(4);
    finish(slab, map, 0xbec5ce);
  });
  box(visual, slab, [0, -0.016, 0], [14, 0.032, 14]);
  const line = material(0xd4864c);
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
