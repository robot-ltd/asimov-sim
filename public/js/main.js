import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js';
import { buildFlat, buildHome, buildImported } from './environment.js';

const $ = id => document.getElementById(id);
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const sceneButtons = [...document.querySelectorAll('[data-scene]')];
const cameraButtons = [...document.querySelectorAll('[data-camera]')];
const moveButtons = [...document.querySelectorAll('[data-key]')];
const policyButton = modeButtons.find(button => button.dataset.mode === 'policy');
const policyLabel = $('policyLabel');
const touchEntry = $('enterTouch');
const touchExit = $('exitTouch');
const touchControls = $('touchControls');
const touchStick = $('touchStick');
const touchSwitch = $('touchSwitch');
const viewportSwitch = $('switchRobot');
const touchActions = touchControls.querySelector('.touch-actions');
const outsideViewport = document.querySelectorAll('.topbar, .workspace-heading, .inspector, footer');
const robotName = document.querySelector('.robot-card h2');
const robotDetail = document.querySelector('.robot-card p');
const robotOptions = [...document.querySelectorAll('[data-robot]')].map(button => ({
  id: button.dataset.robot, button, remove: button.nextElementSibling, card: button.parentElement,
  state: button.querySelector('.robot-option-state'),
}));
const robotDialog = $('robotDialog');
const robotProfileDialog = $('robotProfile');
const r1PolicyActions = $('r1PolicyActions');
const r1PolicyFile = $('r1PolicyFile');
const robotLabel = $('robotLabel');
const robotLabelToggle = $('toggleRobotLabel');
const robotLabelName = document.createTextNode(robotName.textContent);
robotLabel.replaceChildren(robotLabel.firstElementChild, robotLabelName);
const STEP = 0.02;
const IDLE_INPUT = { forward: 0, turn: 0, jump: false };
const MAX_ANIMATION_SPEED = 1.4;
const MAX_POLICY_SPEED = 0.9;
const MAX_ROBOTS = Number($('startupRobots').dataset.limit);
const spawnOffsets = [[0, 0], [0, -1.25], [1.35, 0], [-1.35, 0], [0, 1.25], [1.35, -1.25], [-1.35, -1.25]];
const libraryNames = {
  android: 'Android A1', h1: 'Unitree H1', h2: 'Unitree H2', r1: 'Unitree R1',
  luna: 'LimX Luna', oli: 'LimX Oli', ergocub: 'IIT ergoCub',
};
const androidPolicyName = 'Android PW1';
const walkingDetails = { luna: 'Model-based walking with balance assistance.', ergocub: 'IIT’s learned gait with simulated balance assistance.' };
const walkingLimits = {
  oli: { speed: 0.5, turn: 0.5 }, ergocub: { speed: 0.4, turn: 0.45 },
  android: { speed: 0.5, turn: 0.85 },
};
const policySpeedLimit = id => walkingLimits[id]?.speed ?? MAX_POLICY_SPEED;
const descriptions = {
  home: 'A furnished single-storey home for testing humanoid locomotion.',
  flat: 'An unobstructed surface for checking gait and balance.',
  imported: 'An imported scene with box colliders.',
};

const held = new Set();
const pointers = new Map();
const loadedRobots = new Map();
const aliases = { ArrowUp: 'KeyW', ArrowLeft: 'KeyA', ArrowDown: 'KeyS', ArrowRight: 'KeyD' };
const movementKeys = new Set(moveButtons.map(button => button.dataset.key));
const joystick = { pointer: null, forward: 0, turn: 0 };

let renderer, camera, controls, world, physy, robotModule;
let environments, importedAsset, importedMixer, r1Checkpoint;
let profilesLoading;
let activeRobotId;
let obstaclesDirty = true;
let sceneId = 'home';
let cameraMode = 'overview';
let showRobotLabel = false;
let ready = false;
let running = true;
let policyLoading = false;
let robotLoading = false;
let jumpQueued = false;
let simTime = 0;
let accumulator = 0;
let previousFrame = 0;
let reportAt = 0;
let frames = 0;
const followTarget = new THREE.Vector3();
const project = new THREE.Vector3();

function setupRendering() {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(1.65, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  $('view').append(renderer.domElement);

  world = new THREE.Scene();
  world.background = new THREE.Color(0x30352b);
  world.fog = new THREE.Fog(0x30352b, 18, 60);
  world.add(new THREE.HemisphereLight(0xfff2d8, 0x726e59, 2.01));
  const sun = new THREE.DirectionalLight(0xffdbab, 3.1);
  sun.position.set(-5.4, 11, 6.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -10;
  sun.shadow.camera.right = sun.shadow.camera.top = 10;
  sun.shadow.camera.far = 30;
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.00012;
  world.add(sun);
  const fill = new THREE.DirectionalLight(0xd3e2df, 0.84);
  fill.position.set(7, 5, -5);
  world.add(fill);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(250, 250),
    new THREE.MeshStandardMaterial({ color: 0x525c4e, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.316;
  ground.name = 'ground';
  ground.receiveShadow = true;
  world.add(ground);
  const grid = new THREE.GridHelper(120, 120, 0xada486, 0x9b9e81);
  grid.position.y = -0.312;
  grid.name = 'ground-grid';
  grid.material.transparent = true;
  grid.material.opacity = 0.18;
  world.add(grid);
  // An unobtrusive reference ring marks the spawn in each built-in scene.
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.37, 0.385, 48),
    new THREE.MeshBasicMaterial({ color: 0xec9471, transparent: true, opacity: 0.72, side: THREE.DoubleSide }));
  ring.name = 'spawn-ring';
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  world.add(ring);

  camera = new THREE.PerspectiveCamera(37, 1, 0.08, 150);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.10;
  controls.minDistance = 1.8;
  controls.maxDistance = 32;
  controls.maxPolarAngle = Math.PI * 0.495;
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = $('viewport');
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(18.5))
      * Math.max(1, 1.44 / camera.aspect)));
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    if (environments && !ready) renderer.render(world, camera);
  };
  new ResizeObserver(resize).observe($('viewport'));
  resize();
}

