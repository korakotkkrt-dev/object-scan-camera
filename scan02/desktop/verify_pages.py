"""Check the production Pages build against files in this checkout."""
import argparse
from hashlib import sha256
from pathlib import Path
import re
import time
from urllib.request import Request, urlopen

PAGES_URL = "https://korakotkkrt-dev.github.io/object-scan-camera/"
ROOT = Path(__file__).resolve().parents[2]
FILES = ("index.html", "scan02/index.html", "scan02/config.mjs", "scan02/app.mjs", "scan02/viewer.mjs",
         "scan02/style.css", "scan02/pipeline.mjs", "scan02/desktop-viewer.mjs",
         "scan02/capture-zip.mjs", "scan02/matching-worker.mjs", "scan02/dense-worker.mjs",
         "scan02/model-library.mjs", "scan02/stereo.mjs", "scan02/results/index.html", "scan02/results/results.mjs",
         "scan02/results/published/phuket-techno-r6/gaussian-splats.ply",
         "scan02/results/published/phuket-techno-r6/point-cloud.ply",
         "scan02/shared-result.mjs",
         "scan02/vendor/three/PLYLoader.js", "scan02/vendor/gaussian/gaussian-splats-3d.module.js")


def verify(base):
    config = (ROOT/"scan02"/"config.mjs").read_text(encoding="utf8")
    build = re.search(r"RELEASE = '([^']+)'", config)[1]
    salt = time.time_ns()
    mismatches = []
    for name in FILES:
        route = name.removesuffix("index.html") if name.endswith("index.html") else name
        request = Request(f"{base}{route}?release={build}&check={salt}",
                          headers={"Cache-Control": "no-cache", "User-Agent": "SlopeScan-release-check"})
        with urlopen(request, timeout=15) as response:
            served = response.read()
        expected = (ROOT/name).read_bytes()
        if not name.endswith(".ply"):
            expected = expected.replace(b"\r\n", b"\n")
            served = served.replace(b"\r\n", b"\n")
        digest = sha256(served).hexdigest()
        same = digest == sha256(expected).hexdigest()
        print(f"{'OK' if same else 'MISMATCH'} {name} {digest[:16]}")
        if not same:
            mismatches.append(name)
    if mismatches:
        raise SystemExit(f"Pages has not served build {build} for all files.")
    print(f"Pages serves build {build}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=PAGES_URL)
    verify(parser.parse_args().url.rstrip("/")+"/")
