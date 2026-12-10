"""Pack the exact released Oli and ergoCub walking weights for the browser."""

import argparse
import hashlib
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper


CHECKPOINTS = {
    "oli": "839e1f21f3ff68d136b017a840f91d279592f0154a2733236b9b5fd0d1e1841e",
    "ergocub": "cb7b93b895d3ffe44c6ee4dcdfa703b02e8bd4e4e7d426cffced4f42b7a804a3",
}


def export(robot, source, destination):
    if hashlib.sha256(source.read_bytes()).hexdigest() != CHECKPOINTS[robot]:
        raise ValueError("The file does not match the published checkpoint for this adapter.")
    graph = onnx.load(source).graph
    tensors = {tensor.name: numpy_helper.to_array(tensor) for tensor in graph.initializer}
    if robot == "oli":
        values = [tensors[name] for node in graph.node if node.op_type == "Gemm" for name in node.input[1:]]
    else:
        values = [np.diag(tensors["0.weight"]), tensors["0.bias"]]
        for block in ("gn", "mpn"):
            for layer in range(3):
                values.extend(tensors[f"1.{block}.{kind}{layer}"] for kind in ("w", "b"))
        values.extend((np.diag(tensors["2.weight"]), tensors["2.bias"]))
    destination.write_bytes(b"".join(value.astype("<f4").tobytes() for value in values))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("robot", choices=CHECKPOINTS)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    export(args.robot, args.source, args.destination)