function setPressed(buttons, field, value) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset[field] === value));
}

function activeRobot() {
  return loadedRobots.get(activeRobotId);
}

function makeRobot(id, rig, asset) {
  return {
    id, rig, asset, name: libraryNames[id] ?? rig.name, body: null, mode: 'rig', policy: null,
    policyEnvironment: null, policyError: '', rigSpeed: 1, policySpeed: policySpeedLimit(id),
  };
}

async function loadLibraryRobot(id) {
  if (id === 'h1') {
    const asset = await robotModule.loadRobotAsset();
    return makeRobot(id, new robotModule.H1Rig(asset), asset);
  }
  const asset = await loadRobotGlb(id);
  const rig = robotModule.ImportedHumanoidRig.fromGLB(asset.scene);
  if (!rig) throw new Error('The model is missing its joint definitions.');
  rig.space.traverse(node => {
    if (node.isMesh) node.castShadow = node.receiveShadow = true;
  });
  return makeRobot(id, rig);
}

async function loadRobotGlb(id) {
  if (id === 'imported') {
    const file = loadedRobots.get(id)?.asset;
    if (!file) throw new Error('This robot has been removed.');
    return parseGlb(await file.arrayBuffer());
  }
  const version = { r1: 'c5426d02faba', android: 'b4cb2d29016f' }[id];
  const response = await fetch(`assets/${id}/model.glb${version ? '?v=' + version : ''}`);
  if (!response.ok) throw new Error(`Model request returned HTTP ${response.status}.`);
  return parseGlb(await response.arrayBuffer());
}

function spawnAt(environment, [dx, dz]) {
  const [x, y, z] = environment.spawn;
  return [x + dx, y, z + dz];
}

function chooseSpawn(environment, capsule, except = null) {
  const others = [...loadedRobots.values()].filter(robot => robot !== except);
  const clear = offset => {
    const [x, , z] = spawnAt(environment, offset);
    return others.every(({ rig }) => {
      const [ox, , oz] = rig.position;
      return Math.hypot(ox - x, oz - z) > capsule.radius + rig.capsule.radius + 2 * capsule.contactOffset;
    });
  };
  // Keep the original spot on a mode change unless another robot now occupies it.
  if (except && clear(except.spawnOffset)) return except.spawnOffset;
  const free = spawnOffsets.filter(offset => others.every(robot => robot.spawnOffset !== offset));
  const available = free.filter(clear);
  return available.find(offset => {
    const [x, y, z] = spawnAt(environment, offset);
    return environment.boxes.every(({ center, size }) => center[1] + size[1] / 2 <= y + 0.02
      || center[1] - size[1] / 2 >= y + 1.85
      || Math.abs(center[0] - x) > size[0] / 2 + 0.4
      || Math.abs(center[2] - z) > size[2] / 2 + 0.4);
  }) ?? available[0] ?? free[0];
}

function setCamera(value) {
  if (!camera) return;
  if (value === 'follow' && !activeRobot()) value = 'overview';
  cameraMode = value;
  controls.enableRotate = value !== 'top';
  controls.enablePan = value !== 'follow';
  if (value === 'follow') {
    const [x, y, z] = activeRobot().rig.position;
    controls.target.set(x, y, z);
    camera.position.set(x + 3.1, y + 1.35, z + 3.45);
  } else if (value === 'top') {
    controls.target.set(0, 0, 0);
    camera.position.set(0, 16, 0.006);
  } else {
    controls.target.set(0, 0.24, -0.05);
    camera.position.set(8.3, 7.5, 9.7);
  }
  controls.update();
  setPressed(cameraButtons, 'camera', value);
  $('cameraLabel').textContent = { overview: 'PERSPECTIVE', top: 'FLOOR PLAN', follow: 'FOLLOW CAMERA' }[value];
}

function syncInputs() {
  for (const button of moveButtons) {
    const key = button.dataset.key;
    button.classList.toggle('is-held', !button.disabled && (held.has(key) || [...pointers.values()].includes(key)));
  }
}

function clearInput() {
  held.clear();
  pointers.clear();
  jumpQueued = false;
  releaseJoystick();
  syncInputs();
}

function releaseJoystick() {
  const { pointer } = joystick;
  if (pointer === null) return;
  joystick.pointer = null;
  joystick.forward = joystick.turn = 0;
  touchStick.classList.remove('is-held');
  touchStick.style.removeProperty('--stick-x');
  touchStick.style.removeProperty('--stick-y');
  if (touchStick.hasPointerCapture(pointer)) touchStick.releasePointerCapture(pointer);
}

function updateJoystick(event) {
  const { left, top, width, height } = touchStick.getBoundingClientRect();
  const x = event.clientX - left - width / 2;
  const y = event.clientY - top - height / 2;
  const distance = Math.hypot(x, y);
  const radius = width * 0.29;
  const deadZone = 0.14;
  const strength = THREE.MathUtils.clamp((distance / radius - deadZone) / (1 - deadZone), 0, 1);
  const direction = strength / (distance || 1);
  joystick.forward = -y * direction;
  joystick.turn = -x * direction;

  const travel = Math.min(1, radius / (distance || 1));
  touchStick.style.setProperty('--stick-x', `${x * travel}px`);
  touchStick.style.setProperty('--stick-y', `${y * travel}px`);
}

