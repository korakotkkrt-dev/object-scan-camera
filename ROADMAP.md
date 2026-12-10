# SlopeScan 3D roadmap

Goal: build an actual Gaussian Splatting model from overlapping real photographs, view it in 3D, and export a model that can be reopened. Splat visualization is not engineering-grade geometry by itself.

## Checkpoint — 2026-12-10 (Asia/Bangkok)

- Baseline main: 7a6f4b7a3d16ba47e3f919bf6b93b88bfb7832ea (v1.0 Preview). No root or scan02 roadmap was found and no open PR appeared at intake.
- Phase 1–2 code exists in the preview. This checkpoint does not certify camera, persistence, ZIP, iPhone Safari, or any real reconstruction. No push workflow run was returned for that SHA.
- Initial source smoke check: inline JavaScript parses; all 14 directly referenced DOM IDs exist and no duplicate IDs were found. This does not run browser flows. Import currently stores selected files as-is without an explicit decode/validation step; include a mislabeled non-image in the runtime baseline and confirm actual behavior before fixing.
- Next: test desktop and phone-width project creation, original-image import, persistence/reload, remove and ZIP checks. Test actual iPhone/Safari and camera hardware separately if available; emulation is not a device pass. Fix in a work branch before expanding scope.

## Stages and gates

1. **Capture and project baseline.** Check mobile/desktop navigation, capture or file picker paths, multiple-image import at original dimensions, persistence and ZIP contents. Verify existing site remains usable. Include at least one invalid-file and reload test.
2. **Capture quality.** Add clear feedback on blur, duplicates, overlap/insufficient coverage and how to retake. Keep originals independent from reduced analysis images. Test on a shareable photo fixture and keep private photos out of the public repository.
3. **Recover camera poses.** Start by comparing COLMAP with viable alternatives on a licensed real dataset; record registered cameras, failures, reproducibility and CPU/GPU needs. Choose the tool only after checking license terms and results.
4. **Train actual splats.** Compare suitable open-source engines by licensing, supported runtime, memory, training time, export interoperability and quality. Establish a repeatable real-photo path using available resources, not a paid service or a point cloud renamed as splats. Validate both a small reference fixture and a representative field dataset where accessible.
5. **Viewer and export.** Open the trained model in the web viewer, orbit/pan/zoom, export the documented format and reopen it independently. Record fixture provenance, versions, settings, test environment (physical mobile vs emulation), runtime, and path to evidence. Make capture, processing and viewing separable so a different engine can be substituted.
6. **Follow-on beyond this milestone.** Calibrated point cloud/mesh, engineering measurements/sections and optional WebGPU processing stay separate; do not advertise survey accuracy without control and validation.

## Working agreement

Use isolated work branches; check existing jobs and PRs before starting a new one. After each iteration record commit/PR, observed results, known limitations and next step. No paid services or extra credits without authorization. Do not merge untested changes into main. If quota or suitable compute is unavailable, checkpoint and resume when available. The requested milestone is complete only after real photographs → trained splats → interactive viewing → export/reopen all pass.
