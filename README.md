# Asimov Sim

<img src="docs/media/asimov-sim-logo.svg" alt="Asimov Sim logo" width="420">

**[Launch the live demo at AsimovSim.com](https://AsimovSim.com)**

Asimov Sim is an open-source Robotics Simulator by ROBOT LTD that runs in a browser. Drive Android A1 by ROBOT LTD, Unitree H1, H2, R1, LimX Luna, LimX Oli, or IIT ergoCub through a furnished, cutaway residence or use the flat test floor to check locomotion on a clear surface.

![Unitree H1 in the furnished Residential Lab with the RL policy selected and live telemetry visible](docs/media/residential-lab.webp)

*Residential Lab with Unitree H1 in RL policy mode.*

## Run and deploy

With a modern WebGL 2 and WebAssembly-capable browser, serve the `public/` directory over HTTP. For example, run the following from the repository root, then open [localhost:8000](http://127.0.0.1:8000/).

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory public
```

For FTP, upload the **contents of `public/`** into the AsimovSim.com web root so that `index.html` sits at the top level. Keep the directory structure and case, including the `.STL` extensions. The server should serve `.js` as JavaScript and `.wasm` as `application/wasm`.

The full source, licenses and optional export tools are available in the [Asimov Sim repository](https://github.com/robot-ltd/asimov-sim).

Versioned CSS, JavaScript and thumbnail URLs include the first 12 characters of each file’s SHA-256 hash. Update the version when changing a versioned file, and upload the new `index.html` after its dependencies. Set `Cache-Control: no-cache` for HTML and unversioned JavaScript on the web server to make browsers revalidate those files on subsequent visits.

To regenerate the thumbnails, serve the repository root with `python3 -m http.server 8001 --bind 127.0.0.1` and open the [thumbnail renderer](http://127.0.0.1:8001/tools/render_thumbnails.html). Save each robot as `public/assets/<id>/thumbnail.webp` and the guide cover as `public/blog/humanoid-lineup.webp`. Refresh the image versions in the simulator and blog HTML.

The existing files are the deployable build. The browser uses local vendored dependencies with no runtime CDN calls, API keys, npm, Node.js, or server application. It uses single-threaded WASM and does not require cross-origin isolation headers. Opening `index.html` directly from the file system bypasses the HTTP serving required by browser modules and asset fetching.

### Rendering

The simulator loads the lighting and surface maps from `public/assets/interior/`. The moving robots cast real-time shadows. Residential Lab also uses a precomputed ambient occlusion map for the furniture and architecture. The visible furniture and the simulation's collision boxes are separate.

After changing the room geometry, serve the repository root with the thumbnail command above. Open the [lighting tool](http://127.0.0.1:8001/tools/bake_room.html) in Chrome, select **Bake lighting**, then save **occlusion.webp** in `public/assets/interior/`. Refresh the map's version in `js/environment.js`, then the script versions in `js/main.js` and `index.html`. Running the simulator uses the included map.

## Choose and drive a robot

- The viewport previews Residential Lab with **Android A1** selected by default. Choose **Residence** or **Test floor** to preview the starting environment. Select up to three robot thumbnails, then select **Start Asimov Sim** to load their walking policies. The first selected robot is the one you control.
- Open **Robots** to **Add** or **Remove** individual robots in the scene. Choose **Take control** on a loaded robot to drive it.
- Open **Robot profiles** before startup or **Profile** on a card in the Robots menu to see robot specifications and test joint ranges. The sliders pose a separate preview robot. **Reset pose** restores its neutral joint positions.
- Hold **W / S** to move forward or backward and **A / D** to turn. Arrow keys and the on-screen pad work too.
- On a phone, tap **Touch Mode** in the viewport. Drag the left joystick up or down to walk and sideways to turn. Use **Jump** and **Switch robot** on the right, then tap **Exit Touch Mode** to return to the simulator layout.
- In **Animation**, press **Space** or **Jump**. PhysY wraps the CPU PhysX WASM character controller for gravity, jumping and collisions. three.js animates the built-in robots and compatible imported humanoids.
- Select **Switch robot** in the viewport, press **C**, or choose a loaded robot in **Robots** to take control. The active robot’s policy runs while the others hold their poses. The follow camera and telemetry track the active robot.
- In both locomotion modes, parked robots block your path. Turn or back away to go around them. Each parked robot uses a rounded collision boundary, so individual limbs can still overlap. Parked robots stay in place when bumped.
- Import an annotated humanoid GLB from **Open Robots**, such as LimX Oli or LimX Luna, to fill a slot and take control in Animation mode. The library versions include their walking controllers.
- **RL policy** uses Unitree’s H1 checkpoint, NVIDIA’s Agile WBC H2 checkpoint or SpacemiT’s R1 checkpoint. On AsimovSim.com, selecting the R1 loads its policy automatically. To enable this on a self-hosted copy, place the published `policy.onnx` at `public/assets/r1/policy.onnx`. The deployment file is ignored by Git. If the checkpoint is unavailable, the R1 starts in **Animation** and **Robots** offers a session-only file picker. Serve over HTTPS or localhost for the browser’s file integrity check. [SpacemiT R1 release](https://github.com/spacemit-robotics/humanoid_unitree_r1)
- Luna’s **Walking policy** uses a model-based gait and simulated balance forces for walking and turning in MuJoCo. It uses a serial approximation of the ankle and waist linkages. LimX publishes Luna’s robot description and motion-tracking training code. [Luna robot description](https://github.com/limxdynamics/luna-description) · [LimX Luna training code](https://github.com/limxdynamics/luna-beyondmimic)
- Oli’s **RL policy** uses LimX’s published 31-joint `HU_D04_01` walking checkpoint, with serial ankle and waist actuation in MuJoCo. Its command range caps forward speed at 0.5 m/s. [LimX Oli policies](https://huggingface.co/limxdynamics/oli-rl-policies)
- ergoCub’s **Walking policy** runs IIT’s learned MANN trajectory generator with the SN003 robot model and a MuJoCo tracking controller with simulated balance assistance. Its command range caps forward speed at 0.4 m/s. [IIT walking research and weights](https://github.com/ami-iit/paper_romualdi_viceconte_2024_humanoids_dnn-mpc-walking)
- In **RL policy**, MuJoCo normally steps the articulated robot at 500 Hz and JavaScript evaluates the checkpoint at 50 Hz. Android A1 uses 700 Hz and 70 Hz respectively. Use **Test floor** for clear-ground walking. Reset if the robot falls after hitting furniture or leaving the house platform. Jump is available in **Animation**.
- Drag to orbit, scroll to zoom, or select the follow camera or floor plan view. Use **R** or the reset button to return to the scene’s spawn. Pause and step advance the simulation in 20 ms increments.
- **Labels** are off by default. Toggle them in the viewport to show the name above the selected robot. Choose this setting before entering Touch Mode.

![LimX Luna and Unitree H1 standing on the Test Floor with Luna selected in the robot controller](docs/media/test-floor.webp)

*LimX Luna and Unitree H1 on the Test Floor.*

## Android A1 by ROBOT LTD

Android A1 is a simulated humanoid by ROBOT LTD. It stands 107 cm tall, weighs 22.7 kg and has 27 degrees of freedom. Each leg has five, each arm has six, each gripper has one, the neck has two and the waist has one. Open **Robot profiles** to test each joint across its simulated range of motion.

Android A1 measures 287 mm from the waist pivot to the neck joint. The chest shell is 188 mm wide. Each thigh and shin measures 215 mm between joint centres. Each 175 × 85 mm shoe has an ankle pivot 80 mm above the sole and a 170 × 80 mm contact area in MuJoCo.

**Android PW1** is the A1 walking policy in **RL policy** mode. It reuses the bundled Unitree H1 weights without retraining. The adapter scales timing, observations, velocity commands and motor gains for A1’s leg length and mass. The network drives ten leg motors. The robot walks at up to 0.5 m/s and shortens its stride in tight turns. Use **Animation** for jumping.

A separate controller uses measured hip and knee angles to swing the opposite arm forward and bend the elbow. MuJoCo simulates four torque-limited pitch servos and feeds the effects of arm movement back to PW1 through body motion. Each arm accounts for an estimated 0.60 kg of the original 22.7 kg. To compare with the previous rigid-body model and visual arm swing, append `?arms=visual` to the simulator URL or the browser checks below.

When you release the controls, Android A1 slows down and finishes its stride. The adapter fades the policy's two gait phase inputs to zero so the robot can balance with both feet planted. MuJoCo and the neural network continue running while it stands. A walking or turning command restores the gait immediately.

To rebuild `public/assets/android/model.glb`, run `python3 tools/build_android.py` with NumPy installed. The generated model is already included. To check the rig, foot contact, walking, turning and reversals, serve the repository root locally with `python3 -m http.server 8001 --bind 127.0.0.1` and open [the Android A1 browser checks](http://127.0.0.1:8001/tools/test_android.html).

## Isaac Sim and Isaac Lab interchange

| Area | Supported path in v0.1 | Scope |
| --- | --- | --- |
| Physics | PhysY wraps NVIDIA PhysX 5.12 CPU WASM in Animation. | Character and static box collision. The policy uses the model’s MuJoCo articulation. PhysX parity with Isaac Sim, GPU physics, sensors and OmniGraph are outside this release. |
| Environments | Use the included offline converter for static OpenUSD colliders. | Converts enabled static USD collision geometry into axis-aligned boxes, including world transforms and stage units. Rotated and non-box geometry becomes a bounding box. USD joints, rigid bodies and physics materials are outside the conversion. |
| Models | Export a self-contained glTF 2.0 binary (`.glb`) and use **Import asset**. | Imports visual geometry and materials, including Meshopt-compressed geometry. Choose the **web GLB** variant in the Open Robots viewer. Draco compression and KTX2 textures require separate decoders. The built-in robots have configured dynamics and rigs. |
| Animations | Import a GLB with a baked animation or an annotated Open Robots humanoid. | Visual imports play their first clip. Compatible humanoids use their annotated hip, knee and ankle joints for manual locomotion. H1 retargeting from external animations requires an adapter. |
| Policies | H1, H2, R1 and Oli use dedicated adapters for their published RL checkpoints. Android PW1 adapts the H1 checkpoint for Android A1. ergoCub uses IIT’s learned trajectory generator and Luna uses a model-based gait. | Other Isaac Lab or ONNX policies need their own model and adapter. |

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

### Re-create the H2 weights

Download `agile_velocity.onnx`, `agile_velocity.yaml` and `agile_velocity_initial_values.safetensors` from NVIDIA’s H2 release into one directory. The exporter uses Python with `onnx`, `numpy` and `PyYAML`. [NVIDIA Agile WBC H2](https://huggingface.co/nvidia/agile_wbc_unitree_h2)

```sh
python3 tools/export_h2_policy.py /path/to/nvidia-h2 public/assets/h2/dynamics.xml public/assets/h2
```

### Re-create the Oli and ergoCub weights

Use Python with `onnx` and `numpy` and the published checkpoints linked in the notices. The exporter checks each checkpoint’s checksum before packing its weights.

```sh
python3 tools/export_oli_ergo_policies.py oli /path/to/policy.onnx public/assets/oli/policy.f32
python3 tools/export_oli_ergo_policies.py ergocub /path/to/onnx_mann_110_20230910-130910.onnx public/assets/ergocub/policy.f32
```

## Licenses

The application source is MIT licensed. Vendored engines, fonts, robot assets and bundled checkpoints retain their upstream licenses. [Third-party notices](public/THIRD-PARTY.txt)