function readInput() {
  const active = key => Number(held.has(key) || [...pointers.values()].includes(key));
  const velocity = Number($('speed').value);
  const { id, mode } = activeRobot();
  const turnRate = mode === 'policy' ? walkingLimits[id]?.turn ?? 0.85 : 1.75;
  return {
    forward: THREE.MathUtils.clamp(active('KeyW') - active('KeyS') + joystick.forward, -1, 1) * velocity,
    turn: THREE.MathUtils.clamp(active('KeyA') - active('KeyD') + joystick.turn, -1, 1) * turnRate,
    jump: jumpQueued,
  };
}

function policyDescription(id) {
  if (id === 'android') return `${androidPolicyName} walking policy.`;
  const source = { h1: 'Unitree', h2: 'NVIDIA', r1: 'SpacemiT', oli: 'LimX Dynamics' }[id];
  return walkingDetails[id] ?? `${source}’s pretrained walking policy.`;
}

export function previewController(id) {
  policyLabel.textContent = walkingDetails[id] ? 'Walking policy' : 'RL policy';
  $('modeDetail').textContent = id ? `${policyDescription(id)} Jump unavailable.` : 'Choose a robot to start.';
  const limit = policySpeedLimit(id);
  $('speed').max = limit;
  $('speed').value = limit;
  $('speedValue').value = id ? `${limit.toFixed(1)} m/s` : '—';
}

function refreshMode() {
  const robot = activeRobot();
  const mode = robot?.mode;
  const busy = policyLoading || robotLoading;
  setPressed(modeButtons, 'mode', mode);
  for (const button of modeButtons) button.disabled = !robot || busy;
  for (const button of moveButtons) button.disabled = !robot || (button.dataset.key === 'Space' && mode === 'policy');
  $('speed').disabled = !robot;
  if (!robot) {
    policyLabel.textContent = 'RL policy';
    $('modeDetail').textContent = 'Add a robot to use locomotion controls.';
    $('engine').textContent = $('speedValue').value = '—';
    return;
  }
  const { id, name, policyError, rigSpeed, policySpeed } = robot;
  policyLabel.textContent = walkingDetails[id] ? 'Walking policy' : 'RL policy';
  policyButton.disabled = id === 'imported' || busy;
  const policyName = id === 'android' ? androidPolicyName : name;
  $('modeDetail').textContent = policyLoading ? `Loading the ${policyName} policy and MuJoCo…` : policyError || (mode === 'rig'
    ? 'Rigged walk and jump with PhysX collisions.'
    : `${policyDescription(id)} Jump unavailable.`);
  $('engine').textContent = mode === 'rig' ? 'PhysY / PhysX' : 'MuJoCo WASM';
  $('speed').max = mode === 'rig' ? MAX_ANIMATION_SPEED : policySpeedLimit(id);
  $('speed').value = mode === 'rig' ? rigSpeed : policySpeed;
  refreshSpeed();
}

function refreshRobotControls() {
  const busy = policyLoading || robotLoading;
  viewportSwitch.disabled = touchSwitch.disabled = busy || loadedRobots.size < 2;
  $('chooseRobot').disabled = busy;
  const full = loadedRobots.size === MAX_ROBOTS;
  touchEntry.disabled = !ready || !activeRobot();
  cameraButtons.find(button => button.dataset.camera === 'follow').disabled = !activeRobot();
  $('robotCount').textContent = `${loadedRobots.size} / ${MAX_ROBOTS} robots loaded`;
  $('robotPickerHint').textContent = full ? 'Remove a robot to free a slot.' : '';
  const imported = loadedRobots.get('imported');
  if (imported) {
    $('importedRobotName').textContent = imported.name;
    robotDialog.querySelector('[data-profile="imported"]').setAttribute('aria-label', `View ${imported.name} profile`);
  }
  for (const { id, button, remove, card, state } of robotOptions) {
    const loaded = loadedRobots.has(id);
    const active = id === activeRobotId;
    const name = libraryNames[id] ?? imported?.name ?? 'Imported humanoid';
    card.hidden = id === 'imported' && !loaded;
    card.classList.toggle('is-active', active);
    button.disabled = busy || active || (full && !loaded);
    const action = active ? 'In control' : loaded ? 'Take control' : 'Add';
    state.textContent = action;
    button.setAttribute('aria-label', active ? `${name}, in control` : loaded ? `Take control of ${name}` : `Add ${name}`);
    remove.hidden = !loaded;
    remove.disabled = busy;
    if (loaded) remove.setAttribute('aria-label', `Remove ${name}`);
  }
}

function refreshRobot() {
  const { id, name, rig } = activeRobot() ?? {};
  robotName.textContent = robotLabelName.textContent = $('touchRobot').textContent = name ?? 'No robot loaded';
  if (rig) {
    const detail = id === 'h1' ? '10 leg joints' : `${rig.jointCount} rotary joints`;
    robotDetail.textContent = `${id === 'imported' ? 'Imported humanoid' : 'Humanoid'} · ${detail}`;
  } else {
    robotDetail.textContent = 'Open Robots to add one.';
  }
  refreshRobotControls();
  refreshMode();
}

