import * as THREE from 'three';
import { mergeGeometries } from '../vendor/three/utils/BufferGeometryUtils.js';
import { RoomAtlas } from './room-atlas.js';
export { plant } from './plant.js';

export const material = (color, roughness = 0.84, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

export const lightingAssets = new THREE.LoadingManager();
const loader = new THREE.TextureLoader(lightingAssets);
const asset = name => new URL('../assets/interior/' + name, import.meta.url).href;

// Leave the untextured finish visible if a map is slow or unavailable.
export function photo(name, apply, color = true) {
  loader.load(asset(name + '.webp'), map => {
    if (color) map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    apply(map);
  });
}

export function finish(mat, map, tint = 0xffffff) {
  mat.map = map;
  mat.color.set(tint);
  mat.needsUpdate = true;
}

export const palette = {
  plaster: material(0xeee9df),
  cream: material(0xf8f6ef, 0.56),
  stone: material(0x83847e),
  frame: material(0x36291f, 0.45),
  walnut: material(0x976548, 0.46),
  counter: material(0xeceae2, 0.34),
  olive: material(0x8c927a, 0.94),
  oliveDark: material(0x525e4c),
  linen: material(0xfff9ec, 1),
  flax: material(0xd1baa4, 1),
  russet: material(0xbb593a, 0.96),
  ceramic: material(0xe6d4bc, 0.32),
  metal: material(0x383838, 0.31, 0.55),
  screen: material(0x121822, 0.16, 0.66),
  soil: material(0x3a3026),
};

export function seeded(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export function surface(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function loadFinishes() {
  for (const mat of [palette.plaster, palette.counter, palette.walnut]) mat.userData.metric = true;
  photo('walnut', map => {
    map.repeat.set(0.72, 0.72);
    finish(palette.walnut, map);
  });
  photo('plaster', map => {
    map.repeat.setScalar(0.52);
    for (const mat of [palette.plaster, palette.counter]) {
      finish(mat, map);
      mat.color.multiplyScalar(1.24);
      mat.bumpMap = map;
      mat.bumpScale = mat === palette.plaster ? 0.005 : 0.002;
    }
  });

  const random = seeded(715);
  const weave = surface(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8f6f1';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 2) {
      ctx.fillStyle = 'rgba(65,49,32,' + random() * 0.18 + ')';
      ctx.fillRect(i, 0, 1, h);
      ctx.fillRect(0, i, w, 1);
      for (let j = 0; j < h; j += 4) {
        ctx.fillStyle = random() > 0.5 ? '#ffffff77' : '#27190833';
        ctx.fillRect(i, j + i % 4, 1, 2);
      }
    }
  });
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.repeat.setScalar(3.2);
  for (const mat of [palette.olive, palette.linen, palette.flax, palette.russet]) {
    mat.map = weave;
    mat.userData.metric = true;
  }
}

export function rugTexture(color, line) {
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
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
export const sphere = new THREE.SphereGeometry(1, 20, 14);

export function mesh(parent, geometry, mat, position, scale, rotation = 0) {
  const object = new THREE.Mesh(geometry, mat);
  object.position.set(...position);
  object.scale.set(...scale);
  object.rotation.y = rotation;
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

export const box = (parent, mat, position, size, ry = 0) => mesh(parent, cube, mat, position, size, ry);
export const round = (parent, mat, position, radius, height) =>
  mesh(parent, cylinder, mat, position, [radius, height, radius]);

export function groupAt(parent, x, y, z, rotation = 0) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = rotation;
  parent.add(group);
  return group;
}

// Constrain each edge to a quarter circle, leaving the centre of each face flat.
export function softBox(parent, mat, position, size, radius, ry = 0) {
  const steps = radius > 0.02 ? 7 : 3;
  const geo = new THREE.BoxGeometry(...size, steps, steps, steps);
  const { position: pos, normal } = geo.attributes;
  const r = Math.min(radius, ...size.map(n => n * 0.499));
  const flat = new THREE.Vector3(...size).multiplyScalar(0.5).subScalar(r);
  const min = flat.clone().negate();
  const point = new THREE.Vector3(), direction = new THREE.Vector3(), anchor = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    point.fromBufferAttribute(pos, i);
    for (const axis of ['x', 'y', 'z']) {
      const t = point[axis] / (flat[axis] + r);
      point[axis] = Math.sign(t) * (flat[axis] + r * (Math.abs(t) * steps - 1) / (steps - 1));
    }
    anchor.copy(point).clamp(min, flat);
    direction.subVectors(point, anchor).normalize();
    point.copy(anchor).addScaledVector(direction, r);
    normal.setXYZ(i, direction.x, direction.y, direction.z);
    pos.setXYZ(i, point.x, point.y, point.z);
  }
  return mesh(parent, geo, mat, position, [1, 1, 1], ry);
}

export function furnishing(environment, mat, center, size, radius = 0) {
  environment.boxes.push({ center, size });
  return radius ? softBox(environment.visual, mat, center, size, radius)
    : box(environment.visual, mat, center, size);
}

// The room never articulates. Submit one mesh per finish instead of drawing every
// cabinet pull, stem, chair leg and seam individually on each simulation frame.
export function batchRoom(root) {
  root.updateMatrixWorld(true);
  const atlas = new RoomAtlas();
  const batches = new Map();
  root.traverse(item => {
    if (!item.isMesh) return;
    const { material: mat, castShadow, receiveShadow } = item;
    const key = [mat.id, castShadow, receiveShadow].join('/');
    if (!batches.has(key)) batches.set(key, { mat, castShadow, receiveShadow, geometries: [] });
    const geo = item.geometry.clone();
    if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
    atlas.add(geo, item);
    geo.applyMatrix4(item.matrixWorld);
    batches.get(key).geometries.push(geo);
  });
  atlas.pack();
  root.clear();
  for (const { mat, castShadow, receiveShadow, geometries } of batches.values()) {
    const batch = new THREE.Mesh(mergeGeometries(geometries), mat);
    batch.castShadow = castShadow;
    batch.receiveShadow = receiveShadow;
    root.add(batch);
  }
}
