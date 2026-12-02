#!/usr/bin/env python3
"""Convert static OpenUSD colliders to an Asimov Sim scene JSON."""
import argparse
import json
import math
from pathlib import Path

from pxr import Usd, UsdGeom, UsdPhysics


def has_enabled_rigid_body(prim):
    while prim and not prim.IsPseudoRoot():
        if prim.HasAPI(UsdPhysics.RigidBodyAPI):
            if UsdPhysics.RigidBodyAPI(prim).GetRigidBodyEnabledAttr().Get():
                return True
        prim = prim.GetParent()
    return False


def convert(stage, root, name, spawn):
    metres = UsdGeom.GetStageMetersPerUnit(stage)
    z_up = UsdGeom.GetStageUpAxis(stage) == UsdGeom.Tokens.z
    time = Usd.TimeCode.Default()
    cache = UsdGeom.BBoxCache(
        time, [UsdGeom.Tokens.default_, UsdGeom.Tokens.proxy, UsdGeom.Tokens.render],
        False, True,
    )
    boxes = []
    for prim in Usd.PrimRange(root, Usd.TraverseInstanceProxies()):
        if not prim.IsA(UsdGeom.Boundable) or not prim.HasAPI(UsdPhysics.CollisionAPI):
            continue
        if not UsdPhysics.CollisionAPI(prim).GetCollisionEnabledAttr().Get(time):
            continue
        if has_enabled_rigid_body(prim):
            continue
        bounds = cache.ComputeWorldBound(prim).ComputeAlignedRange()
        if bounds.IsEmpty():
            continue
        center = list(bounds.GetMidpoint() * metres)
        size = [max(length * metres, 0.01) for length in bounds.GetSize()]
        if z_up:
            center = [center[0], center[2], -center[1]]
            size = [size[0], size[2], size[1]]
        if not all(math.isfinite(value) and abs(value) <= 100 for value in center + size):
            raise ValueError(f"{prim.GetPath()} is outside the browser importer’s metre range")
        boxes.append({"center": center, "size": size})
        if len(boxes) > 500:
            raise ValueError("More than 500 colliders. Pick a smaller subtree with --root.")
    if not boxes:
        raise ValueError("No enabled static collision geometry under the selected root.")
    return {"version": 1, "name": name[:64], "spawn": spawn, "boxes": boxes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--root", default="/", help="USD prim path to convert")
    parser.add_argument("--name", help="Scene name shown in the browser")
    parser.add_argument("--spawn", nargs=3, type=float, default=[0, 0, 0],
                        metavar=("X", "Y", "Z"), help="Browser world coordinates in metres")
    args = parser.parse_args()
    try:
        stage = Usd.Stage.Open(str(args.stage))
        if stage is None:
            raise ValueError(f"Could not open {args.stage}")
        root = stage.GetPrimAtPath(args.root)
        if not root:
            raise ValueError(f"USD prim not found: {args.root}")
        if args.spawn[1] < 0 or not all(math.isfinite(value) and abs(value) <= 100 for value in args.spawn):
            raise ValueError("Spawn must be at or above the ground plane and within ±100 metres.")
        scene = convert(stage, root, args.name or args.stage.stem, args.spawn)
        args.output.write_text(json.dumps(scene, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    except (OSError, ValueError, RuntimeError) as error:
        parser.error(str(error))
    print(f"Wrote {len(scene['boxes'])} static colliders to {args.output}")


if __name__ == "__main__":
    main()