function selectRobot(value) {
  if (value !== undefined && !loadedRobots.has(value)) return;
  const previous = activeRobot();
  clearInput();
  activeRobotId = value;
  obstaclesDirty = true;
  const selected = activeRobot();
  if (previous?.mode === 'policy' && previous.policy.fallen) running = true;
  if (selected?.mode === 'policy' && selected.policy.fallen) running = false;
  refreshRobot();
  refreshTransport();
  refreshTelemetry(0);
  if (cameraMode === 'follow') setCamera('follow');
}

function cycleRobot() {
  if (!ready || policyLoading || robotLoading || loadedRobots.size < 2) return;
  const ids = [...loadedRobots.keys()];
  selectRobot(ids[(ids.indexOf(activeRobotId) + 1) % ids.length]);
}

function setTouchMode(enabled) {
  clearInput();
  document.documentElement.classList.toggle('touch-mode', enabled);
  touchEntry.hidden = enabled;
  touchEntry.setAttribute('aria-expanded', String(enabled));
  touchControls.hidden = touchExit.hidden = !enabled;
  for (const element of outsideViewport) element.inert = enabled;
  if (enabled) {
    if (cameraMode !== 'follow') setCamera('follow');
    touchExit.focus({ preventScroll: true });
  } else {
    touchEntry.focus({ preventScroll: true });
  }
}

function refreshSpeed() {
  const speed = Number($('speed').value);
  const robot = activeRobot();
  if (robot.mode === 'rig') robot.rigSpeed = speed;
  else robot.policySpeed = speed;
  $('speedValue').value = `${speed.toFixed(1)} m/s`;
}

function refreshTransport() {
  const robot = activeRobot();
  const fallen = robot?.mode === 'policy' && robot.policy.fallen;
  const text = !ready ? 'STARTING' : fallen ? 'FALLEN' : running ? 'RUNNING' : 'PAUSED';
  $('stateText').textContent = text;
  $('stateText').dataset.running = String(text === 'RUNNING');
  $('run').setAttribute('aria-label', fallen ? 'Restart after a fall' : running ? 'Pause simulation' : 'Resume simulation');
  $('run').querySelector('use').setAttribute('href', running && !fallen ? '#i-pause' : '#i-play');
  $('step').disabled = !ready || running || fallen;
}

function syncRobot({ mode, rig, policy, body }, dt) {
  if (mode === 'policy') rig.applyPolicy(policy.data.qpos, policy.joints);
  else rig.animate(body, dt);
}

function resetRobot(robot, environment, offset = chooseSpawn(environment, robot.rig.capsule, robot)) {
  robot.spawnOffset = offset;
  const spawn = spawnAt(environment, offset);
  obstaclesDirty = true;
  robot.rig.reset();
  if (robot.mode === 'policy') {
    try {
      loadPolicyScene(robot, environment);
      robot.policy.reset(spawn);
      robot.pelvisHeight = robot.policy.data.qpos[2] - spawn[1];
    } catch (error) {
      reportPolicyError(robot, error);
      robot.mode = 'rig';
    }
  }
  if (robot.body) robot.body.reset(spawn);
  else robot.body = physy.addCharacter(spawn, robot.rig.capsule);
  if (robot.mode === 'rig') robot.body.move(STEP, IDLE_INPUT);
  syncRobot(robot, 1);
}

function syncRobotObstacles(active) {
  // Only the active robot moves. Position the other controllers once when
  // control, the roster or a spawn changes, even in mixed locomotion modes.
  const others = [];
  for (const robot of loadedRobots.values()) {
    if (robot === active) continue;
    if (robot.mode === 'policy') {
      const position = robot.rig.position;
      if (position.every(Number.isFinite)) {
        position[1] -= robot.pelvisHeight;
        robot.body.reset(position);
      }
    }
    others.push({ position: robot.body.position, ...robot.rig.capsule });
  }
  if (active.mode === 'policy') active.policy.setRobotObstacles(others);
  obstaclesDirty = false;
}

function resetSimulation() {
  if (!ready) return;
  clearInput();
  const environment = environments[sceneId];
  for (const robot of loadedRobots.values()) resetRobot(robot, environment, robot.spawnOffset);
  accumulator = 0;
  simTime = 0;
  refreshMode();
  refreshTransport();
  refreshTelemetry(0);
}

function showEnvironment(environment) {
  world.add(environment.visual);
  world.getObjectByName('ground').position.y = (environment.groundY ?? 0) - 0.036;
  world.getObjectByName('ground-grid').position.y = (environment.groundY ?? 0) - 0.033;
}

function selectScene(value) {
  if (!environments[value]) return;
  const environment = environments[value];
  physy.load(environment);
  for (const robot of loadedRobots.values()) {
    robot.body = null;
    if (robot.policyEnvironment && robot.policyEnvironment !== environment) {
      releasePolicyScene(robot.policy, robot.policyEnvironment);
      robot.policyEnvironment = null;
    }
  }
  if (sceneId !== value) world.remove(environments[sceneId].visual);
  sceneId = value;
  showEnvironment(environment);
  if (value === 'imported') environment.visual.visible = !importedAsset || loadedRobots.has('imported');
  const [x, y, z] = environment.spawn;
  const ring = world.getObjectByName('spawn-ring');
  ring.position.set(x, y + 0.013, z);
  ring.visible = true;
  $('sceneTitle').textContent = environment.name;
  $('sceneDescription').textContent = descriptions[value];
  setPressed(sceneButtons, 'scene', value);
  resetSimulation();
  setCamera(value === 'flat' ? 'follow' : 'overview');
}

