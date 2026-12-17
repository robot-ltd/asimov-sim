// Offline only. The packed room has world-space geometry and non-overlapping
// uv1 charts. Project it both into the atlas and into orthographic depth maps.
const directions = 192;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));

// Sample at pixel centres. The scanline bounds keep long diagonal edges (walls,
// floorboards, etc.) cheap even when viewed almost edge on.
function rasterize(indices, xy, width, height, visit) {
  for (let i = 0; i < indices.length; i += 3) {
    let a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    if (xy[a + 1] > xy[b + 1]) [a, b] = [b, a];
    if (xy[b + 1] > xy[c + 1]) [b, c] = [c, b];
    if (xy[a + 1] > xy[b + 1]) [a, b] = [b, a];
    const ax = xy[a], ay = xy[a + 1], bx = xy[b], by = xy[b + 1], cx = xy[c], cy = xy[c + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!area) continue; // Includes triangles without an atlas chart.
    const du = (cy - ay) / area, dv = (ay - by) / area;
    const top = Math.max(0, Math.ceil(ay - 0.5));
    const bottom = Math.min(height, Math.ceil(cy - 0.5));
    for (let y = top; y < bottom; y++) {
      const py = y + 0.5;
      const x1 = ax + (cx - ax) * (py - ay) / (cy - ay);
      const x2 = py < by ? ax + (bx - ax) * (py - ay) / (by - ay)
        : bx + (cx - bx) * (py - by) / (cy - by);
      const left = Math.max(0, Math.ceil(Math.min(x1, x2) - 0.5));
      const right = Math.min(width, Math.ceil(Math.max(x1, x2) - 0.5));
      let u = (left + 0.5 - ax) * du - (py - ay) * (cx - ax) / area;
      let v = (left + 0.5 - ax) * dv + (py - ay) * (bx - ax) / area;
      for (let x = left; x < right; x++, u += du, v += dv) {
        visit(y * width + x, a, b, c, 1 - u - v, u, v);
      }
    }
  }
}

function receivers(meshes, width, height) {
  const count = width * height;
  const valid = new Uint8Array(count);
  const points = new Float32Array(3 * count);
  const normals = new Float32Array(3 * count);
  for (const { geometry } of meshes) {
    const { position, normal, uv1 } = geometry.attributes;
    if (!uv1) continue;
    const p = position.array, n = normal.array;
    const xy = new Float32Array(p.length);
    for (let i = 0; i < uv1.count; i++) {
      xy[3 * i] = uv1.getX(i) * width;
      xy[3 * i + 1] = (1 - uv1.getY(i)) * height;
    }
    rasterize(geometry.index.array, xy, width, height, (pixel, a, b, c, s, t, u) => {
      const k = pixel * 3;
      for (let j = 0; j < 3; j++) {
        points[k + j] = s * p[a + j] + t * p[b + j] + u * p[c + j];
        normals[k + j] = s * n[a + j] + t * n[b + j] + u * n[c + j];
      }
      const length = Math.hypot(normals[k], normals[k + 1], normals[k + 2]);
      if (!length) return;
      for (let j = 0; j < 3; j++) normals[k + j] /= length;
      valid[pixel] = 1;
    });
  }
  return { valid, points, normals, blocked: new Float32Array(count), total: new Float32Array(count) };
}

// Centre each shadow map on the room. A square enclosing its bounding sphere
// keeps texel size and the self-shadow bias constant across directions.
function bounds(meshes) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { geometry } of meshes) {
    const p = geometry.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        min[j] = Math.min(min[j], p[i + j]);
        max[j] = Math.max(max[j], p[i + j]);
      }
    }
  }
  const center = min.map((x, i) => (x + max[i]) / 2);
  const span = Math.hypot(...min.map((x, i) => max[i] - x));
  return { center, span };
}

function sample(step, casters, atlas, shadow) {
  const { depth, size, scale, center } = shadow;
  const angle = goldenAngle * step;
  const dy = 1 - (step + 0.5) * 2 / directions;
  const radius = Math.sqrt(1 - dy * dy);
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const dx = radius * cos, dz = radius * sin;
  const ux = scale * sin, uz = -scale * cos;
  const vx = -scale * dy * cos, vy = scale * radius, vz = -scale * dy * sin;
  const u0 = size / 2 - (ux * center[0] + uz * center[2]);
  const v0 = size / 2 - (vx * center[0] + vy * center[1] + vz * center[2]);

  depth.fill(-Infinity);
  for (const { p, projected, indices } of casters) {
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      projected[i] = ux * x + uz * z + u0;
      projected[i + 1] = vx * x + vy * y + vz * z + v0;
      projected[i + 2] = dx * x + dy * y + dz * z;
    }
    rasterize(indices, projected, size, size, (pixel, a, b, c, s, t, u) => {
      const d = projected[a + 2] * s + projected[b + 2] * t + projected[c + 2] * u;
      if (d > depth[pixel]) depth[pixel] = d;
    });
  }

  const { points, normals, blocked, total, valid } = atlas;
  const bias = 0.75 / scale;
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) continue;
    const k = i * 3;
    const weight = dx * normals[k] + dy * normals[k + 1] + dz * normals[k + 2];
    if (weight <= 0) continue;
    total[i] += weight;
    const x = points[k], y = points[k + 1], z = points[k + 2];
    const u = Math.floor(ux * x + uz * z + u0);
    const v = Math.floor(vx * x + vy * y + vz * z + v0);
    const gap = depth[u + v * size] - (dx * x + dy * y + dz * z);
    // Project the offset along the normal to avoid acne at grazing angles.
    // Distant blockers still count as they can hide nearer geometry.
    if (gap * weight > bias) blocked[i] += weight * (0.6 + 0.4 / (1 + gap * gap));
  }
}

function output({ valid, total, blocked }, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  const light = new Uint8ClampedArray(valid.length).fill(255);
  for (let i = 0; i < valid.length; i++) {
    if (total[i]) light[i] = 255 * (1 - blocked[i] / total[i]);
  }
  // Extend charts into their gutters for bilinear sampling and mipmaps.
  for (let pass = 1; pass <= 5; pass++) {
    for (let i = 0; i < valid.length; i++) {
      if (valid[i]) continue;
      const x = i % width;
      const first = x ? -1 : 0, last = x < width - 1 ? 1 : 0;
      let sum = 0, count = 0;
      for (let y = i - width; y <= i + width; y += width) {
        for (let j = y + first; j <= y + last; j++) {
          if (valid[j] && valid[j] <= pass) {
            sum += light[j];
            count++;
          }
        }
      }
      if (count) {
        valid[i] = pass + 1;
        light[i] = sum / count;
      }
    }
  }
  light[(height - 1) * width] = 255;
  for (let i = 0; i < light.length; i++) {
    const j = i * 4;
    image.data[j] = image.data[j + 1] = image.data[j + 2] = light[i];
    image.data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export async function bakeAO(room, width, height) {
  const meshes = [];
  room.traverse(item => { if (item.isMesh) meshes.push(item); });
  const atlas = receivers(meshes, width, height);
  const { center, span } = bounds(meshes);
  const casters = meshes.filter(item => item.castShadow).map(({ geometry }) => {
    const p = geometry.attributes.position.array;
    return { p, projected: new Float32Array(p.length), indices: geometry.index.array };
  });
  const size = Math.max(512, width, height);
  const shadow = { depth: new Float32Array(size * size), size, center, scale: (size - 2) / span };
  for (let i = 0; i < directions; i++) {
    sample(i, casters, atlas, shadow);
    if (i % 4 === 3) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return output(atlas, width, height);
}
