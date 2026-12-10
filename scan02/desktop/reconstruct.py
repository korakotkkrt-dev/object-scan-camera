"""Local Structure-from-Motion runner. Source photos stay on the workstation."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path, PurePosixPath
import sqlite3
import threading
import time
from zipfile import ZipFile

from PIL import Image, ImageOps
import numpy as np
import psutil
import pycolmap as colmap

EXTENSIONS = {".jpg", ".jpeg", ".png"}
MAX_PHOTOS = 200


def selected(items, count, sample):
    if sample == "spread" and len(items) > count:
        return [items[i] for i in np.linspace(0, len(items)-1, count, dtype=int)]
    return items[:count]


def photo_stream(path, count, sample):
    if path.is_dir():
        files = [p for p in path.iterdir() if p.is_file() and p.suffix.lower() in EXTENSIONS]
        for p in selected(sorted(files, key=lambda x: x.name.casefold()), count, sample):
            yield p.name, p.open("rb")
    else:
        with ZipFile(path) as archive:
            entries = [x for x in archive.infolist() if not x.is_dir()
                       and PurePosixPath(x.filename).suffix.lower() in EXTENSIONS]
            if len(entries) > MAX_PHOTOS or sum(x.file_size for x in entries) > 2_000_000_000:
                raise ValueError("ZIP exceeds the desktop capture limits.")
            for entry in selected(sorted(entries, key=lambda x: x.filename.casefold()), count, sample):
                yield PurePosixPath(entry.filename).name, archive.open(entry)


def prepare(source, destination, limit, size, sample):
    destination.mkdir()
    records = []
    for i, (name, stream) in enumerate(photo_stream(source, limit, sample)):
        with stream:
            with Image.open(stream) as original:
                exif = original.getexif()
                lens = exif.get_ifd(34665)
                safe_exif = Image.Exif()
                for tag in (271, 272):
                    if tag in exif:
                        safe_exif[tag] = exif[tag]
                safe_lens = {tag: lens[tag] for tag in (37386, 41989) if tag in lens}
                if safe_lens:
                    safe_exif[34665] = safe_lens
                image = ImageOps.exif_transpose(original).convert("RGB")
                photo_size = image.size
                image.thumbnail((size, size), Image.Resampling.LANCZOS)
                gray = image.convert("L")
                gray.thumbnail((480, 480))
                p = np.asarray(gray, dtype=np.float32)
                laplacian = (4*p[1:-1, 1:-1]-p[:-2, 1:-1]-p[2:, 1:-1]-p[1:-1, :-2]-p[1:-1, 2:])
                filename = f"{i+1:04d}.jpg"
                image.save(destination / filename, quality=92, exif=safe_exif)
                records.append(dict(id=filename, original=name, width=photo_size[0], height=photo_size[1],
                                    staged_width=image.width, staged_height=image.height,
                                    gps_present=bool(exif.get_ifd(34853)), orientation=exif.get(274, 1),
                                    camera=exif.get(272), focal_35mm=lens.get(41989),
                                    sharpness=float(laplacian.var()) if laplacian.size else None))
    if len(records) < 8:
        raise ValueError(f"Need at least eight photos. Only {len(records)} were readable.")
    return records


@contextmanager
def measure(name, metrics):
    process = psutil.Process()
    stop = threading.Event()
    maximum = [process.memory_info().rss]
    start = time.perf_counter()
    def sample():
        while not stop.wait(.15):
            maximum[0] = max(maximum[0], process.memory_info().rss)
    monitor = threading.Thread(target=sample, daemon=True)
    monitor.start()
    print(f"[{name}]", flush=True)
    try:
        yield
    finally:
        stop.set()
        monitor.join()
        metrics[name] = {"seconds": round(time.perf_counter()-start, 2),
                         "peak_rss_mib": round(maximum[0]/1048576, 1)}


def graph_stats(database):
    with sqlite3.connect(database) as db:
        rows = db.execute("SELECT pair_id, rows FROM two_view_geometries WHERE rows >= 15").fetchall()
        names = dict(db.execute("SELECT image_id, name FROM images"))
    adjacent = [count for pair, count in rows for a, b in (divmod(pair, 2147483647),)
                if abs(int(Path(names[a]).stem)-int(Path(names[b]).stem)) == 1]
    return dict(verified_pairs=len(rows), verified_consecutive_pairs=len(adjacent),
                median_consecutive_inliers=float(np.median(adjacent)) if adjacent else None)


def usable(model):
    return model.num_reg_images() >= 3 and model.num_points3D() >= 30


def run(source, job, count, size, threads, mapper, sample):
    if job.exists():
        raise ValueError("Choose a new output directory.")
    job.mkdir(parents=True)
    images, database, models = job/"images", job/"database.db", job/"models"
    models.mkdir()
    results = dict(engine=f"PyCOLMAP {colmap.__version__}", requested=count, status="running",
                   sample=sample, mapper=mapper,
                   stages={}, vram_mib=None, units="relative")
    try:
        with measure("prepare", results["stages"]):
            records = prepare(source, images, count, size, sample)
            results["images"] = len(records)
            (job/"photo-audit.json").write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf8")
        extraction = colmap.FeatureExtractionOptions(max_image_size=size, num_threads=threads)
        extraction.sift.first_octave = 0
        extraction.sift.max_num_features = 2400
        with measure("features", results["stages"]):
            colmap.extract_features(database, images, extraction_options=extraction, device=colmap.Device.cpu)
        matching = colmap.FeatureMatchingOptions(num_threads=threads, max_num_matches=2400)
        with measure("matching", results["stages"]):
            if len(records) <= 12:
                colmap.match_exhaustive(database, matching_options=matching, device=colmap.Device.cpu)
            else:
                colmap.match_sequential(database, matching_options=matching, device=colmap.Device.cpu,
                                        pairing_options=colmap.SequentialPairingOptions(overlap=8, num_threads=threads))
        results.update(graph_stats(database))
        candidates = []
        if mapper != "global":
            mapping = colmap.IncrementalPipelineOptions(num_threads=threads, ba_use_gpu=False, random_seed=42)
            with measure("mapping", results["stages"]):
                maps = colmap.incremental_mapping(database, images, models, options=mapping)
            candidates.extend((r, "incremental") for r in maps.values())
            if not any(usable(r) for r in maps.values()):
                retry_models = job/"models-low-parallax"
                retry_models.mkdir()
                mapping.mapper.init_min_tri_angle = 6
                mapping.mapper.init_min_num_inliers = 70
                mapping.min_model_size = 6
                with measure("mapping_low_parallax", results["stages"]):
                    maps = colmap.incremental_mapping(database, images, retry_models, options=mapping)
                candidates.extend((r, "incremental (6 degrees and 70 inliers)") for r in maps.values())
        best_registration = max((r.num_reg_images() for r, _ in candidates if usable(r)), default=0)
        if mapper == "global" or (mapper == "auto" and len(records) >= 12 and best_registration < .6*len(records)):
            global_models = job/"models-global"
            global_models.mkdir()
            positioning = colmap.GlobalPipelineOptions(num_threads=threads, random_seed=42)
            positioning.mapper.global_positioning.use_gpu = False
            positioning.mapper.bundle_adjustment.ceres.use_gpu = False
            try:
                with measure("mapping_global", results["stages"]):
                    maps = colmap.global_mapping(database, images, global_models, options=positioning)
                candidates.extend((r, "global") for r in maps.values())
            except RuntimeError as error:
                results["global_error"] = str(error)
                if not best_registration:
                    raise
        choices = sorted(candidates, key=lambda x: (x[0].num_reg_images(), x[0].num_points3D()), reverse=True)
        results["components"] = [{"method": method, "registered": r.num_reg_images(), "points": r.num_points3D()}
                                 for r, method in choices]
        best = next(((r, method) for r, method in choices if usable(r)), None)
        if best is None:
            raise RuntimeError("No usable camera component or 3D point cloud. Check the overlap audit.")
        model, method = best
        sparse = job/"sparse"/"0"
        sparse.mkdir(parents=True)
        model.update_point_3d_errors()
        mean_error = float(model.compute_mean_reprojection_error())
        if not np.isfinite(mean_error):
            raise ValueError("The selected component has an invalid reprojection error.")
        model.write(sparse)
        model.export_PLY(job/"point-cloud.ply")
        results.update(status="ok", selected_method=method, registered=model.num_reg_images(), points=model.num_points3D(),
                       registration_fraction=round(model.num_reg_images()/len(records), 4),
                       coverage="partial" if model.num_reg_images() < .6*len(records) else "review",
                       mean_reprojection_px=mean_error)
    except Exception as exc:
        results.update(status="failed", error=f"{type(exc).__name__}: {exc}")
        raise
    finally:
        content = json.dumps(results, ensure_ascii=False, indent=2, allow_nan=False)
        (job/"benchmark.json").write_text(content+"\n", encoding="utf8")
        print(content, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Local image directory or capture ZIP")
    parser.add_argument("output", type=Path, help="New job directory outside the Git checkout")
    parser.add_argument("--count", type=int, default=MAX_PHOTOS)
    parser.add_argument("--size", type=int, default=960)
    parser.add_argument("--threads", type=int, default=3)
    parser.add_argument("--mapper", choices=("auto", "incremental", "global"), default="auto")
    parser.add_argument("--sample", choices=("first", "spread"), default="first")
    args = parser.parse_args()
    if not 8 <= args.count <= MAX_PHOTOS or not 480 <= args.size <= 2400 or not 1 <= args.threads <= 16:
        parser.error("Expected 8–200 photos, size 480–2400 px and 1–16 threads.")
    output = args.output.resolve()
    if output.is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error("Use a job directory outside the Git checkout.")
    run(args.input.resolve(), output, args.count, args.size, args.threads, args.mapper, args.sample)


if __name__ == "__main__":
    main()
