import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js';
import { buildFlat, buildHome, buildImported } from './environment.js';

const $ = id => document.getElementById(id);
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const sceneButtons = [...document.querySelectorAll('[data-scene]')];
const cameraButtons = [...document.querySelectorAll('[data-camera]')];
const moveButtons = [...document.querySelectorAll('[data-key]')];
const jumpButtons = moveButtons.filter(button => button.dataset.key === 'Space');
const policyButton = modeButtons.find(button => button.dataset.mode === 'policy');
const policyLabel = $('policyLabel');
const touchEntry = $('enterTouch');
const touchExit = $('exitTouch');
const touchControls = $('touchControls');
const touchStick = $('touchStick');
const touchSwitch = $('touchSwitch');
const touchActions = touchControls.querySelector('.touch-actions');
const outsideViewport = document.querySelectorAll('.topbar, .workspace-heading, .inspector, footer');
const robotName = document.querySelector('.robot-card h2');
const robotDetail = document.querySelector('.robot-card p');
const robotOptions = [...document.querySelectorAll('[data-robot]')];
const robotDialog = $('robotDialog');
const importedOption = robotOptions.find(button => button.dataset.robot === 'imported');
const r1PolicyActions = $('r1PolicyActions');
const r1PolicyFile = $('r1PolicyFile');
const robotLabel = $('robotLabel');
const robotLabelToggle = $('toggleRobotLabel');
const robotLabelName = document.createTextNode('Unitree H1');
robotLabel.replaceChildren(robotLabel.firstElementChild, robotLabelName);
const STEP = 0.02;
const IDLE_INPUT = { forward: 0, turn: 0, jump: false };
const MAX_ANIMATION_SPEED = 1.4;
const MAX_POLICY_SPEED = 0.9;
const libraryNames = { h1: 'Unitree H1', h2: 'Unitree H2', r1: 'Unitree R1', luna: 'LimX Luna', oli: 'LimX Oli', ergocub: 'IIT ergoCub' };
const walkingDetails = { luna: 'Model-based walking with balance assistance.', ergocub: 'IIT’s learned gait with simulated balance assistance.' };
const walkingLimits = { oli: { speed: 0.5, turn: 0.5 }, ergocub: { speed: 0.4, turn: 0.45 } };
const walkingSpeeds = new Map();
const descriptions = {
  home: 'A furnished single-storey home for testing humanoid locomotion.',
  flat: 'An unobstructed surface for checking gait and balance.',
  imported: 'An imported scene with box colliders.',
};

const held = new Set();
const pointers = new Map();
const libraryRigs = new Map();
const libraryPolicies = new Map();
const aliases = { ArrowUp: 'KeyW', ArrowLeft: 'KeyA', ArrowDown: 'KeyS', ArrowRight: 'KeyD' };
const movementKeys = new Set(moveButtons.map(button => button.dataset.key));
const joystick = { pointer: null, forward: 0, turn: 0 };

let renderer, camera, controls, world, rig, physy, policy, robotAsset, robotModule;
let environments, robotBody, importedAsset, importedBody, importedRig, importedMixer, r1Checkpoint;
let activeRobotId = 'h1';
let libraryRobotId = 'h1';
let sceneId = 'home';
let cameraMode = 'overview';
let showRobotLabel = false;
let modeId = 'rig';
let preferredMode = 'policy';
let preferredR1Mode = 'policy';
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
let policyError = '';
let rigSpeed = 1;
let policySpeed = MAX_POLICY_SPEED;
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

function activeRig() {
  return activeRobotId === 'imported' ? importedRig : rig;
}

async function loadLibraryRig(id) {
  const cached = libraryRigs.get(id);
  if (cached) return cached;

  let nextRig;
  if (id === 'h1') {
    robotAsset = await robotModule.loadRobotAsset();
    nextRig = new robotModule.H1Rig(robotAsset);
  } else {
    const model = id === 'r1' ? 'model.glb?v=c5426d02faba' : 'model.glb';
    const response = await fetch(`assets/${id}/${model}`);
    if (!response.ok) throw new Error(`Could not load ${libraryNames[id]} (${response.status}).`);
    const asset = await parseGlb(await response.arrayBuffer());
    nextRig = robotModule.ImportedHumanoidRig.fromGLB(asset.scene);
    if (!nextRig) throw new Error('The model is missing its joint definitions.');
    nextRig.space.traverse(node => {
      if (node.isMesh) node.castShadow = node.receiveShadow = true;
    });
  }
  libraryRigs.set(id, nextRig);
  return nextRig;
}

