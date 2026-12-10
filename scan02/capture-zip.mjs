import {Zip, ZipPassThrough} from './vendor/fflate/browser.js';
import {ZIP_LIMIT} from './config.mjs';

export async function captureZip(frames, onProgress) {
    const entries = frames.map(frame => ({
        name: frame.original ? frame.name.replace(/\.jpg$/, frame.extension) : frame.name,
        photo: frame.original || frame.full || frame.data
    }));
    if (!entries.length) throw Error('ยังไม่มีภาพในชุดนี้');
    if (entries.reduce((total, {photo}) => total + photo.size, 0) > ZIP_LIMIT) {
        throw Error('ชุดภาพเกิน 1 GB ให้โอนต้นฉบับไปยังคอมพิวเตอร์โดยตรง');
    }
    const chunks = [];
    let failure;
    const zip = new Zip((error, data) => {
        if (error) failure = error;
        else chunks.push(data);
    });
    for (const [index, {name, photo}] of entries.entries()) {
        const entry = new ZipPassThrough(name);
        zip.add(entry);
        const reader = photo.stream().getReader();
        try {
            for (;;) {
                const {done, value} = await reader.read();
                if (done) break;
                entry.push(value);
            }
            entry.push(new Uint8Array(0), true);
        } finally {
            reader.releaseLock();
        }
        if (failure) throw failure;
        onProgress?.(index + 1, entries.length);
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    zip.end();
    if (failure) throw failure;
    return new Blob(chunks, {type: 'application/zip'});
}
