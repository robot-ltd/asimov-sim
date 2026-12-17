import * as THREE from 'three';

// Shared across the floor and tabletop plants, including the two small maps.
let sharedParts;

function texture(paint) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  paint(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function leafSurface(ctx) {
  const green = ctx.createLinearGradient(0, 0, 256, 0);
  for (const [u, color] of [[0, '#638141'], [.03, '#295339'], [.42, '#517b41'],
    [.5, '#729745'], [.53, '#355f36'], [.96, '#204732'], [1, '#547741']]) {
    green.addColorStop(u, color);
  }
  ctx.fillStyle = green;
  ctx.fillRect(0, 0, 256, 512);
  for (const side of [-1, 1]) {
    for (let y = 0; y < 565; y += 6) {
      ctx.strokeStyle = y % 18 ? '#c6df8126' : '#0a291f55';
      ctx.beginPath();
      ctx.moveTo(128, y);
      ctx.quadraticCurveTo(128 + side * 80, y + 12, 128 + side * 128, y + 47 + 6 * Math.sin(y));
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#98af63';
  ctx.fillRect(126, 0, 4, 512);
}

function stoneware(ctx) {
  const glaze = ctx.createLinearGradient(0, 0, 0, 512);
  glaze.addColorStop(0, '#67554a');
  glaze.addColorStop(.26, '#e2d6c5');
  glaze.addColorStop(.72, '#d6c5ac');
  glaze.addColorStop(1, '#9c8265');
  ctx.fillStyle = glaze;
  ctx.fillRect(0, 0, 256, 512);
  let seed = 42;
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 4500; i++) {
    ctx.fillStyle = i % 3 ? '#71412844' : '#fff5e68c';
    ctx.fillRect(random() * 256, random() * 512, .25 + random() * .4, 1 + random() * 3);
  }
}

function createParts() {
  const profile = [[0, 0], [.139, 0], [.144, .009], [.144, .02], [.157, .023],
    [.166, .034], [.174, .063], [.207, .296], [.207, .324], [.203, .332],
    [.193, .334], [.187, .33], [.186, .323], [.181, .285]];
  const pot = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 40);
  const soil = new THREE.CircleGeometry(.185, 40).rotateX(-Math.PI / 2).translate(0, .297, 0);
  const stem = new THREE.CylinderGeometry(.0045, .009, 1, 7, 1, true).translate(0, .5, 0);
  return {
    pot, soil, stem,
    ceramic: new THREE.MeshStandardMaterial({ map: texture(stoneware), roughness: .62 }),
    compost: new THREE.MeshStandardMaterial({ color: 0x33281f, roughness: 1 }),
    stalk: new THREE.MeshStandardMaterial({ color: 0x53723c, roughness: .66 }),
    foliage: new THREE.MeshStandardMaterial({
      map: texture(leafSurface), side: THREE.DoubleSide, roughness: .48,
    }),
  };
}

// Sweep each blade along a circular arc. The edges curl around the midrib
// and twist towards the tip, catching different highlights as the camera moves.
function blade(length, pitch, bend, twist) {
  const leaf = new THREE.PlaneGeometry(1, 1, 6, 11);
  const { position, uv } = leaf.attributes;
  for (let i = 0; i < position.count; i++) {
    const u = 2 * uv.getX(i) - 1;
    const t = 1 - uv.getY(i);
    const angle = pitch - bend * t;
    const radius = length / bend;
    const y = radius * (Math.cos(angle) - Math.cos(pitch));
    const z = radius * (Math.sin(pitch) - Math.sin(angle));
    const width = length * .207 * (.018 + Math.sin(Math.PI * t ** .88) ** .73);
    const fold = width * (u * twist * t - .23 * Math.abs(u) + .05 * u * u * Math.sin(18 * t));
    position.setXYZ(i, u * width, y + fold * Math.cos(angle), z - fold * Math.sin(angle));
  }
  leaf.computeVertexNormals();
  return leaf;
}

export function plant(parent, x, z, y = 0, scale = 1) {
  const parts = sharedParts ??= createParts();
  const plant = new THREE.Group();
  plant.position.set(x, y, z);
  plant.scale.setScalar(scale);
  parent.add(plant);
  function add(shape, material) {
    const mesh = new THREE.Mesh(shape, material);
    mesh.castShadow = mesh.receiveShadow = true;
    plant.add(mesh);
    return mesh;
  }
  add(parts.pot, parts.ceramic);
  add(parts.soil, parts.compost);

  const count = scale < .65 ? 12 : 18;
  const phase = x * 3 + z;
  for (let i = 0; i < count; i++) {
    const age = i / (count - 1);
    const angle = i * 2.4 + phase;
    const variation = Math.sin(3.7 * i + phase);
    const height = .16 + .38 * age + .037 * variation;
    const spread = .12 - .074 * age;
    const origin = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    const stem = add(parts.stem, parts.stalk);
    stem.position.copy(origin).multiplyScalar(.045);
    stem.position.y = .29;
    stem.scale.y = Math.hypot(spread, height);
    stem.rotation.set(Math.atan2(spread, height), angle, 0, 'YXZ');
    const leaf = add(blade(.30 + .116 * age + .045 * Math.cos(angle),
      .53 + 1.05 * age, 1.32 - .77 * age + .15 * variation, .52 * variation), parts.foliage);
    leaf.position.copy(stem.position).addScaledVector(origin, spread);
    leaf.position.y += height;
    leaf.rotation.y = angle;
  }
}
