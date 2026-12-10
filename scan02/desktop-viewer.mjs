import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {PLYLoader} from './vendor/three/PLYLoader.js';
import {RELEASE} from './config.mjs';

const headers = new TextDecoder();
const $ = id => document.getElementById(id);

export async function fileFormat(file) {
    if (!file.size) throw Error('ไฟล์โมเดลว่างเปล่า');
    if (/\.(splat|ksplat|spz)$/i.test(file.name)) return file.name.split('.').pop().toLowerCase();
    const prefix = headers.decode(await file.slice(0, 65536).arrayBuffer());
    const end = prefix.indexOf('end_header');
    if (!/^ply\r?\n/.test(prefix) || end < 0) throw Error('กรุณาเลือกไฟล์ PLY, SPLAT, KSPLAT หรือ SPZ ที่เปิดได้');
    const header = prefix.slice(0, end);
    return /property \S+ (scale_0|f_dc_0|packed_position)\r?\n/.test(header) ? 'gaussian' : 'ply';
}

async function trainingView(file) {
    const header = headers.decode(await file.slice(0, 65536).arrayBuffer()).split('end_header')[0];
    const note = header.match(/^comment slopescan_view (.+)$/m)?.[1];
    if (!note) return null;
    try {
        const view = JSON.parse(note);
        return [view.position, view.target, view.up].every(vector =>
            Array.isArray(vector) && vector.length === 3 && vector.every(Number.isFinite)
        ) ? view : null;
    } catch {
        return null;
    }
}

function geometryViewer(root, geometry) {
    geometry.computeBoundingSphere();
    const bounds = geometry.boundingSphere;
    const count = geometry.getAttribute('position')?.count ?? 0;
    if (!count || !Number.isFinite(bounds?.radius)) throw Error('ไม่พบพิกัดสามมิติที่ใช้ได้');
    const renderer = new THREE.WebGLRenderer({antialias: true});
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x102731);
    const radius = Math.max(bounds.radius, 0.001);
    const camera = new THREE.PerspectiveCamera(48, 1, radius / 2000, radius * 200);
    camera.position.copy(bounds.center).add(new THREE.Vector3(0, -0.4, -2.6).multiplyScalar(radius));
    camera.up.set(0, -1, 0);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(bounds.center);
    controls.update();
    const colored = !!geometry.getAttribute('color');
    const material = geometry.index
        ? new THREE.MeshBasicMaterial({vertexColors: colored, side: THREE.DoubleSide})
        : new THREE.PointsMaterial({size: 3, sizeAttenuation: false, vertexColors: colored, color: colored ? 0xffffff : 0x9ce2d0});
    scene.add(geometry.index ? new THREE.Mesh(geometry, material) : new THREE.Points(geometry, material));
    root.append(renderer.domElement);
    const resize = () => {
        const {clientWidth: w, clientHeight: h} = root;
        if (!w || !h) return;
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    controls.addEventListener('change', resize);
    resize();
    return {
        label: `${geometry.index ? 'ผิวสามเหลี่ยม' : 'กลุ่มจุดสามมิติ'} · ${count.toLocaleString()} จุด`,
        dispose() {
            observer.disconnect();
            controls.dispose();
            material.dispose();
            geometry.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
            renderer.domElement.remove();
        }
    };
}

async function gaussianViewer(root, url, format, view) {
    const {Viewer, SceneFormat, SceneRevealMode} =
        await import(`./vendor/gaussian/gaussian-splats-3d.module.js?v=${RELEASE}`);
    const formats = {gaussian: SceneFormat.Ply, splat: SceneFormat.Splat, ksplat: SceneFormat.KSplat, spz: SceneFormat.Spz};
    const viewer = new Viewer({
        rootElement: root, cameraUp: view?.up ?? [0, -1, 0],
        initialCameraPosition: view?.position ?? [0, -0.4, -3.5],
        initialCameraLookAt: view?.target ?? [0,0,0], sharedMemoryForWorkers: false, gpuAcceleratedSort: false,
        sphericalHarmonicsDegree: 2, ignoreDevicePixelRatio: true, sceneRevealMode: SceneRevealMode.Instant
    });
    try {
        await viewer.addSplatScene(url, {format: formats[format], showLoadingUI: false});
        const coordinates = [[], [], []];
        const point = new THREE.Vector3();
        const count = viewer.splatMesh.getSplatCount();
        if (!count) throw Error('ไฟล์ไม่มี Gaussian splat');
        if (view) {
            viewer.start();
            return {label: `Gaussian Splatting · ${count.toLocaleString()} splats`, dispose: () => viewer.dispose()};
        }
        const step = Math.max(1, Math.floor(count / 4096));
        for (let i = 0; i < count; i += step) {
            viewer.splatMesh.getSplatCenter(i, point, true);
            coordinates[0].push(point.x);
            coordinates[1].push(point.y);
            coordinates[2].push(point.z);
        }
        for (const values of coordinates) values.sort((a,b) => a-b);
        const percentile = (values, fraction) => values[Math.floor((values.length-1)*fraction)];
        const target = new THREE.Vector3(...coordinates.map(values => percentile(values, .5)));
        const span = Math.max(0.001, ...coordinates.map(values => percentile(values, .9) - percentile(values, .1)));
        viewer.camera.position.copy(target).add(new THREE.Vector3(0, -.2, -1.4).multiplyScalar(span));
        viewer.camera.near = span / 5000;
        viewer.camera.far = span * 100;
        viewer.camera.updateProjectionMatrix();
        viewer.controls.target.copy(target);
        viewer.controls.update();
        viewer.start();
        return {label: `Gaussian Splatting · ${count.toLocaleString()} splats`, dispose: () => viewer.dispose()};
    } catch (error) {
        await viewer.dispose();
        throw error;
    }
}

