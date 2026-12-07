"""Export NVIDIA's Velocity-H2-History-v0 dense actor and browser I/O data."""

import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
import onnx
from onnx import numpy_helper
import yaml


def export(source, model, output):
    policy = source / "agile_velocity.onnx"
    metadata = yaml.safe_load((source / "agile_velocity.yaml").read_text())
    interface = metadata["models"]["Velocity-H2-History-v0"]
    if hashlib.sha256(policy.read_bytes()).hexdigest() != interface["parameters"]["sha256sum"]:
        raise ValueError("The checkpoint does not match agile_velocity.yaml")
    robot = metadata["agile"]["articulations"]["robot"]
    graph = onnx.load(policy).graph
    tensors = {item.name: numpy_helper.to_array(item) for item in graph.initializer}
    layers = [node for node in graph.node if node.op_type == "Gemm"]
    weights = [tensors[name].astype("<f4") for layer in layers for name in layer.input[1:]]
    joints = [node.get("name") for node in ET.parse(model).findall("worldbody//joint") if node.get("type") != "free"]
    order = [robot["joint_names"].index(name) for name in joints]
    controlled = interface["outputs"][0]["element_names"][0]
    initial = (source / "agile_velocity_initial_values.safetensors").read_bytes()
    header_end = 8 + int.from_bytes(initial[:8], "little")
    layout = json.loads(initial[8:header_end])
    history = []
    for term in ("base_ang_vel", "projected_gravity", "velocity_commands",
                 "controlled_joint_pos", "controlled_joint_vel", "actions"):
        start, end = layout[f"Velocity-H2-History-v0/h_policy_{term}_in"]["data_offsets"]
        history.append(np.frombuffer(initial[header_end + start:header_end + end], "<f4").tolist())
    config = {
        "joints": joints,
        "controlled": [joints.index(name) for name in controlled],
        "rest": [robot["default_joint_pos"][i] for i in order],
        "kp": [robot["default_joint_stiffness"][i] for i in order],
        "kd": [robot["default_joint_damping"][i] for i in order],
        "history": history,
    }
    output.mkdir(parents=True, exist_ok=True)
    (output / "controller.json").write_text(json.dumps(config, separators=(",", ":")) + "\n")
    (output / "policy.f32").write_bytes(b"".join(weight.tobytes() for weight in weights))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory containing NVIDIA's ONNX, YAML and Safetensors files")
    parser.add_argument("model", type=Path, help="Asimov Sim's H2 dynamics.xml")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    export(args.source, args.model, args.output)