async function createLibraryPolicy({ id, asset }) {
  if (id === 'h1') {
    const [{ PolicySimulation }, weights] = await Promise.all([import('./policy.js?v=74bb2d43e9aa'), robotModule.loadWeights()]);
    return PolicySimulation.create(asset, weights);
  }
  if (id === 'luna') {
    const { LunaWalkingSimulation } = await import('./luna-policy.js?v=c007f5fb0dbb');
    return LunaWalkingSimulation.create();
  }
  if (id === 'android') {
    const { createAndroidPolicy } = await import('./android-policy.js?v=c1f6a566e540');
    return createAndroidPolicy();
  }
  if (id === 'oli' || id === 'ergocub') {
    const { createJointWalking } = await import('./joint-walking.js?v=b1e181d57306');
    return createJointWalking(id);
  }
  const { VelocityPolicySimulation, loadR1Checkpoint } = await import('./velocity-policy.js?v=71a0bc357238');
  if (id === 'r1' && !r1Checkpoint) {
    try {
      r1Checkpoint = await loadR1Checkpoint();
      r1PolicyActions.hidden = true;
      $('r1ModeHint').textContent = 'Animation · RL policy';
    } catch (error) {
      console.warn(error);
      r1PolicyActions.hidden = false;
      $('r1ModeHint').textContent = 'Animation · Downloadable RL policy';
      throw new Error('Open Robots to load the R1 walking checkpoint.');
    }
  }
  return VelocityPolicySimulation.create(id, r1Checkpoint);
}

function reportPolicyError(robot, error) {
  console.warn(error);
  robot.policyError = `Using Animation. ${error.message}`;
}

function releasePolicyScene(policy, environment) {
  // Luna and ergoCub keep a second physics state for their reference poses.
  if (policy.referenceModel === policy.model && policy.reference) {
    policy.reference.delete();
    policy.reference = policy.referenceModel = null;
  }
  policy.discard(environment);
}

function loadPolicyScene(robot, environment) {
  if (robot.policyEnvironment === environment) return;
  try {
    robot.policy.load(environment, { obstacleCount: MAX_ROBOTS - 1, capsule: robot.rig.capsule });
    robot.policyEnvironment = environment;
  } catch (error) {
    releasePolicyScene(robot.policy, environment);
    throw error;
  }
}

async function activatePolicy(robot) {
  try {
    robot.policy ??= await createLibraryPolicy(robot);
    loadPolicyScene(robot, environments[sceneId]);
    robot.mode = 'policy';
  } catch (error) {
    reportPolicyError(robot, error);
  }
}

async function selectMode(value) {
  const robot = activeRobot();
  if (!robot || robot.id === 'imported' || value === robot.mode || policyLoading || robotLoading) return;
  robot.policyError = '';
  clearInput();
  if (value === 'policy') {
    policyLoading = true;
    refreshRobotControls();
    refreshMode();
    try {
      await activatePolicy(robot);
    } finally {
      policyLoading = false;
      refreshRobotControls();
      refreshMode();
    }
    if (robot.mode !== value) return;
  } else {
    robot.mode = 'rig';
  }
  running = true;
  resetRobot(robot, environments[sceneId]);
  refreshMode();
  refreshTransport();
  refreshTelemetry(0);
}

function tick() {
  const robot = activeRobot();
  if (robot) {
    if (obstaclesDirty) syncRobotObstacles(robot);
    const input = readInput();
    jumpQueued = false;
    if (robot.mode === 'policy') {
      input.forward = robot.policy.limitApproach(input.forward);
      robot.policy.step(input);
    } else {
      robot.body.move(STEP, input);
      physy.step(STEP);
    }
    syncRobot(robot, STEP);
  }
  if (importedMixer) importedMixer.update(STEP);
  simTime += STEP;
  if (robot?.mode === 'policy' && robot.policy.fallen) {
    running = false;
    accumulator = 0;
    refreshTransport();
  }
}

function refreshTelemetry(fps) {
  if (fps) $('fps').textContent = `${fps} fps`;
  const robot = activeRobot();
  if (robot) {
    const [x, y, z] = robot.rig.position;
    $('height').textContent = `${y.toFixed(2)} m`;
    $('position').textContent = `${x.toFixed(2)} / ${z.toFixed(2)} m`;
  } else {
    $('height').textContent = $('position').textContent = '—';
  }
  const t = Math.round(simTime * 100);
  const pad = number => String(number).padStart(2, '0');
  $('time').textContent = `${pad(Math.floor(t / 6000))}:${pad(Math.floor(t / 100) % 60)}.${pad(t % 100)}`;
}

function updateCamera(dt) {
  const robot = activeRobot();
  if (!robot) {
    robotLabel.hidden = true;
    controls.update();
    return;
  }
  const [x, y, z] = robot.rig.position;
  if (cameraMode === 'follow') {
    followTarget.set(x, y, z).sub(controls.target).multiplyScalar(1 - Math.exp(-8 * dt));
    controls.target.add(followTarget);
    camera.position.add(followTarget);
  }
  controls.update();
  project.set(x, y + 0.64, z).project(camera);
  const visible = showRobotLabel && Math.abs(project.x) < 0.90 && Math.abs(project.y) < 0.87
    && project.z > -1 && project.z < 1;
  robotLabel.hidden = !visible;
  if (visible) {
    robotLabel.style.left = `${(project.x + 1) * 50}%`;
    robotLabel.style.top = `${(1 - project.y) * 50}%`;
  }
}

