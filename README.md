# Asimov Sim

<img src="docs/media/asimov-sim-logo.svg" alt="Asimov Sim logo" width="420">

**[Launch the live demo at AsimovSim.com](https://AsimovSim.com)**

Asimov Sim is an open-source Robotics Simulator by ROBOT LTD that runs in a browser. The demo pairs a furnished, cutaway residence with Unitree’s H1 humanoid and includes a flat test floor for checking locomotion on a clear surface.

![Unitree H1 in the furnished Residential Lab with the RL policy selected and live telemetry visible](docs/media/residential-lab.webp)

*Residential Lab with Unitree H1 in RL policy mode.*

## Run and deploy

With a modern WebGL 2 and WebAssembly-capable browser, serve the `public/` directory over HTTP. For example, run the following from the repository root, then open [localhost:8000](http://127.0.0.1:8000/).

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory public
```

For FTP, upload the **contents of `public/`** into the AsimovSim.com web root so that `index.html` sits at the top level. Keep the directory structure and case, including the `.STL` extensions. The server should serve `.js` as JavaScript and `.wasm` as `application/wasm`.

The full source, licenses and optional export tools are available in the [Asimov Sim repository](https://github.com/robot-ltd/asimov-sim).

Versioned CSS and JavaScript URLs include the first 12 characters of each file’s SHA-256 hash. Update the version when changing a versioned file, and upload the new `index.html` after its dependencies. Set `Cache-Control: no-cache` for HTML and unversioned JavaScript on the web server to make browsers revalidate those files on subsequent visits.

The existing files are the deployable build. The browser uses local vendored dependencies with no runtime CDN calls, API keys, npm, Node.js, or server application. It uses single-threaded WASM and does not require cross-origin isolation headers. Opening `index.html` directly from the file system bypasses the HTTP serving required by browser modules and asset fetching.

## Drive the H1

- The viewport previews Residential Lab. Select **Start Asimov Sim** to load the H1, physics engines and walking policy.
- Hold **W / S** to move forward or backward and **A / D** to turn. Arrow keys and the on-screen pad work too.
- On a phone, tap **Touch Mode** in the viewport. Drag the left joystick up or down to walk and sideways to turn. Use **Jump** and **Switch robot** on the right, then tap **Exit Touch Mode** to return to the simulator layout.
- In **Animation**, press **Space** or **Jump**. PhysY wraps the CPU PhysX WASM character controller for gravity, jumping and collisions. three.js animates the H1 rig and compatible imported humanoids. Animation mode uses kinematic locomotion.
- Import an annotated humanoid from the **Open Robots** collection, such as LimX Oli or LimX Luna, to select it for movement automatically. Press **C** to cycle through the controllable robots in the scene, or choose one in the **Robot controller** selector. The movement controls, follow camera and telemetry use the selected robot.
- The simulator starts in **RL policy** mode, which drives the matching model with Unitree’s released flat-ground H1 checkpoint. MuJoCo steps the articulated robot at 500 Hz. The JavaScript LSTM evaluates observations and updates its joint targets at 50 Hz. The policy can lose its balance against furniture or when leaving the house platform. Reset after a fall, or use **Test floor** for clear-ground walking. The policy was trained for locomotion, and Jump is available in Animation.
- Drag to orbit, scroll to zoom, or select the follow camera or floor plan view. Use **R** or the reset button to return to the scene’s spawn. Pause and step advance the simulation in 20 ms increments.
- **Labels** are off by default. Toggle them in the viewport to show the name above the selected robot. Choose this setting before entering Touch Mode.

![LimX Luna and Unitree H1 standing on the Test Floor with Luna selected in the robot controller](docs/media/test-floor.webp)

*LimX Luna and Unitree H1 on the Test Floor.*

## Isaac Sim and Isaac Lab interchange

| Area | Supported path in v0.1 | Scope |
| --- | --- | --- |
| Physics | PhysY wraps NVIDIA PhysX 5.12 CPU WASM in Animation. | Character and static box collision. The policy uses the model’s MuJoCo articulation. PhysX parity with Isaac Sim, GPU physics, sensors and OmniGraph are outside this release. |
| Environments | Use the included offline converter for static OpenUSD colliders. | Converts enabled static USD collision geometry into axis-aligned boxes, including world transforms and stage units. Rotated and non-box geometry becomes a bounding box. USD joints, rigid bodies and physics materials are outside the conversion. |
| Models | Export a self-contained glTF 2.0 binary (`.glb`) and use **Import asset**. | Imports visual geometry and materials, including Meshopt-compressed geometry. Choose the **web GLB** variant in the Open Robots viewer. Draco compression and KTX2 textures require separate decoders. The included Unitree H1 has its own matched dynamics and rig. |
| Animations | Import a GLB with a baked animation or an annotated Open Robots humanoid. | Visual imports play their first clip. Compatible humanoids use their annotated hip, knee and ankle joints for manual locomotion. H1 retargeting from external animations requires an adapter. |
| Policies | The bundled Unitree policy uses the open `unitree_rl_gym` H1 deployment inputs, recurrent state, joint order and target scaling. | A different Isaac Lab or ONNX policy needs its own model and observation/action adapter. This release does not load arbitrary policy files or Python tasks. |

### Convert a stage

Use a Python environment with OpenUSD’s `pxr` bindings, such as Isaac Sim’s bundled Python or one with the `usd-core` package. Conversion happens offline. The browser stays build-free.

```sh
python3 tools/usd_to_asimov.py my-scene.usd my-scene.json --root /World --spawn 0 0 0
```

Import the generated JSON with **Import asset**. For matching textured visuals, also export the scene as a self-contained GLB in metres with Y up and the same origin. A visual GLB can supply the environment’s visuals while JSON supplies the collision geometry.

Scene JSON takes version `1`, an optional scene name and Y-up `spawn`, and up to 500 boxes. `center` gives the world position in metres. `size` is the full width, height and depth in metres.

```json
{
  "version": 1,
  "name": "Wall test",
  "spawn": [0, 0, 0],
  "boxes": [
    { "center": [2, 0.75, 0], "size": [0.15, 1.5, 3], "color": "#b3a38e" }
  ]
}
```

### Re-create the H1 weights

Using Python with PyTorch, export the published `deploy/pre_train/h1/motion.pt` from the revision listed in the notices.

```sh
python3 tools/export_h1_policy.py /path/to/motion.pt public/assets/h1/policy.f32
```

The browser loads the named LSTM and actor tensors in a fixed, versioned little-endian float32 format. Use checkpoints with the same network, axis conventions, joint order and observation/action contract.

## Licenses

The application source is MIT licensed. Vendored engines, fonts, the Unitree H1 meshes and the checkpoint retain their upstream licenses. See [third-party notices](public/THIRD-PARTY.txt).
