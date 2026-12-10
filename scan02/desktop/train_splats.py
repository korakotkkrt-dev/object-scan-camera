"""Train genuine Gaussian splats locally from the selected COLMAP component."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

import numpy as np
import psutil
import pycolmap

REQUIRED_FIELDS = {"x", "y", "z", "opacity", *(f"scale_{i}" for i in range(3)),
                   *(f"rot_{i}" for i in range(4)), *(f"f_dc_{i}" for i in range(3))}


def inspect_splats(path):
    with path.open("rb") as stream:
        lines = []
        while len(lines) < 256:
            line = stream.readline(4096)
            if line.strip() == b"end_header":
                break
            if not line:
                raise ValueError("Incomplete PLY header")
            lines.append(line.decode("ascii").strip())
        else:
            raise ValueError("Unexpected PLY header")
        if lines[:2] != ["ply", "format binary_little_endian 1.0"]:
            raise ValueError("Expected Brush binary PLY")
        count = int(next(line.split()[2] for line in lines if line.startswith("element vertex ")))
        fields = [line.split()[2] for line in lines if line.startswith("property float ")]
        if not REQUIRED_FIELDS.issubset(fields) or count <= 0:
            raise ValueError("PLY does not contain trained Gaussian attributes")
        dtype = np.dtype([(field, "<f4") for field in fields])
        if path.stat().st_size - stream.tell() != count * dtype.itemsize:
            raise ValueError("PLY vertex payload size differs from its header")
        vertices = np.fromfile(stream, dtype=dtype, count=count)
        if not np.isfinite(vertices.view("<f4")).all():
            raise ValueError("PLY has invalid Gaussian values")
    return count


def link_or_copy(source, destination):
    try:
        os.link(source, destination)
    except OSError:
        shutil.copy2(source, destination)


def write_with_training_view(source, destination, sparse_model):
    model = pycolmap.Reconstruction(sparse_model)
    image = max((image for image in model.images.values() if image.has_pose),
                key=lambda image: image.num_points3D)
    rotation_to_world = image.cam_from_world().rotation.matrix().T
    position = image.projection_center()
    forward = rotation_to_world[:, 2]
    up = -rotation_to_world[:, 1]
    depths = [float((model.points3D[point.point3D_id].xyz-position) @ forward)
              for point in image.points2D if point.has_point3D()]
    distance = float(np.median([depth for depth in depths if depth > 0]))
    if not np.isfinite(distance):
        raise ValueError("Training camera has no points in front of it")
    view = {"position": position.tolist(), "target": (position + distance*forward).tolist(),
            "up": up.tolist()}
    with source.open("rb") as inp, destination.open("xb") as out:
        while (line := inp.readline()).strip() != b"end_header":
            if not line:
                raise ValueError("Incomplete PLY header")
            out.write(line)
        out.write(("comment slopescan_view "+json.dumps(view, separators=(",", ":"))+"\n").encode("ascii"))
        out.write(line)
        shutil.copyfileobj(inp, out)


def train(job, brush, steps, resolution, max_splats, sh_degree, eval_split):
    if not (job/"sparse"/"0"/"images.bin").is_file() or not (job/"images").is_dir():
        raise ValueError("Run reconstruct.py successfully before training.")
    output = job/"gaussian"
    output.mkdir()
    start = time.perf_counter()
    peak = 0
    metrics = dict(engine="Brush", steps=steps, max_resolution=resolution,
                   max_splats=max_splats, sh_degree=sh_degree, evaluation_split_every=eval_split,
                   status="failed", vram_mib=None)
    try:
        with tempfile.TemporaryDirectory(prefix="brush-input-", dir=job) as temp:
            dataset = Path(temp)
            shutil.copytree(job/"images", dataset/"images", copy_function=link_or_copy)
            shutil.copytree(job/"sparse"/"0", dataset/"sparse"/"0", copy_function=link_or_copy)
            env = {**os.environ, "RUST_LOG": "warn,brush_cli=info,wgpu_core=info"}
            cmd = [str(brush), str(dataset), "--total-steps", str(steps),
                   "--max-resolution", str(resolution), "--max-splats", str(max_splats),
                   "--sh-degree", str(sh_degree), "--export-every", str(steps),
                   "--export-path", str(output), "--export-name", "model_{iter}.ply"]
            if eval_split:
                cmd += ["--eval-split-every", str(eval_split), "--eval-every", str(steps)]
            with (output/"brush.log").open("wb") as log:
                print(f"Brush training: {steps} steps, max {resolution} px", flush=True)
                flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
                with subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, env=env,
                                      creationflags=flags) as child:
                    proc = psutil.Process(child.pid)
                    try:
                        while child.poll() is None:
                            try:
                                peak = max(peak, proc.memory_info().rss)
                            except psutil.NoSuchProcess:
                                break
                            time.sleep(.2)
                    except BaseException:
                        child.terminate()
                        raise
                    if child.wait():
                        raise RuntimeError("Brush returned an error. See gaussian/brush.log")
        result = output/f"model_{steps}.ply"
        count = inspect_splats(result)
        log_text = (output/"brush.log").read_text(encoding="utf8", errors="replace")
        evaluation = re.findall(r"Eval iter \d+: PSNR ([\d.]+), ssim (-?[\d.]+)", log_text)
        if evaluation:
            metrics["psnr_db"], metrics["ssim"] = map(float, evaluation[-1])
        final = output/"gaussian-splats.ply"
        write_with_training_view(result, final, job/"sparse"/"0")
        if inspect_splats(final) != count:
            raise ValueError("Adding the initial camera changed the PLY payload")
        result.unlink()
        metrics.update(status="ok", splats=count)
    except Exception as exc:
        metrics["error"] = str(exc)
        raise
    finally:
        metrics.update(seconds=round(time.perf_counter()-start, 2), peak_rss_mib=round(peak/1048576, 1))
        record = json.dumps(metrics, indent=2)
        (output/"benchmark.json").write_text(record+"\n", encoding="utf8")
        print(record, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path)
    parser.add_argument("--brush", type=Path, required=True)
    parser.add_argument("--steps", type=int, default=1000)
    parser.add_argument("--resolution", type=int, default=512)
    parser.add_argument("--max-splats", type=int, default=50000)
    parser.add_argument("--sh-degree", type=int, choices=range(4), default=1)
    parser.add_argument("--eval-split", type=int, default=0,
                        help="Keep every nth registered image for evaluation; 0 uses all photos")
    args = parser.parse_args()
    job = args.job.resolve()
    if job.is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error("Use a job directory outside the Git checkout.")
    if not (1 <= args.steps <= 100000 and 128 <= args.resolution <= 2400 and
            args.max_splats > 0 and (args.eval_split == 0 or args.eval_split >= 2)):
        parser.error("Invalid training options.")
    train(job, args.brush.resolve(strict=True), args.steps, args.resolution,
          args.max_splats, args.sh_degree, args.eval_split)


if __name__ == "__main__":
    main()