function frame(time) {
  const elapsed = previousFrame ? Math.min((time - previousFrame) / 1000, 0.1) : 0;
  previousFrame = time;
  if (running && !robotProfileDialog.open) {
    accumulator += elapsed;
    while (accumulator >= STEP && running) {
      accumulator -= STEP;
      tick();
    }
  }
  updateCamera(elapsed);
  renderer.render(world, camera);
  frames += 1;
  const window = time - reportAt;
  if (window > 300) {
    refreshTelemetry(Math.round(frames * 1000 / window));
    frames = 0;
    reportAt = time;
  }
  requestAnimationFrame(frame);
}

function primaryAction() {
  if (!ready) return;
  const robot = activeRobot();
  if (robot?.mode === 'policy' && robot.policy.fallen) {
    running = true;
    resetRobot(robot, environments[sceneId]);
    refreshTransport();
    refreshTelemetry(0);
  } else {
    running = !running;
    accumulator = 0;
    refreshTransport();
  }
}

function issueKey(key) {
  if (key === 'Space' && activeRobot()?.body?.grounded) jumpQueued = true;
}

document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !touchControls.hidden) {
    event.preventDefault();
    setTouchMode(false);
    return;
  }
  if (!ready || document.querySelector('dialog[open]') || event.altKey || event.ctrlKey || event.metaKey
      || event.target.matches('input, select, textarea, a, [contenteditable]')) return;
  if (event.code === 'KeyR' && !event.repeat) {
    resetSimulation();
    return;
  }
  if (event.code === 'KeyC' && loadedRobots.size > 1) {
    event.preventDefault();
    if (!event.repeat) cycleRobot();
    return;
  }
  const key = aliases[event.code] ?? event.code;
  if (!activeRobot() || !movementKeys.has(key) || (key === 'Space' && event.target.matches('button:focus-visible'))) return;
  event.preventDefault();
  if (!event.repeat) issueKey(key);
  held.add(key);
  syncInputs();
});
document.addEventListener('keyup', event => {
  held.delete(aliases[event.code] ?? event.code);
  syncInputs();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });
touchEntry.addEventListener('click', () => setTouchMode(true));
touchExit.addEventListener('click', () => setTouchMode(false));
touchSwitch.addEventListener('click', cycleRobot);
viewportSwitch.addEventListener('click', cycleRobot);
// Safari also exposes pinch zoom through its gesture events.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, event => {
    if (!touchControls.hidden) event.preventDefault();
  }, { passive: false });
}
// Safari can still interpret taps on the stick or a disabled control as page zoom.
touchControls.addEventListener('touchstart', event => {
  if (touchStick.contains(event.target) || event.target === touchActions) event.preventDefault();
}, { passive: false });
touchStick.addEventListener('contextmenu', event => event.preventDefault());
touchStick.addEventListener('pointerdown', event => {
  if (event.button !== 0 || joystick.pointer !== null) return;
  joystick.pointer = event.pointerId;
  touchStick.setPointerCapture(event.pointerId);
  touchStick.classList.add('is-held');
  updateJoystick(event);
});
touchStick.addEventListener('pointermove', event => {
  if (event.pointerId === joystick.pointer) updateJoystick(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  touchStick.addEventListener(type, event => {
    if (event.pointerId === joystick.pointer) releaseJoystick();
  });
}
for (const button of moveButtons) {
  const key = button.dataset.key;
  button.addEventListener('pointerdown', event => {
    if (!ready || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, key);
    issueKey(key);
    syncInputs();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => {
      pointers.delete(event.pointerId);
      syncInputs();
    });
  }
  button.addEventListener('keydown', event => {
    if (!ready || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) issueKey(key);
    held.add(key);
    syncInputs();
  });
  button.addEventListener('keyup', event => {
    if (!['Enter', ' '].includes(event.key)) return;
    held.delete(key);
    syncInputs();
  });
  button.addEventListener('blur', () => {
    held.delete(key);
    syncInputs();
  });
}

for (const button of sceneButtons) {
  button.addEventListener('click', () => {
    if (ready && button.dataset.scene !== sceneId) selectScene(button.dataset.scene);
  });
}
for (const button of cameraButtons) {
  button.addEventListener('click', () => {
    if (ready) setCamera(button.dataset.camera);
  });
}
robotLabelToggle.addEventListener('click', () => {
  showRobotLabel = !showRobotLabel;
  robotLabelToggle.setAttribute('aria-pressed', String(showRobotLabel));
});
for (const button of modeButtons) {
  button.addEventListener('click', () => {
    if (ready) selectMode(button.dataset.mode);
  });
}
$('run').addEventListener('click', primaryAction);
$('reset').addEventListener('click', resetSimulation);
$('step').addEventListener('click', () => { if (ready && !running) { tick(); refreshTelemetry(0); } });
$('speed').addEventListener('input', refreshSpeed);
$('fullscreen').addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await $('viewFrame').requestFullscreen?.();
});
if (!$('viewFrame').requestFullscreen) $('fullscreen').hidden = true;

function showDialog(id) {
  clearInput();
  $(id).showModal();
}
$('help').addEventListener('click', clearInput);
$('license').addEventListener('click', clearInput);
$('openImport').addEventListener('click', () => { if (ready) showDialog('importDialog'); });
$('chooseRobot').addEventListener('click', () => { if (ready) showDialog('robotDialog'); });

