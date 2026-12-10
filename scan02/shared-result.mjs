const ID = /^[a-f0-9]{32}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_HEADER = 4096;
export const MAX_SHARED_BYTES = 32 * 1024 ** 2;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', {fatal: true});

function validFileName(name) {
    return typeof name === 'string' && name.length <= 160 &&
        !/[\\/\u0000-\u001f]/.test(name) && /\.(ply|splat|ksplat|spz)$/i.test(name);
}

function base64URL(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function additionalData(id) {
    return textEncoder.encode('SlopeScan sealed results v1:' + id);
}

export function parseResultLink(hash) {
    const match = /^#result=([a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/.exec(hash);
    return match ? {id: match[1], key: match[2]} : null;
}

export async function sealResults(files) {
    if (!files.length || files.length > 4) throw Error('Select one to four model files.');
    const manifest = files.map(({name, data}) => ({name, size: data.byteLength}));
    if (manifest.some(({name, size}) => !validFileName(name) || !size)) throw Error('Invalid model name or empty model.');
    const header = textEncoder.encode(JSON.stringify(manifest));
    const dataSize = files.reduce((sum, {data}) => sum + data.byteLength, 0);
    const size = 4 + header.length + dataSize;
    if (header.length > MAX_HEADER || size + IV_BYTES + TAG_BYTES > MAX_SHARED_BYTES) {
        throw Error('Result bundle exceeds 32 MiB.');
    }
    const payload = new Uint8Array(size);
    new DataView(payload.buffer).setUint32(0, header.length);
    payload.set(header, 4);
    let offset = 4 + header.length;
    for (const {data} of files) {
        payload.set(data, offset);
        offset += data.byteLength;
    }

    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        value => value.toString(16).padStart(2, '0')).join('');
    const rawKey = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await crypto.subtle.importKey('raw', rawKey, {name:'AES-GCM'}, false, ['encrypt']);
    const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:additionalData(id)}, key, payload);
    const bundle = new Uint8Array(IV_BYTES + cipher.byteLength);
    bundle.set(iv);
    bundle.set(new Uint8Array(cipher), IV_BYTES);
    return {id, bundle, hash: '#result=' + id + '.' + base64URL(rawKey)};
}

export async function unlockResults(bundle, token) {
    if (!ID.test(token.id) || !KEY.test(token.key)) throw Error('Invalid result link.');
    if (bundle.byteLength < IV_BYTES + TAG_BYTES + 4 || bundle.byteLength > MAX_SHARED_BYTES) throw Error('Invalid result bundle.');
    const keyBytes = Uint8Array.from(atob(token.key.replaceAll('-', '+').replaceAll('_', '/') + '='),
        character => character.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', keyBytes, {name:'AES-GCM'}, false, ['decrypt']);
    const payload = await crypto.subtle.decrypt({
        name:'AES-GCM', iv:bundle.subarray(0, IV_BYTES), additionalData:additionalData(token.id)
    }, key, bundle.subarray(IV_BYTES));
    const headerLength = new DataView(payload).getUint32(0);
    if (!headerLength || headerLength > MAX_HEADER || 4 + headerLength >= payload.byteLength) throw Error('Invalid result header.');
    const manifest = JSON.parse(textDecoder.decode(new Uint8Array(payload, 4, headerLength)));
    if (!Array.isArray(manifest) || !manifest.length || manifest.length > 4) throw Error('Invalid result manifest.');
    let offset = 4 + headerLength;
    const files = manifest.map(({name, size}) => {
        if (!validFileName(name) || !Number.isSafeInteger(size) || size < 1 || offset + size > payload.byteLength) {
            throw Error('Invalid model in result bundle.');
        }
        const data = new Uint8Array(payload, offset, size);
        offset += size;
        return {name, data};
    });
    if (offset !== payload.byteLength) throw Error('Unexpected result bundle length.');
    return files;
}
