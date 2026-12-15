import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';
import { STLLoader } from '../vendor/three/loaders/STLLoader.js';

const hardware = {
  h1: {
    company: 'Unitree Robotics', model: 'H1', height: 'Approx. 180 cm', weight: 'Approx. 47 kg',
    dof: '19 in the standard configuration', extra: ['Peak knee torque', 'Approx. 360 N·m'],
    links: [
      ['Manufacturer source', 'https://www.unitree.com/h1/'],
      ['Joint configuration', 'https://github.com/unitreerobotics/unitree_ros/blob/34e7506c5333666f7c6dad6bfeeca2176cace70b/robots/h1_description/urdf/h1.urdf'],
    ],
  },
  h2: {
    company: 'Unitree Robotics', model: 'H2', height: '182 cm', weight: 'Approx. 70 kg with battery',
    dof: '31', extra: ['Peak leg joint torque', '360 N·m'],
    links: [['Manufacturer source', 'https://www.unitree.com/H2/']],
  },
  r1: {
    company: 'Unitree Robotics', model: 'R1', height: '123 cm', weight: 'Approx. 29 kg with battery',
    dof: '26', extra: ['Battery life', 'Approx. 1 hour'],
    links: [['Manufacturer source', 'https://www.unitree.com/R1/']],
  },
  luna: {
    company: 'LimX Dynamics', model: 'Luna', height: '160 cm', weight: '56 kg with battery',
    dof: '27 body DoF', extra: ['Sensors', '6-axis IMU and RGB camera'],
    links: [['Manufacturer source', 'https://www.limxdynamics.com/en/products/luna/spec']],
  },
  oli: {
    company: 'LimX Dynamics', model: 'Oli EDU', height: '165 cm', weight: 'Up to 55 kg with battery',
    dof: '31 body DoF', extra: ['Peak motor torque', '150 N·m'],
    links: [
      ['Manufacturer source', 'https://www.limxdynamics.com/en/products/oli/spec'],
      ['Manufacturer FAQ', 'https://www.limxdynamics.com/en/products/oli/faq'],
    ],
  },
  ergocub: {
    company: 'Istituto Italiano di Tecnologia (IIT)', model: 'ergoCub', height: '150 cm',
    weight: '56.7 kg (research configuration)', dof: '36',
    extra: ['Sensors', 'Depth camera, lidar and force/torque sensors'],
    links: [['Research hardware specifications', 'https://www.nature.com/articles/s42256-026-01272-2#Fig1']],
  },
  android: {
    company: 'ROBOT LTD', model: 'Android.AI AP-1', height: '107 cm', weight: '22.7 kg',
    dof: '27 including both grippers', extra: ['Walking policy', 'Android.AI AW-1'],
    links: [['ROBOT LTD', 'https://robot.ltd/']],
  },
};

const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(1, 0, 0);
const METRES_TO_MM = 1000;
const DEGREES = 180 / Math.PI;
const H1_PATH = new URL('../assets/h1/', import.meta.url);

function jointControl(name, node, type, axis, min, max) {
  if (type === 'continuous') [min, max] = [-Math.PI, Math.PI];
  const linear = type === 'prismatic';
  if ((!linear && type !== 'continuous' && type !== 'revolute')
      || !Number.isFinite(min) || !Number.isFinite(max) || max <= min
      || axis.length !== 3 || !axis.every(Number.isFinite)) return null;
  const direction = new THREE.Vector3(...axis);
  if (!direction.lengthSq()) return null;
  direction.normalize();
  const orientation = node.quaternion.clone();
  const position = node.position.clone();
  const rotation = new THREE.Quaternion();
  const neutral = THREE.MathUtils.clamp(0, min, max);
  if (linear) direction.applyQuaternion(orientation);
  return {
    name, min, max, neutral, linear, continuous: type === 'continuous',
    set(value) {
      const amount = THREE.MathUtils.clamp(value, min, max);
      if (linear) node.position.copy(position).addScaledVector(direction, amount);
      else node.quaternion.copy(orientation).multiply(rotation.setFromAxisAngle(direction, amount));
    },
  };
}

function vector(element, attribute, fallback = [0, 0, 0]) {
  return element?.getAttribute(attribute)?.trim().split(/\s+/).map(Number) ?? fallback;
}

function placeUrdfNode(object, origin) {
  object.position.fromArray(vector(origin, 'xyz'));
  object.rotation.set(...vector(origin, 'rpy'), 'ZYX');
}

async function h1File(path, format) {
  const response = await fetch(new URL(path, H1_PATH));
  if (!response.ok) throw new Error(`H1 preview request returned HTTP ${response.status}.`);
  return response[format]();
}