async function openRobotProfile(id) {
  clearInput();
  try {
    profilesLoading ??= import('./robot-profile.js?v=859157a476f6').then(({ createRobotProfiles }) => createRobotProfiles({
      dialog: robotProfileDialog, loadGlb: loadRobotGlb, disposeModel: disposeVisual,
    }));
    const profiles = await profilesLoading;
    if (robotProfileDialog.open) return;
    const entries = Object.entries(libraryNames);
    const imported = loadedRobots.get('imported');
    if (imported) entries.push(['imported', imported.name]);
    profiles.open(entries, id);
  } catch (error) {
    if (!robotProfileDialog.open) showDialog('robotProfile');
    $('profileStatus').textContent = `Could not open robot profiles. ${error.message}`;
  }
}

$('openRobotProfiles').addEventListener('click', () => {
  const selected = Object.keys(libraryNames).find(id => libraryNames[id] === robotName.textContent);
  openRobotProfile(selected);
});
for (const button of document.querySelectorAll('[data-profile]')) {
  const { profile } = button.dataset;
  if (profile !== 'imported') button.setAttribute('aria-label', `View ${libraryNames[profile]} profile`);
  button.addEventListener('click', () => openRobotProfile(profile));
}

function addRobot(robot, offset) {
  const environment = environments[sceneId];
  resetRobot(robot, environment, offset ?? chooseSpawn(environment, robot.rig.capsule));
  loadedRobots.set(robot.id, robot);
  world.add(robot.rig.space);
  if (!activeRobot() || robot.id === 'imported') selectRobot(robot.id);
  else refreshRobotControls();
}

async function addLibraryRobot(id) {
  const robot = await loadLibraryRobot(id);
  await activatePolicy(robot);
  addRobot(robot);
  return robot;
}

function detachRobot(robot) {
  obstaclesDirty = true;
  if (robot.id === activeRobotId && robot.mode === 'policy' && robot.policy.fallen) running = true;
  if (robot.body) physy.removeCharacter(robot.body);
  if (robot.policyEnvironment) releasePolicyScene(robot.policy, robot.policyEnvironment);
  robot.policy?.vfs.delete();
  robot.rig.mixer?.stopAllAction();
  disposeVisual(robot.rig.space, robot.id !== 'h1');
  loadedRobots.delete(robot.id);
}

function selectRemainingRobot() {
  if (!activeRobot()) selectRobot(loadedRobots.keys().next().value);
  else refreshRobot();
}

for (const { id, button, remove } of robotOptions) {
  button.addEventListener('click', async () => {
    if (robotLoading || policyLoading) return;
    if (loadedRobots.has(id)) {
      selectRobot(id);
      robotDialog.close();
      return;
    }
    if (loadedRobots.size >= MAX_ROBOTS) return;
    const hadFocus = document.activeElement === button;
    robotLoading = true;
    refreshRobotControls();
    refreshMode();
    $('robotMessage').textContent = `Loading ${libraryNames[id]} and its walking policy…`;
    try {
      const robot = await addLibraryRobot(id);
      $('robotMessage').textContent = robot.policyError
        ? `${robot.name} added. ${robot.policyError}`
        : `${robot.name} added.`;
    } catch (error) {
      $('robotMessage').textContent = `Could not load ${libraryNames[id]}. ${error.message}`;
    } finally {
      robotLoading = false;
      refreshRobotControls();
      refreshMode();
    }
    const focus = document.activeElement;
    if (hadFocus && robotDialog.open && (focus === robotDialog || !robotDialog.contains(focus))) {
      (button.disabled ? remove : button).focus({ preventScroll: true });
    }
  });
  remove.addEventListener('click', () => {
    if (robotLoading || policyLoading) return;
    const robot = loadedRobots.get(id);
    if (!robot) return;
    if (id === 'imported') clearVisualAsset();
    else {
      detachRobot(robot);
      selectRemainingRobot();
    }
    (id === 'imported' ? robotDialog.querySelector('.close') : button).focus({ preventScroll: true });
    $('robotMessage').textContent = `${robot.name} removed.`;
  });
}
robotDialog.addEventListener('close', () => { $('robotMessage').textContent = ''; });

$('openR1Policy').addEventListener('click', () => r1PolicyFile.click());
r1PolicyFile.addEventListener('change', async () => {
  const file = r1PolicyFile.files[0];
  if (!file) return;
  const button = $('openR1Policy');
  button.disabled = true;
  try {
    const { readR1Checkpoint } = await import('./velocity-policy.js?v=71a0bc357238');
    r1Checkpoint = await readR1Checkpoint(await file.arrayBuffer());
    $('r1ModeHint').textContent = 'Animation · RL policy loaded';
    $('robotMessage').textContent = 'R1 checkpoint loaded for this session.';
    r1PolicyActions.hidden = true;
    const robot = loadedRobots.get('r1');
    if (robot?.policyError && robot.id === activeRobotId) await selectMode('policy');
  } catch (error) {
    $('robotMessage').textContent = error.message;
  } finally {
    button.disabled = false;
    r1PolicyFile.value = '';
  }
});

function disposeVisual(root, disposeMaterials = true) {
  root.removeFromParent();
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    geometries.add(node.geometry);
    if (disposeMaterials) for (const material of [node.material].flat()) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
}

function clearVisualAsset() {
  if (!importedAsset) return;
  importedMixer?.stopAllAction();
  importedMixer = null;
  const robot = loadedRobots.get('imported');
  if (robot) detachRobot(robot);
  else disposeVisual(importedAsset);
  importedAsset = null;
  if (environments.imported) environments.imported.visual.visible = true;
  $('removeAsset').hidden = !environments.imported;
  selectRemainingRobot();
}

