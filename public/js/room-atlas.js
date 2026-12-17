import * as THREE from 'three';

// The offline baker and browser share this layout. Each broad surface has
// unique coordinates for ambient shade, independent of its repeating finish.
export const atlasSize = 2048;
const border = 6;
const density = 77;

export class RoomAtlas {
  faces = [];

  add(geo, item) {
    const { position, uv } = geo.attributes;
    const coords = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
    geo.setAttribute('uv1', coords);
    // Small details cast shadows but sample the white texel at the origin.
    if (geo.type !== 'BoxGeometry' || !item.receiveShadow) return;
    const size = new THREE.Vector3().setFromMatrixScale(item.matrixWorld);
    const point = new THREE.Vector3();
    const starts = geo.groups.map(group => geo.index.getX(group.start));
    starts.push(position.count);
    for (let face = 0; face < 6; face++) {
      const start = starts[face], end = starts[face + 1];
      const bounds = new THREE.Box2();
      const plane = new THREE.Vector2();
      for (let i = start; i < end; i++) {
        point.fromBufferAttribute(position, i).multiply(size);
        plane.set(face < 2 ? point.z : point.x, face === 2 || face === 3 ? -point.z : point.y);
        // The fabric UVs already follow the cloth over the edge of the mattress.
        if (geo.userData.fabric) plane.fromBufferAttribute(uv, i);
        else if (item.material.userData.metric) uv.setXY(i, plane.x, plane.y);
        bounds.expandByPoint(plane);
        coords.setXY(i, plane.x, plane.y);
      }
      const { x: w, y: h } = bounds.getSize(plane);
      // Omit slivers, the base below floor level and the underside of the floor.
      if (w * h < 0.018 || Math.min(w, h) < 0.035 || item.position.y < -0.1 || (face === 3 && w * h > 20)) {
        coords.array.fill(0, start * 2, end * 2);
        continue;
      }
      for (let i = start; i < end; i++) {
        coords.setXY(i, (coords.getX(i) - bounds.min.x) / w, (coords.getY(i) - bounds.min.y) / h);
      }
      this.faces.push({ coords, start, end, w: Math.round(w * density + 0.0001), h: Math.round(h * density + 0.0001) });
    }
  }

  pack() {
    let x = border, y = border * 2, row = 0;
    this.faces.sort((a, b) => b.h - a.h);
    for (const { coords, start, end, w, h } of this.faces) {
      if (x + w + border > atlasSize) {
        x = border;
        y += row + border * 2;
        row = 0;
      }
      if (y + h + border > atlasSize) throw new Error('Reduce the room atlas density before baking.');
      for (let i = start; i < end; i++) {
        coords.setXY(i, (x + coords.getX(i) * w) / atlasSize, (y + coords.getY(i) * h) / atlasSize);
      }
      x += w + border * 2;
      row = Math.max(row, h);
    }
  }
}
