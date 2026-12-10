import { getMujoco, PolicySimulation } from './policy.js?v=c11efccc7168';

const R1_CHECKPOINT = 'b0ce756d84957ea9fb4252fead1594445e0b6c9f7b3369db055efe2ddf2fb424';
const H2_LAYERS = [255, 256, 256, 128, 14];
const R1_LAYERS = [83, 512, 256, 128, 24];

const base = id => new URL(`../assets/${id}/`, import.meta.url);
async function fetchAsset(id, path, reader) {
  const response = await fetch(new URL(path, base(id)));
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status}).`);
  return response[reader]();
}

class DenseActor {
  constructor(sizes, tensors) {
    this.layers = sizes.slice(1).map((size, i) => ({
      weights: tensors[i * 2], bias: tensors[i * 2 + 1], output: new Float32Array(size),
    }));
    this.output = this.layers.at(-1).output;
  }

  evaluate(input) {
    for (let layerIndex = 0; layerIndex < this.layers.length; layerIndex++) {
      const { weights, bias, output } = this.layers[layerIndex];
      const hidden = layerIndex < this.layers.length - 1;
      for (let row = 0; row < output.length; row++) {
        let sum = bias[row];
        const offset = row * input.length;
        for (let i = 0; i < input.length; i++) sum += weights[offset + i] * input[i];
        output[row] = hidden && sum < 0 ? Math.expm1(sum) : sum;
      }
      input = output;
    }
    return this.output;
  }
}

export function readDenseActor(buffer, sizes) {
  const values = new Float32Array(buffer);
  let offset = 0;
  const take = size => {
    const end = offset + size;
    const valuesForLayer = values.subarray(offset, end);
    offset = end;
    return valuesForLayer;
  };
  const tensors = sizes.slice(1).flatMap((size, i) => [take(size * sizes[i]), take(size)]);
  if (offset !== values.length) throw new Error('Invalid dense policy weights.');
  return new DenseActor(sizes, tensors);
}

// The R1 package uses plain ONNX tensor initializers. Read them from the exact
// pinned checkpoint only, so the browser needs neither an ONNX runtime nor Node.
function* fields(bytes) {
  let offset = 0;
  function varint() {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      shift += 7;
    } while (byte & 128);
    return value;
  }
  while (offset < bytes.length) {
    const tag = varint();
    const wire = tag & 7;
    const field = tag >> 3;
    if (wire === 2) {
      const length = varint();
      yield [field, bytes.subarray(offset, offset + length)];
      offset += length;
    } else if (wire === 0) varint();
    else if (wire === 1) offset += 8;
    else if (wire === 5) offset += 4;
    else throw new Error('Invalid ONNX checkpoint.');
  }
}

export function loadR1Checkpoint() {
  return fetchAsset('r1', `policy.onnx?v=${R1_CHECKPOINT.slice(0, 12)}`, 'arrayBuffer').then(readR1Checkpoint);
}

export async function readR1Checkpoint(data) {
  if (data.byteLength !== 844778) throw new Error('Choose the published SpacemiT R1 policy.onnx file.');
  if (!globalThis.crypto?.subtle) throw new Error('Open Asimov Sim over HTTPS or localhost to check the R1 file.');
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== R1_CHECKPOINT) throw new Error('This file does not match the supported SpacemiT R1 checkpoint.');
  const reader = new TextDecoder();
  const graph = new Map(fields(new Uint8Array(data))).get(7);
  const tensors = new Map();
  for (const [tag, value] of fields(graph)) {
    if (tag !== 5) continue;
    const tensor = new Map(fields(value));
    const name = reader.decode(tensor.get(8));
    tensors.set(name, new Float32Array(tensor.get(9).slice().buffer));
  }
  return {
    weights: [0, 2, 4, 6].flatMap(i => [tensors.get(`mlp.${i}.weight`), tensors.get(`mlp.${i}.bias`)]),
    mean: tensors.get('obs_normalizer._mean'),
    deviation: tensors.get('onnx::Div_24'),
  };
}

export class VelocityPolicySimulation extends PolicySimulation {
  static async create(id, r1Checkpoint) {
    const [xml, config, mujoco] = await Promise.all([
      fetchAsset(id, 'dynamics.xml', 'text'), fetchAsset(id, 'controller.json', 'json'), getMujoco(),
    ]);
    const isH2 = id === 'h2';
    const meshes = [...new DOMParser().parseFromString(xml, 'application/xml').querySelectorAll('asset mesh')];
    const [actor, buffers] = await Promise.all([
      isH2 ? fetchAsset(id, 'policy.f32', 'arrayBuffer').then(buffer => readDenseActor(buffer, H2_LAYERS)) : new DenseActor(R1_LAYERS, r1Checkpoint.weights),
      Promise.all(meshes.map(async mesh => {
        const name = mesh.getAttribute('file');
        return [name, new Uint8Array(await fetchAsset(id, `meshes/${name}`, 'arrayBuffer'))];
      })),
    ]);
    const vfs = new mujoco.MjVFS();
    for (const [name, data] of buffers) vfs.addBuffer(name, data);
    return new VelocityPolicySimulation(mujoco, vfs, xml, actor, config, isH2 ? null : r1Checkpoint);
  }

  constructor(mujoco, vfs, xml, actor, config, r1Checkpoint) {
    super(mujoco, vfs, xml, actor);
    this.config = config;
    this.joints = config.joints;
    this.r1Checkpoint = r1Checkpoint;
    this.target = new Float32Array(this.joints.length);
    this.observation = new Float32Array(r1Checkpoint ? R1_LAYERS[0] : H2_LAYERS[0]);
    this.history = config.history?.map(values => Float32Array.from(values));
    this.lastAction = new Float32Array(actor.output.length);
  }

  matchesModel(model) {
    const count = this.joints.length;
    return model.nq === 7 + count && model.nv === 6 + count && model.nu === count;
  }

  reset([x, y, z]) {
    this.mj.mj_resetData(this.model, this.data);
    const q = this.data.qpos;
    q[0] = x;
    q[1] = -z;
    this.spawnHeight = q[2] += y;
    q.set(this.config.rest, 7);
    this.target.set(this.config.rest);
    this.mj.mj_forward(this.model, this.data);
    this.history?.forEach((values, i) => values.set(this.config.history[i]));
    this.lastAction.fill(0);
    this.counter = 0;
    this.fallen = false;
  }

  step({ forward, turn }) {
    if (this.fallen) return;
    const q = this.data.qpos;
    const v = this.data.qvel;
    const [w, x, y, z] = q.subarray(3, 7);
    const gravity = [2 * (w * y - z * x), -2 * (w * x + z * y), 1 - 2 * (w * w + z * z)];
    if (this.r1Checkpoint) this.updateR1(q, v, gravity, forward, turn);
    else this.updateH2(q, v, gravity, forward, turn);

    const { kp, kd } = this.config;
    const torque = this.data.ctrl;
    for (let step = 0; step < 10; step++) {
      for (let i = 0; i < this.joints.length; i++) torque[i] = kp[i] * (this.target[i] - q[7 + i]) - kd[i] * v[6 + i];
      this.mj.mj_step(this.model, this.data);
    }
    this.counter++;
    this.fallen = !Number.isFinite(q[2]) || q[2] < this.spawnHeight - 0.38;
  }

  updateH2(q, v, gravity, forward, turn) {
    const { controlled, rest } = this.config;
    const rows = [
      [v[3] * 0.2, v[4] * 0.2, v[5] * 0.2], gravity, [forward, 0, turn],
      controlled.map(i => q[7 + i] - rest[i]), controlled.map(i => v[6 + i] * 0.05), this.lastAction,
    ];
    let offset = 0;
    this.history.forEach((history, i) => {
      const row = rows[i];
      history.copyWithin(0, row.length);
      history.set(row, history.length - row.length);
      this.observation.set(history, offset);
      offset += history.length;
    });
    this.lastAction.set(this.actor.evaluate(this.observation));
    controlled.forEach((index, i) => { this.target[index] = Math.max(-10, Math.min(10, rest[index] + 0.5 * this.lastAction[i])); });
  }

  updateR1(q, v, gravity, forward, turn) {
    const { rest, scale, blend, phasePeriod } = this.config;
    const { mean, deviation } = this.r1Checkpoint;
    const phase = this.counter * 0.02 * 2 * Math.PI / phasePeriod;
    const moving = Math.abs(forward) + Math.abs(turn) > 0.1;
    const obs = this.observation;
    obs.set([v[3], v[4], v[5], ...gravity, forward, 0, turn, moving ? Math.sin(phase) : 0, moving ? Math.cos(phase) : 0]);
    for (let i = 0; i < this.joints.length; i++) {
      obs[11 + i] = q[7 + i] - rest[i];
      obs[35 + i] = v[6 + i];
      obs[59 + i] = this.lastAction[i];
    }
    for (let i = 0; i < obs.length; i++) obs[i] = (obs[i] - mean[i]) / deviation[i];
    const action = this.actor.evaluate(obs);
    for (let i = 0; i < action.length; i++) {
      this.lastAction[i] = action[i];
      this.target[i] += blend * (rest[i] + scale[i] * action[i] - this.target[i]);
    }
  }
}
