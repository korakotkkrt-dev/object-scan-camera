import {fileFormat, wireModelDialog} from '../desktop-viewer.mjs';
import {deleteModel, getModel, listModels, saveModel} from '../model-library.mjs';

const $ = id => document.getElementById(id);
const list = $('modelList');
const status = $('libraryStatus');
const picker = $('modelFiles');
const addButton = $('importModels');
const openModel = wireModelDialog();
const dateFormat = new Intl.DateTimeFormat('th-TH', {dateStyle: 'medium', timeStyle: 'short'});
const numberFormat = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});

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
            const saved = await getModel(model.id);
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
            await deleteModel(model.id);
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
    try {
        const models = await listModels();
        list.replaceChildren(...models.reverse().map(modelRow));
        $('libraryEmpty').hidden = models.length > 0;
        status.textContent = message;
    } catch (error) {
        status.textContent = `อ่านผลสแกนไม่ได้ · ${error.message}`;
    }
}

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

window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
void refresh();