async function loadH1Preview() {
  const xml = new DOMParser().parseFromString(await h1File('h1.urdf', 'text'), 'application/xml');
  if (!xml.querySelector('robot')) throw new Error('The H1 robot description could not be read.');
  const links = new Map();
  const visuals = [];
  for (const link of xml.querySelectorAll('robot > link')) {
    const node = new THREE.Group();
    node.name = link.getAttribute('name');
    links.set(node.name, node);
    for (const visual of link.querySelectorAll(':scope > visual')) {
      const mesh = visual.querySelector('geometry > mesh');
      if (mesh) visuals.push({ node, visual, mesh, file: mesh.getAttribute('filename').split('/').pop() });
    }
  }
  const loader = new STLLoader();
  const files = [...new Set(visuals.map(({ file }) => file))];
  const buffers = await Promise.all(files.map(file => h1File(`meshes/${file}`, 'arrayBuffer')));
  const geometry = new Map(files.map((file, index) => [file, loader.parse(buffers[index])]));
  const shell = new THREE.MeshStandardMaterial({ color: 0x303438, metalness: .34, roughness: .45 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9ba5a1, metalness: .41, roughness: .43 });
  const logo = new THREE.MeshStandardMaterial({ color: 0xf28c68, roughness: .6 });
  for (const { node, visual, mesh, file } of visuals) {
    const material = file.startsWith('logo') ? logo : /ankle|knee/.test(file) ? metal : shell;
    const object = new THREE.Mesh(geometry.get(file), material);
    placeUrdfNode(object, visual.querySelector('origin'));
    object.scale.fromArray(vector(mesh, 'scale', [1, 1, 1]));
    node.add(object);
  }
  const joints = [];
  for (const joint of xml.querySelectorAll('robot > joint')) {
    const parent = links.get(joint.querySelector('parent').getAttribute('link'));
    const child = links.get(joint.querySelector('child').getAttribute('link'));
    if (!parent || !child) continue;
    placeUrdfNode(child, joint.querySelector('origin'));
    parent.add(child);
    const limit = joint.querySelector('limit');
    const control = jointControl(joint.getAttribute('name'), child, joint.getAttribute('type'),
      vector(joint.querySelector('axis'), 'xyz', [1, 0, 0]),
      Number(limit?.getAttribute('lower') ?? NaN), Number(limit?.getAttribute('upper') ?? NaN));
    if (control) joints.push(control);
  }
  const root = new THREE.Group();
  root.rotation.x = -Math.PI / 2;
  for (const link of links.values()) if (!link.parent) root.add(link);
  return { root, joints };
}

function glbPreview(scene) {
  const joints = [];
  let humanoid;
  scene.traverse(node => {
    if (!humanoid && node.userData.open_robots?.kind === 'humanoid') humanoid = node;
    const definition = node.userData.robot_joint;
    if (!definition || !Array.isArray(definition.axis)) return;
    const control = jointControl(node.name, node, definition.type, definition.axis, definition.lower, definition.upper);
    if (control) joints.push(control);
  });
  const root = new THREE.Group();
  if (humanoid) {
    const forward = FRONT.clone().applyQuaternion(humanoid.getWorldQuaternion(new THREE.Quaternion()));
    root.quaternion.setFromAxisAngle(UP, Math.atan2(forward.z, forward.x));
  }
  root.add(scene);
  return { root, joints };
}