export function wireModelDialog(onSave) {
    const view = $('localModel');
    const stage = $('localCanvas');
    const label = $('localStatus');
    const download = $('localDownload');
    const saveButton = $('localSave');
    let active = null;
    let url = null;
    let loading = false;
    let cleanup = Promise.resolve();

    const dispose = async () => {
        const oldViewer = active;
        const oldUrl = url;
        active = null;
        url = null;
        delete stage.dataset.format;
        download.hidden = true;
        download.removeAttribute('href');
        if (saveButton) saveButton.hidden = true;
        try {
            await oldViewer?.dispose();
        } finally {
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            stage.replaceChildren();
        }
    };

    view.addEventListener('close', () => {
        if (!loading && !view.open) cleanup = dispose().catch(console.error);
    });

    return async function openModel(file) {
        if (loading || view.open) return;
        loading = true;
        await cleanup;
        try {
            if (active || url) await dispose();
            view.showModal();
            label.textContent = 'กำลังเปิดโมเดลจากเครื่อง…';
            const format = await fileFormat(file);
            if (!view.open) return;
            url = URL.createObjectURL(file);
            if (format === 'ply') active = geometryViewer(stage, new PLYLoader().parse(await file.arrayBuffer()));
            else active = await gaussianViewer(stage, url, format, format === 'gaussian' ? await trainingView(file) : null);
            if (!view.open) return;
            stage.dataset.format = format;
            label.textContent = `${active.label} · ${file.name}`;
            download.href = url;
            download.download = file.name;
            download.hidden = false;
            if (saveButton && onSave) {
                saveButton.hidden = false;
                saveButton.disabled = false;
                saveButton.textContent = 'เก็บในผลสแกน';
                saveButton.onclick = async () => {
                    saveButton.disabled = true;
                    try {
                        await onSave(file, format);
                        saveButton.textContent = 'เก็บแล้ว';
                    } catch (error) {
                        label.textContent = `บันทึกไม่ได้ · ${error.message}`;
                        saveButton.disabled = false;
                    }
                };
            }
        } catch (error) {
            if (view.open) label.textContent = `เปิดโมเดลไม่ได้ · ${error.message || 'เบราว์เซอร์ไม่รองรับไฟล์นี้'}`;
        } finally {
            if (!view.open || !active) await dispose().catch(console.error);
            loading = false;
        }
    };
}

export function wireDesktop({exportPhotos, frameCount, pause, saveModel}) {
    const panel = $('desktopPanel');
    const fileInput = $('modelFile');
    const openModel = wireModelDialog(saveModel);

    function openPanel() {
        if (panel.open) return;
        pause();
        $('desktopZip').disabled = !frameCount();
        $('desktopStatus').textContent = frameCount() ? `ชุดปัจจุบัน ${frameCount()} ภาพ` : 'เลือกภาพหรือเปิดไฟล์โมเดลจากเครื่อง';
        panel.showModal();
    }
    $('desktopOpen').onclick = openPanel;
    $('desktopZip').onclick = async () => {
        const button = $('desktopZip');
        button.disabled = true;
        try {
            await exportPhotos((done, total) => {
                $('desktopStatus').textContent = `เตรียม ZIP ${done}/${total} ภาพ`;
            });
            $('desktopStatus').textContent = 'ส่งไฟล์ ZIP ไปประมวลผลบนคอมพิวเตอร์ได้แล้ว';
        } catch (error) {
            $('desktopStatus').textContent = error.message;
        } finally {
            button.disabled = !frameCount();
        }
    };
    fileInput.onchange = () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        panel.close();
        void openModel(file);
    };
    $('buildVersion').textContent = RELEASE;
    return openPanel;
}