function importedSpawn({ spawn: [x, y, z] }) {
  return [x, y, z - 1.25];
}

function setCamera(value) {
  if (!camera) return;
  cameraMode = value;
  controls.enableRotate = value !== 'top';
  controls.enablePan = value !== 'follow';
  if (value === 'follow') {
    const [x, y, z] = activeRig().position;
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
  const turnRate = modeId === 'policy' ? walkingLimits[libraryRobotId]?.turn ?? 0.85 : 1.75;
  return {
    forward: THREE.MathUtils.clamp(active('KeyW') - active('KeyS') + joystick.forward, -1, 1) * velocity,
    turn: THREE.MathUtils.clamp(active('KeyA') - active('KeyD') + joystick.turn, -1, 1) * turnRate,
    jump: jumpQueued,
  };
}

function refreshMode() {
  const imported = activeRobotId === 'imported';
  const walkingDetail = walkingDetails[activeRobotId];
  policyLabel.textContent = walkingDetail ? 'Walking policy' : 'RL policy';
  setPressed(modeButtons, 'mode', modeId);
  policyButton.disabled = imported || policyLoading;
  if (imported) {
    $('modeDetail').textContent = 'Rigged walk and jump with PhysX collisions.';
  } else if (!policyLoading) {
    const source = { h1: 'Unitree', h2: 'NVIDIA', r1: 'SpacemiT', oli: 'LimX Dynamics' }[libraryRobotId];
    const policyDetail = `${walkingDetail ?? `${source}’s pretrained walking policy.`} Jump unavailable.`;
    $('modeDetail').textContent = policyError || (modeId === 'rig'
      ? 'Rigged walk and jump with PhysX collisions.'
      : policyDetail);
  }
  $('engine').textContent = modeId === 'rig' ? 'PhysY / PhysX' : 'MuJoCo WASM';
  for (const button of jumpButtons) button.disabled = modeId === 'policy';
  const limit = walkingLimits[libraryRobotId]?.speed;
  $('speed').max = modeId === 'rig' ? MAX_ANIMATION_SPEED : limit ?? MAX_POLICY_SPEED;
  $('speed').value = modeId === 'rig' ? rigSpeed : walkingSpeeds.get(libraryRobotId) ?? limit ?? policySpeed;
  refreshSpeed();
}

function refreshRobot() {
  const imported = activeRobotId === 'imported';
  importedOption.hidden = !importedRig;
  if (importedRig) $('importedRobotName').textContent = importedRig.name;
  touchSwitch.disabled = !importedRig;
  setPressed(robotOptions, 'robot', activeRobotId);
  const name = imported ? importedRig.name : libraryNames[libraryRobotId];
  robotName.textContent = robotLabelName.textContent = $('touchRobot').textContent = name;
  const detail = libraryRobotId === 'h1' && !imported ? '10 leg joints' : `${activeRig().jointCount} rotary joints`;
  robotDetail.textContent = `${imported ? 'Imported humanoid' : 'Humanoid'} · ${detail}`;
  refreshMode();
}

function selectRobot(value) {
  if (value !== libraryRobotId && (value !== 'imported' || !importedRig)) return;
  clearInput();
  activeRobotId = value;
  if (value === 'imported' && modeId === 'policy') {
    if (policy.fallen) running = true;
    modeId = 'rig';
  }
  syncRobots();
  refreshRobot();
  refreshTransport();
  refreshTelemetry(0);
  if (cameraMode === 'follow') setCamera('follow');
}

function cycleRobot() {
  if (ready && importedRig && !policyLoading) selectRobot(activeRobotId === 'imported' ? libraryRobotId : 'imported');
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
  if (modeId === 'rig') rigSpeed = speed;
  else if (walkingLimits[libraryRobotId]) walkingSpeeds.set(libraryRobotId, speed);
  else policySpeed = speed;
  $('speedValue').value = `${speed.toFixed(1)} m/s`;
}

function refreshTransport() {
  const fallen = modeId === 'policy' && policy?.fallen;
  const text = !ready ? 'STARTING' : fallen ? 'FALLEN' : running ? 'RUNNING' : 'PAUSED';
  $('stateText').textContent = text;
  $('stateText').dataset.running = String(text === 'RUNNING');
  $('run').setAttribute('aria-label', fallen ? 'Restart after a fall' : running ? 'Pause simulation' : 'Resume simulation');
  $('run').querySelector('use').setAttribute('href', running && !fallen ? '#i-pause' : '#i-play');
  $('step').disabled = !ready || running || fallen;
}

function syncRobots(dt = 0) {
  if (modeId === 'policy') rig.applyPolicy(policy.data.qpos, policy.joints);
  else rig.animate(robotBody, dt);
  importedRig?.animate(importedBody, dt);
}

function resetSimulation() {
  if (!ready) return;
  clearInput();
  const environment = environments[sceneId];
  if (modeId === 'policy') policy.reset(environment.spawn);
  robotBody.reset(environment.spawn);
  importedBody?.reset(importedSpawn(environment));
  rig.reset();
  importedRig?.reset();
  accumulator = 0;
  simTime = 0;
  // Give the characters one physics step to detect the surface below.
  if (modeId === 'rig') robotBody.move(STEP, IDLE_INPUT);
  importedBody?.move(STEP, IDLE_INPUT);
  if (modeId === 'rig' || importedBody) physy.step(STEP);
  syncRobots(1);
  refreshTransport();
  refreshTelemetry(0);
}

function showEnvironment(environment) {
  world.add(environment.visual);
  world.getObjectByName('ground').position.y = (environment.groundY ?? 0) - 0.036;
  world.getObjectByName('ground-grid').position.y = (environment.groundY ?? 0) - 0.033;
}

function selectScene(value, { resetView = true } = {}) {
  if (!environments[value]) return;
  const environment = environments[value];
  // Prepare the next physics scene before changing the visible environment.
  if (modeId === 'policy') policy.load(environment);
  physy.load(environment);
  robotBody = physy.addCharacter(environment.spawn, rig.capsule);
  importedBody = importedRig ? physy.addCharacter(importedSpawn(environment), importedRig.capsule) : null;
  if (sceneId !== value) world.remove(environments[sceneId].visual);
  sceneId = value;
  showEnvironment(environment);
  if (value === 'imported') environment.visual.visible = !importedAsset || Boolean(importedRig);
  const [x, y, z] = environment.spawn;
  const ring = world.getObjectByName('spawn-ring');
  ring.position.set(x, y + 0.013, z);
  ring.visible = true;
  $('sceneTitle').textContent = environment.name;
  $('sceneDescription').textContent = descriptions[value];
  setPressed(sceneButtons, 'scene', value);
  resetSimulation();
  if (resetView) setCamera(value === 'flat' ? 'follow' : 'overview');
}

async function selectMode(value) {
  const id = libraryRobotId;
  if (activeRobotId !== id || value === modeId || policyLoading) return;
  policyError = '';
  if (value === 'policy') {
    policyLoading = true;
    policyButton.disabled = true;
    $('chooseRobot').disabled = true;
    $('modeDetail').textContent = `Loading the ${libraryNames[id]} policy and MuJoCo…`;
    try {
      if (!policy) {
        if (id === 'h1') {
          const [{ PolicySimulation }, weights] = await Promise.all([import('./policy.js?v=c11efccc7168'), robotModule.loadWeights()]);
          policy = await PolicySimulation.create(robotAsset, weights);
        } else if (id === 'luna') {
          const { LunaWalkingSimulation } = await import('./luna-policy.js?v=6b234c4d5e90');
          policy = await LunaWalkingSimulation.create();
        } else if (id === 'oli' || id === 'ergocub') {
          const { createJointWalking } = await import('./joint-walking.js?v=3e266a475a84');
          policy = await createJointWalking(id);
        } else {
          const { VelocityPolicySimulation, loadR1Checkpoint } = await import('./velocity-policy.js?v=ce8a4c6230bd');
          if (id === 'r1' && !r1Checkpoint) {
            try {
              r1Checkpoint = await loadR1Checkpoint();
              r1PolicyActions.hidden = true;
              $('r1ModeHint').textContent = 'Animation · RL policy';
            } catch (error) {
              console.warn(error);
              r1PolicyActions.hidden = false;
              $('r1ModeHint').textContent = 'Animation · Downloadable RL policy';
              policyError = 'The R1 is in Animation mode. Open Robots to load its walking checkpoint.';
              return;
            }
          }
          policy = await VelocityPolicySimulation.create(id, r1Checkpoint);
        }
        libraryPolicies.set(id, policy);
      }
      if (activeRobotId !== id) return;
      policy.load(environments[sceneId]);
    } catch (error) {
      console.error(error);
      policyError = `Policy failed to load. Using Animation. ${error.message}`;
      return;
    } finally {
      policyLoading = false;
      $('chooseRobot').disabled = false;
      refreshMode();
    }
  }
  modeId = value;
  running = true;
  refreshMode();
  resetSimulation();
}

function tick() {
  const input = readInput();
  jumpQueued = false;
  if (modeId === 'policy') policy.step(input);
  else robotBody.move(STEP, activeRobotId === libraryRobotId ? input : IDLE_INPUT);
  importedBody?.move(STEP, activeRobotId === 'imported' ? input : IDLE_INPUT);
  if (modeId === 'rig' || importedBody) physy.step(STEP);
  if (importedMixer) importedMixer.update(STEP);
  simTime += STEP;
  syncRobots(STEP);
  if (modeId === 'policy' && policy.fallen) {
    running = false;
    accumulator = 0;
    refreshTransport();
  }
}

function refreshTelemetry(fps) {
  if (fps) $('fps').textContent = `${fps} fps`;
  if (rig) {
    const [x, y, z] = activeRig().position;
    $('height').textContent = `${y.toFixed(2)} m`;
    $('position').textContent = `${x.toFixed(2)} / ${z.toFixed(2)} m`;
  }
  const t = Math.round(simTime * 100);
  const pad = number => String(number).padStart(2, '0');
  $('time').textContent = `${pad(Math.floor(t / 6000))}:${pad(Math.floor(t / 100) % 60)}.${pad(t % 100)}`;
}

function updateCamera(dt) {
  const [x, y, z] = activeRig().position;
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
  if (running) {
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
  if (modeId === 'policy' && policy.fallen) {
    running = true;
    resetSimulation();
  } else {
    running = !running;
    accumulator = 0;
    refreshTransport();
  }
}

function issueKey(key) {
  const body = activeRobotId === 'imported' ? importedBody : robotBody;
  if (key === 'Space' && modeId === 'rig' && body?.grounded) jumpQueued = true;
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
  if (event.code === 'KeyC' && importedRig) {
    event.preventDefault();
    if (!event.repeat) cycleRobot();
    return;
  }
  const key = aliases[event.code] ?? event.code;
  if (!movementKeys.has(key) || (key === 'Space' && event.target.matches('button:focus-visible'))) return;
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
    if (ready && !robotLoading) {
      const mode = button.dataset.mode;
      if (libraryRobotId === 'r1') preferredR1Mode = mode;
      else preferredMode = mode;
      selectMode(mode);
    }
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

for (const button of robotOptions) {
  button.addEventListener('click', async () => {
    if (robotLoading || policyLoading) return;
    const id = button.dataset.robot;
    if (id === 'imported' || id === libraryRobotId) {
      selectRobot(id);
      robotDialog.close();
      return;
    }
    robotLoading = true;
    $('robotMessage').textContent = `Loading ${libraryNames[id]}…`;
    try {
      const nextRig = await loadLibraryRig(id);
      if (!robotDialog.open) return;
      const { spawn } = environments[sceneId];
      const nextBody = physy.addCharacter(spawn, nextRig.capsule);
      if (modeId === 'policy' && policy.fallen) running = true;
      modeId = 'rig';
      policyError = '';
      physy.removeCharacter(robotBody);
      rig.space.removeFromParent();
      rig = nextRig;
      robotBody = nextBody;
      libraryRobotId = id;
      policy = libraryPolicies.get(id);
      world.add(rig.space);
      robotBody.move(STEP, IDLE_INPUT);
      selectRobot(id);
      robotDialog.close();
      if ((id === 'r1' ? preferredR1Mode : preferredMode) === 'policy') await selectMode('policy');
    } catch (error) {
      $('robotMessage').textContent = error.message;
    } finally {
      robotLoading = false;
    }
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
    const { readR1Checkpoint } = await import('./velocity-policy.js?v=ce8a4c6230bd');
    r1Checkpoint = await readR1Checkpoint(await file.arrayBuffer());
    $('r1ModeHint').textContent = 'Animation · RL policy loaded';
    $('robotMessage').textContent = 'R1 checkpoint loaded for this session.';
    r1PolicyActions.hidden = true;
    policyError = '';
    refreshMode();
    if (activeRobotId === 'r1' && preferredR1Mode === 'policy') await selectMode('policy');
  } catch (error) {
    $('robotMessage').textContent = error.message;
  } finally {
    button.disabled = false;
    r1PolicyFile.value = '';
  }
});

function clearVisualAsset() {
  if (!importedAsset) return;
  importedMixer?.stopAllAction();
  importedMixer = null;
  importedAsset.removeFromParent();
  importedAsset.traverse(node => {
    if (!node.isMesh) return;
    node.geometry.dispose();
    for (const material of [node.material].flat()) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
  importedAsset = null;
  if (importedBody) physy.removeCharacter(importedBody);
  importedBody = importedRig = null;
  if (activeRobotId === 'imported') selectRobot(libraryRobotId);
  else refreshRobot();
  if (environments.imported) environments.imported.visual.visible = true;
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
  if (!ready || !file) return;
  const action = $('importAsset');
  action.disabled = fileInput.disabled = true;
  $('removeAsset').disabled = true;
  try {
    if (file.size > 80 * 1024 * 1024) throw new Error('The import limit is 80 MB.');
    if (/\.glb$/i.test(file.name)) {
      const asset = await parseGlb(await file.arrayBuffer());
      const humanoid = robotModule.ImportedHumanoidRig.fromGLB(asset.scene);
      const body = humanoid ? physy.addCharacter(importedSpawn(environments[sceneId]), humanoid.capsule) : null;
      clearVisualAsset();
      importedRig = humanoid;
      importedBody = body;
      importedAsset = humanoid?.space ?? asset.scene;
      importedAsset.traverse(node => {
        if (node.isMesh) node.castShadow = node.receiveShadow = true;
      });
      world.add(importedAsset);
      if (humanoid) {
        importedBody.move(STEP, IDLE_INPUT);
        selectRobot('imported');
        $('importMessage').textContent = `Loaded ${humanoid.name} and selected it for control.`;
      } else {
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
      if (modeId === 'policy') policy.load(next);
      previous?.visual.removeFromParent();
      environments.imported = next;
      if (previous) {
        for (const simulation of libraryPolicies.values()) simulation.discard(previous);
      }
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
    fileInput.disabled = $('removeAsset').disabled = false;
    action.disabled = !fileInput.files.length;
  }
});
$('removeAsset').addEventListener('click', () => {
  clearVisualAsset();
  if (environments.imported) {
    if (sceneId === 'imported') selectScene('home');
    for (const simulation of libraryPolicies.values()) simulation.discard(environments.imported);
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

export async function start(id = 'h1') {
  if (!Object.hasOwn(libraryNames, id)) throw new Error('Choose a robot from the library.');
  try {
    environments.flat = buildFlat();
    $('loadDetail').textContent = `Loading ${libraryNames[id]} and local physics…`;
    const [robots, { PhysY }] = await Promise.all([
      import('./robot.js?v=b85268c1e209'),
      import('./physy.js?v=b8bebfaa6faf'),
    ]);
    robotModule = robots;
    [rig, physy] = await Promise.all([loadLibraryRig(id), PhysY.create()]);
    activeRobotId = libraryRobotId = id;
    world.add(rig.space);
    $('loadDetail').textContent = `Loading the ${libraryNames[id]} policy and MuJoCo…`;
    await selectMode('policy');
    ready = true;
    selectScene('home');
    refreshRobot();
    touchEntry.disabled = false;
    $('speed').disabled = false;
    reportAt = performance.now();
    requestAnimationFrame(frame);
  } catch (error) {
    ready = false;
    throw error;
  }
}
