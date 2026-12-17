import * as THREE from 'three';
import { HDRLoader } from '../vendor/three/loaders/HDRLoader.js';
import { lightingAssets, surface } from './interior.js';

// A soft studio sweep keeps the cutaway readable at every orbit angle.
function studioFloor() {
  const map = surface(768, 768, (ctx, w, h) => {
    ctx.translate(w / 2, h / 2);
    const falloff = ctx.createRadialGradient(0, 0, 60, 0, 0, 380);
    falloff.addColorStop(0, '#939494');
    falloff.addColorStop(0.62, '#53595b');
    falloff.addColorStop(1, '#303538');
    ctx.fillStyle = falloff;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = '#151618';
    ctx.shadowColor = '#08090be6';
    for (const blur of [58, 19, 6]) {
      ctx.shadowBlur = blur;
      ctx.fillRect(-161, -121, 322, 242);
    }
  });
  map.repeat.setScalar(250 / 24);
  map.offset.setScalar((1 - map.repeat.x) / 2);
  return new THREE.MeshBasicMaterial({ map, toneMapped: false, fog: false });
}

// Add a small pool of contact shadows below the moving feet, even when the
// robot is in shade. They soften on lift-off and disappear during a jump.
function footShadows(world, limit) {
  const map = surface(64, 64, ctx => {
    const shadow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    shadow.addColorStop(0, '#100a06cd');
    shadow.addColorStop(0.35, '#100a066e');
    shadow.addColorStop(1, '#100a0600');
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 64, 64);
  });
  const plane = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const spots = Array.from({ length: limit * 2 }, () => {
    const spot = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false, toneMapped: false,
    }));
    spot.visible = false;
    world.add(spot);
    return spot;
  });
  return (loadedRobots, sceneId) => {
    let count = 0;
    if (sceneId !== 'imported') {
      for (const { ankles, rig } of loadedRobots.values()) {
        const { height, radius } = rig.capsule;
        const scale = height + 2 * radius;
        for (const ankle of ankles) {
          const spot = spots[count++];
          ankle.getWorldPosition(spot.position);
          const lift = Math.max(0, spot.position.y / scale - 0.055);
          spot.position.y = sceneId === 'home' ? 0.011 : 0.004;
          spot.scale.setScalar((0.34 + lift) * scale);
          spot.material.opacity = Math.max(0, 0.78 - 5 * lift);
          spot.visible = spot.material.opacity > 0;
        }
      }
    }
    for (; count < spots.length; count++) spots[count].visible = false;
  };
}

export function setupLighting(world, mobile, robotLimit, onReady) {
  lightingAssets.onLoad = onReady;
  world.background = new THREE.Color(0x56636b);
  world.fog = new THREE.Fog(0x56636b, 17, 46);
  const sky = new THREE.HemisphereLight(0xe4f0ff, 0xffe1c9, 1.8);
  world.add(sky);
  new HDRLoader(lightingAssets).load(new URL('../assets/interior/daylight.hdr', import.meta.url).href, map => {
    map.mapping = THREE.EquirectangularReflectionMapping;
    world.environment = map;
    world.environmentRotation.y = 5.47;
    world.environmentIntensity = 0.46;
    sky.intensity = 0.85;
  });
  const sun = new THREE.DirectionalLight(0xffecd2, 5.1);
  sun.position.set(-8.1, 6.45, -10.3);
  sun.castShadow = true;
  const size = mobile ? 1024 : 2048;
  sun.shadow.mapSize.set(size, size);
  sun.shadow.camera.far = 30;
  sun.shadow.normalBias = 0.008;
  sun.shadow.bias = -0.00012;
  sun.shadow.radius = mobile ? 1.3 : 2.5;
  world.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(250, 250),
    new THREE.MeshStandardMaterial({ color: 0x65696c, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  const studio = studioFloor();
  const outside = ground.material;
  world.add(ground);
  const grid = new THREE.GridHelper(120, 120, 0xc7b7a9, 0xb6bdc1);
  grid.material.transparent = true;
  grid.material.opacity = 0.18;
  world.add(grid);

  function setScene(sceneId, groundY) {
    const home = sceneId === 'home';
    world.background.set(home ? 0x303538 : 0x697376);
    world.fog.color.copy(world.background);
    ground.material = home ? studio : outside;
    ground.position.y = groundY - 0.036;
    grid.visible = sceneId === 'imported';
    grid.position.y = groundY - 0.033;
    const extent = home ? 7 : 10;
    const camera = sun.shadow.camera;
    camera.left = camera.bottom = -extent;
    camera.right = camera.top = extent;
    camera.updateProjectionMatrix();
  }
  return { setScene, updateFootShadows: footShadows(world, robotLimit) };
}
