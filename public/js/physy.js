import loadPhysX from '../vendor/physx/physx-js-webidl.js';

const RADIUS = 0.28;
const CYLINDER = 0.94;
const SKIN = 0.027;

export class PhysY {
  static async create() {
    const px = await loadPhysX();
    return new PhysY(px);
  }

  constructor(px) {
    this.px = px;
    this.allocator = new px.PxDefaultAllocator();
    this.errors = new px.PxDefaultErrorCallback();
    this.foundation = px.CreateFoundation(px.PHYSICS_VERSION, this.allocator, this.errors);
    this.tolerances = new px.PxTolerancesScale();
    this.physics = px.CreatePhysics(px.PHYSICS_VERSION, this.foundation, this.tolerances);
    this.dispatcher = px.DefaultCpuDispatcherCreate(0);
    this.material = this.physics.createMaterial(0.65, 0.6, 0.08);
    this.delta = new px.PxVec3(0, 0, 0);
    this.filters = new px.PxControllerFilters();
    this.characters = new Set();
  }

  load({ boxes, groundY = 0 }) {
    const px = this.px;
    for (const character of this.characters) this.removeCharacter(character);
    this.manager?.release();
    this.scene?.release();
    for (const actor of this.actors ?? []) actor.release();
    const description = new px.PxSceneDesc(this.tolerances);
    const gravity = new px.PxVec3(0, -9.81, 0);
    description.gravity = gravity;
    description.cpuDispatcher = this.dispatcher;
    description.filterShader = px.DefaultFilterShader();
    this.scene = this.physics.createScene(description);
    px.destroy(description);
    px.destroy(gravity);

    this.actors = [];
    this.addBox([0, groundY - 0.5, 0], [500, 1, 500]);
    for (const { center, size } of boxes) this.addBox(center, size);

    this.manager = px.CreateControllerManager(this.scene);
  }

  addCharacter(spawn, { radius = RADIUS, height = CYLINDER } = {}) {
    const px = this.px;
    const capsule = new px.PxCapsuleControllerDesc();
    capsule.height = height;
    capsule.radius = radius;
    capsule.stepOffset = 0.14;
    capsule.contactOffset = SKIN;
    capsule.material = this.material;
    const controller = this.manager.createController(capsule);
    px.destroy(capsule);
    const character = new Character(this, controller, spawn);
    this.characters.add(character);
    return character;
  }

  removeCharacter(character) {
    if (this.characters.delete(character)) character.controller.release();
  }

  addBox(center, size) {
    const px = this.px;
    const shapeFlags = new px.PxShapeFlags(px.PxShapeFlagEnum.eSIMULATION_SHAPE | px.PxShapeFlagEnum.eSCENE_QUERY_SHAPE);
    const position = new px.PxVec3(...center);
    const transform = new px.PxTransform(px.PxIDENTITYEnum.PxIdentity);
    transform.p = position;
    const dimensions = new px.PxBoxGeometry(...size.map(length => length * 0.5));
    const actor = this.physics.createRigidStatic(transform);
    const shape = this.physics.createShape(dimensions, this.material, true, shapeFlags);
    actor.attachShape(shape);
    shape.release();
    this.scene.addActor(actor);
    this.actors.push(actor);
    for (const object of [shapeFlags, position, transform, dimensions]) px.destroy(object);
  }

  step(dt) {
    this.scene.simulate(dt);
    this.scene.fetchResults(true);
  }
}

class Character {
  constructor(physics, controller, spawn) {
    this.physics = physics;
    this.controller = controller;
    this.reset(spawn);
  }

  reset(spawn) {
    const { px } = this.physics;
    const foot = new px.PxExtendedVec3(spawn[0], spawn[1] + 0.001, spawn[2]);
    this.controller.setFootPosition(foot);
    this.controller.invalidateCache();
    px.destroy(foot);
    this.position = [...spawn];
    this.yaw = 0;
    this.turnRate = 0;
    this.verticalSpeed = 0;
    this.grounded = false;
    this.airTime = 0;
    this.speed = 0;
    this.direction = 1;
  }

  move(dt, { forward, turn, jump }) {
    this.turnRate = turn;
    this.yaw += turn * dt;
    if (jump && this.grounded) {
      this.verticalSpeed = 3.6;
      this.grounded = false;
      this.airTime = 0;
    }
    this.verticalSpeed -= 9.81 * dt;
    const { px, delta, filters } = this.physics;
    delta.x = Math.cos(this.yaw) * forward * dt;
    delta.y = this.verticalSpeed * dt;
    delta.z = -Math.sin(this.yaw) * forward * dt;
    const flags = this.controller.move(delta, 0.0001, dt, filters);
    this.grounded = flags.isSet(px.PxControllerCollisionFlagEnum.eCOLLISION_DOWN);
    if (this.grounded || flags.isSet(px.PxControllerCollisionFlagEnum.eCOLLISION_UP)) this.verticalSpeed = 0;
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    const foot = this.controller.getFootPosition();
    const [x, , z] = this.position;
    this.position[0] = foot.x;
    this.position[1] = foot.y;
    this.position[2] = foot.z;
    this.speed = Math.hypot(foot.x - x, foot.z - z) / dt;
    if (forward !== 0) this.direction = Math.sign(forward);
  }
}