async function parseGlb(buffer) {
  const header = new DataView(buffer);
  if (buffer.byteLength < 20 || header.getUint32(0, false) !== 0x676c5446
      || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== buffer.byteLength
      || header.getUint32(16, false) !== 0x4a534f4e || header.getUint32(12, true) > buffer.byteLength - 20) {
    throw new Error('Select a valid glTF 2.0 binary file.');
  }
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, header.getUint32(12, true))));
  if ([...(json.buffers ?? []), ...(json.images ?? [])].some(item => item.uri && !item.uri.startsWith('data:'))) {
    throw new Error('Export the GLB with all textures and buffers embedded.');
  }
  const { MeshoptDecoder } = await import('../vendor/meshoptimizer/meshopt_decoder.module.js');
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
}

const fileInput = $('assetFile');
fileInput.addEventListener('change', () => {
  $('importAsset').disabled = !fileInput.files.length;
  $('importMessage').textContent = '';
});
$('importAsset').addEventListener('click', async () => {
  const file = fileInput.files[0];
  if (!ready || !file || robotLoading || policyLoading) return;
  robotLoading = true;
  refreshRobotControls();
  refreshMode();
  const action = $('importAsset');
  action.disabled = fileInput.disabled = true;
  $('removeAsset').disabled = true;
  try {
    if (file.size > 80 * 1024 * 1024) throw new Error('The import limit is 80 MB.');
    if (/\.glb$/i.test(file.name)) {
      const asset = await parseGlb(await file.arrayBuffer());
      const humanoid = robotModule.ImportedHumanoidRig.fromGLB(asset.scene);
      const previous = loadedRobots.get('imported');
      if (humanoid && !previous && loadedRobots.size >= MAX_ROBOTS) {
        disposeVisual(humanoid.space);
        throw new Error('All three robot slots are full. Remove a robot in Robots before importing another.');
      }
      const offset = humanoid ? chooseSpawn(environments[sceneId], humanoid.capsule, previous) : null;
      clearVisualAsset();
      importedAsset = humanoid?.space ?? asset.scene;
      importedAsset.traverse(node => {
        if (node.isMesh) node.castShadow = node.receiveShadow = true;
      });
      if (humanoid) {
        addRobot(makeRobot('imported', humanoid, file), offset);
        $('importMessage').textContent = `Loaded ${humanoid.name} and selected it for control.`;
      } else {
        world.add(importedAsset);
        if (environments.imported) environments.imported.visual.visible = false;
        if (asset.animations.length) {
          importedMixer = new THREE.AnimationMixer(importedAsset);
          importedMixer.clipAction(asset.animations[0]).play();
        }
        $('importMessage').textContent = asset.animations.length ? `Loaded ${file.name} and its first animation.` : `Loaded ${file.name}.`;
      }
    } else if (/\.json$/i.test(file.name)) {
      const next = buildImported(JSON.parse(await file.text()));
      const previous = environments.imported;
      previous?.visual.removeFromParent();
      environments.imported = next;
      document.querySelector('[data-scene="imported"]').hidden = false;
      selectScene('imported');
      $('importMessage').textContent = `Loaded ${next.name}.`;
    } else {
      throw new Error('Choose a .glb or scene .json file.');
    }
    $('removeAsset').hidden = false;
    fileInput.value = '';
  } catch (error) {
    $('importMessage').textContent = error.message;
  } finally {
    robotLoading = false;
    refreshRobotControls();
    refreshMode();
    fileInput.disabled = $('removeAsset').disabled = false;
    action.disabled = !fileInput.files.length;
  }
});
$('removeAsset').addEventListener('click', () => {
  if (robotLoading || policyLoading) return;
  clearVisualAsset();
  if (environments.imported) {
    if (sceneId === 'imported') selectScene('home');
    delete environments.imported;
    document.querySelector('[data-scene="imported"]').hidden = true;
  }
  $('removeAsset').hidden = true;
  $('importMessage').textContent = 'Imported assets cleared.';
});

export function preparePreview() {
  setupRendering();
  environments = { home: buildHome() };
  showEnvironment(environments.home);
  setCamera('overview');
  renderer.render(world, camera);
}

export async function start(selection = 'android') {
  const ids = Array.isArray(selection) ? selection : [selection];
  if (!ids.length || ids.length > MAX_ROBOTS || new Set(ids).size !== ids.length ||
      ids.some(id => !Object.hasOwn(libraryNames, id))) {
    throw new Error(`Choose 1 to ${MAX_ROBOTS} robots from the library.`);
  }
  environments.flat = buildFlat();
  $('loadDetail').textContent = 'Loading local physics…';
  const [robots, { PhysY }] = await Promise.all([
    import('./robot.js?v=3def0820989d'),
    import('./physy.js?v=16a6ef774d58'),
  ]);
  robotModule = robots;
  physy = await PhysY.create();
  selectScene('home');
  const errors = [];
  for (const [index, id] of ids.entries()) {
    $('loadDetail').textContent = `Loading ${libraryNames[id]} and its walking policy (${index + 1} of ${ids.length})…`;
    try {
      await addLibraryRobot(id);
    } catch (error) {
      errors.push(`Could not load ${libraryNames[id]}. ${error.message}`);
    }
  }
  if (!activeRobot()) throw new Error(errors.join(' '));
  ready = true;
  refreshRobot();
  refreshTransport();
  reportAt = performance.now();
  requestAnimationFrame(frame);
  if (errors.length) {
    $('robotMessage').textContent = errors.join(' ');
    showDialog('robotDialog');
  }
}