function createViewer(host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D robot preview');
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x292d25);
  scene.add(new THREE.HemisphereLight(0xffefd9, 0x7a8474, 2.25));
  const key = new THREE.DirectionalLight(0xffe0b9, 3.4);
  key.position.set(4, 6, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xb6d7ec, 2);
  rim.position.set(-3, 4, -4);
  scene.add(rim);
  const grid = new THREE.GridHelper(8, 32, 0x626d59, 0x41483b);
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(35, 1, .01, 50);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  const viewAngle = new THREE.Vector3(1, .32, .74).normalize();
  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  return {
    render,
    show(root) {
      scene.add(root);
      const bounds = new THREE.Box3().setFromObject(root);
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      grid.position.set(sphere.center.x, bounds.min.y - .005, sphere.center.z);
      resize();
      const halfAngle = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
      const distance = 1.08 * Math.max(sphere.radius, .25) / Math.sin(halfAngle);
      controls.target.copy(sphere.center);
      controls.minDistance = sphere.radius * .7;
      controls.maxDistance = distance * 3;
      camera.position.copy(sphere.center).addScaledVector(viewAngle, distance);
      controls.update();
      render();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function jointGroup(name) {
  if (/hip|knee|ankle|toe/.test(name)) return 'Legs';
  if (/thumb|index|middle|ring|pinky|pinkie|gripper/.test(name)) return 'Hands';
  if (/shoulder|elbow|wrist/.test(name)) return 'Arms';
  if (/head|neck|camera/.test(name)) return 'Head';
  return 'Torso and other joints';
}

const jointLabel = name => name.replace(/^l_/, 'left_').replace(/^r_/, 'right_')
  .replace(/_joint$/, '').replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());

export function createRobotProfiles({ dialog, loadGlb, disposeModel }) {
  const find = selector => dialog.querySelector(selector);
  const select = find('#profileRobot');
  const hardwareCard = find('#profileHardware');
  const specs = find('#profileSpecs');
  const sources = find('#profileSources');
  const canvas = find('#profileView');
  const status = find('#profileStatus');
  const list = find('#profileJoints');
  const reset = find('#profileReset');
  const jointHelp = find('#profileJointHelp');
  let request = 0;
  let viewer, model;
  let resetters = [];

  function showHardware(id, name) {
    const data = hardware[id];
    const concept = id === 'android';
    hardwareCard.querySelector('summary').textContent = concept ? 'Simulation specifications' : 'Hardware specifications';
    const fields = data ? [
      [concept ? 'Designer' : 'Manufacturer', data.company], ['Model', data.model], ['Height', data.height],
      ['Weight', data.weight], [concept ? 'Simulated DoF' : 'Hardware DoF', data.dof], data.extra,
    ] : [['Model', name], ['Hardware specifications', 'Unavailable for this import']];
    specs.replaceChildren(...fields.map(([label, value]) => {
      const item = element('div');
      item.append(element('dt', label), element('dd', value));
      return item;
    }));
    sources.replaceChildren(...(data?.links ?? []).map(([label, url]) => {
      const link = element('a', label);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      return link;
    }));
    sources.hidden = !data;
  }

  function showJoints(joints) {
    const groups = new Map();
    for (const [index, joint] of joints.entries()) {
      const groupName = jointGroup(joint.name);
      if (!groups.has(groupName)) {
        const group = element('details', undefined, 'joint-group');
        group.open = groups.size === 0;
        group.setAttribute('name', 'profile-joint-groups');
        group.append(element('summary', groupName));
        groups.set(groupName, group);
        list.append(group);
      }
      const row = element('div', undefined, 'joint-control');
      const input = element('input');
      const label = element('label', jointLabel(joint.name));
      const output = element('output');
      const factor = joint.linear ? METRES_TO_MM : DEGREES;
      const unit = joint.linear ? ' mm' : '°';
      const format = value => `${Number(value.toFixed(1))}${unit}`;
      input.type = 'range';
      input.id = `profile-joint-${index}`;
      input.min = joint.min * factor;
      input.max = joint.max * factor;
      input.step = 'any';
      label.htmlFor = input.id;
      const range = element('small', joint.continuous ? 'Continuous · one turn' :
        `${format(Number(input.min))} to ${format(Number(input.max))}`);
      range.id = `${input.id}-limits`;
      input.setAttribute('aria-describedby', range.id);
      output.setAttribute('for', input.id);
      output.setAttribute('aria-hidden', 'true');
      const apply = () => {
        const value = Number(input.value);
        joint.set(value / factor);
        output.value = format(value);
        input.setAttribute('aria-valuetext', `${Number(value.toFixed(1))} ${joint.linear ? 'millimetres' : 'degrees'}`);
      };
      const restore = () => { input.value = joint.neutral * factor; apply(); };
      input.addEventListener('input', () => { apply(); viewer.render(); });
      restore();
      resetters.push(restore);
      row.append(label, output, input, range);
      groups.get(groupName).append(row);
    }
    reset.disabled = !joints.length;
    jointHelp.textContent = joints.length
      ? 'Move a slider to test the joint’s range in the preview.'
      : 'This robot has no joints with a usable range.';
  }

  function clearModel() {
    if (model) disposeModel(model.root);
    model = null;
    resetters = [];
    reset.disabled = true;
    list.replaceChildren();
    list.scrollTop = 0;
  }

  async function loadSelection() {
    const current = ++request;
    const id = select.value;
    const name = select.selectedOptions[0].textContent;
    clearModel();
    viewer?.render();
    showHardware(id, name);
    status.hidden = false;
    status.textContent = `Loading ${name}…`;
    jointHelp.textContent = '';
    try {
      const next = id === 'h1' ? await loadH1Preview() : glbPreview((await loadGlb(id)).scene);
      if (request !== current || !dialog.open) {
        disposeModel(next.root);
        return;
      }
      model = next;
      viewer ??= createViewer(canvas);
      showJoints(model.joints);
      viewer.show(model.root);
      status.hidden = true;
    } catch (error) {
      if (request !== current || !dialog.open) return;
      clearModel();
      status.textContent = `Preview unavailable. ${error.message}`;
    }
  }

  select.addEventListener('change', loadSelection);
  reset.addEventListener('click', () => {
    for (const restore of resetters) restore();
    viewer?.render();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    request++;
    clearModel();
    viewer?.dispose();
    viewer = null;
  });

  return {
    open(entries, id) {
      select.replaceChildren(...entries.map(([value, name]) => new Option(name, value)));
      select.value = id;
      if (!select.value) select.selectedIndex = 0;
      hardwareCard.open = matchMedia('(min-width:661px) and (min-height:681px)').matches;
      dialog.showModal();
      loadSelection();
    },
  };
}
