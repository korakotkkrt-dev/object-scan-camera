import {fileFormat, wireModelDialog} from '../desktop-viewer.mjs';
import {deleteModel, getModel, listModels, saveModel, saveSharedModels} from '../model-library.mjs';
import {MAX_SHARED_BYTES, parseResultLink, unlockResults} from '../shared-result.mjs';

const $ = id => document.getElementById(id);
const list = $('modelList');
const status = $('libraryStatus');
const picker = $('modelFiles');
const addButton = $('importModels');
const packageInput = $('resultPackage');
const packageButton = $('chooseResultPackage');
const openModel = wireModelDialog();
const dateFormat = new Intl.DateTimeFormat('th-TH', {dateStyle: 'medium', timeStyle: 'short'});
const numberFormat = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});
const temporaryModels = new Map();
let openingLink = false;

const publishedButtons = document.querySelectorAll('[data-published-model]');
for (const button of publishedButtons) {
    button.onclick = async () => {
        const progress = $('publishedStatus');
        for (const option of publishedButtons) option.disabled = true;
        progress.textContent = 'กำลังโหลดโมเดล…';
        try {
            const response = await fetch(button.dataset.publishedModel, {credentials:'omit'});
            if (!response.ok) throw Error('โหลดโมเดลไม่ได้ กรุณาลองอีกครั้ง');
            const fileName = button.dataset.publishedModel.split('/').at(-1);
            const file = new File([await response.blob()], fileName, {type:'application/octet-stream'});
            progress.textContent = '';
            await openModel(file);
        } catch (error) {
            progress.textContent = error.message;
        } finally {
            for (const option of publishedButtons) option.disabled = false;
        }
    };
}

function formatSize(bytes) {
    if (bytes < 1024 ** 2) return `${numberFormat.format(bytes / 1024)} KB`;
    return `${numberFormat.format(bytes / 1024 ** 2)} MB`;
}

function modelRow(model) {
    const row = document.createElement('li');
    const info = document.createElement('div');
    const title = document.createElement('h2');
    const metadata = document.createElement('p');
    title.textContent = model.name;
    const type = model.format === 'ply' ? 'PLY' : 'Gaussian Splatting';
    metadata.textContent = `${type} · ${formatSize(model.size)} · ${dateFormat.format(model.savedAt)}`;
    info.append(title, metadata);

    const actions = document.createElement('div');
    actions.className = 'library-actions';
    const view = document.createElement('button');
    view.textContent = 'เปิดดู 3 มิติ';
    view.setAttribute('aria-label', `เปิดดู 3 มิติ ${model.name}`);
    view.onclick = async () => {
        try {
            const saved = temporaryModels.get(model.id) || await getModel(model.id);
            if (!saved) throw Error('ไม่พบไฟล์ในผลสแกนแล้ว');
            await openModel(new File([saved.blob], saved.name, {type: saved.blob.type}));
        } catch (error) {
            status.textContent = error.message;
        }
    };
    const remove = document.createElement('button');
    remove.className = 'secondary';
    remove.textContent = 'นำออก';
    remove.setAttribute('aria-label', `นำ ${model.name} ออกจากผลสแกน`);
    remove.onclick = async () => {
        if (!confirm(`นำ “${model.name}” ออกจากผลสแกนในเบราว์เซอร์นี้หรือไม่?`)) return;
        remove.disabled = true;
        try {
            if (!temporaryModels.delete(model.id)) await deleteModel(model.id);
            await refresh('นำไฟล์ออกจากผลสแกนแล้ว');
        } catch (error) {
            status.textContent = `นำไฟล์ออกไม่ได้ · ${error.message}`;
            remove.disabled = false;
        }
    };
    actions.append(view, remove);
    row.append(info, actions);
    return row;
}

async function refresh(message = '') {
    const modelsById = new Map(temporaryModels);
    try {
        for (const model of await listModels()) modelsById.set(model.id, model);
    } catch (error) {
        if (!message) message = `อ่านผลสแกนไม่ได้ · ${error.message}`;
    }
    const models = [...modelsById.values()].sort((a,b) => b.savedAt - a.savedAt);
    list.replaceChildren(...models.map(modelRow));
    $('libraryEmpty').hidden = models.length > 0 || !$('sharedImport').hidden;
    status.textContent = message;
}

async function openResultPackage(file, fragment, token) {
    openingLink = true;
    addButton.disabled = true;
    packageButton.disabled = true;
    status.textContent = 'กำลังเปิดไฟล์ชุดผล…';
    try {
        if (file.size > MAX_SHARED_BYTES) throw Error('Result file too large');
        const files = await unlockResults(new Uint8Array(await file.arrayBuffer()), token);
        const savedAt = Date.now();
        const models = await Promise.all(files.map(async ({name,data}, index) => {
            const blob = new File([data], name, {type: 'application/octet-stream'});
            return {id: 'shared:' + token.id + ':' + index, name, size: blob.size, savedAt, blob,
                    format: await fileFormat(blob)};
        }));
        try {
            await saveSharedModels(models);
            for (const model of models) temporaryModels.delete(model.id);
            if (location.hash === fragment) history.replaceState(history.state, '', location.pathname + location.search);
            $('sharedImport').hidden = !parseResultLink(location.hash);
        } catch {
            for (const model of models) temporaryModels.set(model.id, model);
            return refresh('เปิดผลสแกนแล้ว เบราว์เซอร์นี้เก็บไฟล์ไว้ถาวรไม่ได้ ให้ใช้ลิงก์เดิมเมื่อจะเปิดครั้งถัดไป');
        }
        return refresh(`เปิดผลสแกนแล้ว ${models.length} โมเดล`);
    } catch {
        return refresh('เปิดชุดผลไม่ได้ กรุณาใช้ไฟล์ที่ตรงกับลิงก์ต้นฉบับ');
    } finally {
        addButton.disabled = false;
        packageButton.disabled = false;
        openingLink = false;
    }
}

function showResultImport() {
    if (openingLink) return;
    $('sharedImport').hidden = !parseResultLink(location.hash);
    if ($('sharedImport').hidden && location.hash.startsWith('#result=')) {
        return refresh('ลิงก์ผลสแกนไม่ครบ กรุณาเปิดจากลิงก์ต้นฉบับอีกครั้ง');
    }
    return refresh();
}

packageButton.onclick = () => packageInput.click();
packageInput.onchange = () => {
    const [file] = packageInput.files;
    packageInput.value = '';
    const fragment = location.hash;
    const token = parseResultLink(fragment);
    if (file && token && !openingLink) void openResultPackage(file, fragment, token);
};
addButton.onclick = () => picker.click();
picker.onchange = async () => {
    const files = Array.from(picker.files);
    picker.value = '';
    if (!files.length || addButton.disabled) return;
    addButton.disabled = true;
    status.textContent = 'กำลังบันทึกไฟล์ลงเบราว์เซอร์…';
    let count = 0;
    const failures = [];
    try {
        for (const file of files) {
            try {
                const format = await fileFormat(file);
                await saveModel(file, format);
                count++;
            } catch (error) {
                failures.push(`${file.name} (${error.message})`);
            }
        }
        const summary = [
            count ? `บันทึกแล้ว ${count} ไฟล์` : '',
            failures.length ? `บันทึกไม่ได้ ${failures.join(', ')}` : ''
        ].filter(Boolean).join(' · ');
        await refresh(summary);
    } finally {
        addButton.disabled = false;
    }
};

window.addEventListener('pageshow', event => { if (event.persisted) void showResultImport(); });
window.addEventListener('hashchange', () => { void showResultImport(); });
void showResultImport();
