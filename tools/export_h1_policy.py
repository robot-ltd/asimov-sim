#!/usr/bin/env python3
"""Export the published Unitree H1 TorchScript actor to Asimov Sim's f32 format."""
import argparse
import struct

import torch

PARAMETERS = (
    ("memory.weight_ih_l0", (256, 41)),
    ("memory.weight_hh_l0", (256, 64)),
    ("memory.bias_ih_l0", (256,)),
    ("memory.bias_hh_l0", (256,)),
    ("actor.0.weight", (32, 64)),
    ("actor.0.bias", (32,)),
    ("actor.2.weight", (10, 32)),
    ("actor.2.bias", (10,)),
)


def export(checkpoint, output):
    network = torch.jit.load(checkpoint, map_location="cpu")
    parameters = dict(network.named_parameters())
    if set(parameters) != {name for name, _ in PARAMETERS}:
        raise ValueError("Expected the released H1 LSTM + ELU actor parameter layout")
    with open(output, "wb") as file:
        file.write(struct.pack("<4sI", b"H1RL", 1))
        for name, shape in PARAMETERS:
            tensor = parameters[name].detach().float()
            if tuple(tensor.shape) != shape or not bool(tensor.isfinite().all()):
                raise ValueError(f"Invalid H1 tensor {name}")
            values = tensor.flatten().tolist()
            file.write(struct.pack(f"<{len(values)}f", *values))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", help="Path to Unitree's H1 motion.pt")
    parser.add_argument("output", help="Output policy filename")
    args = parser.parse_args()
    export(args.checkpoint, args.output)
