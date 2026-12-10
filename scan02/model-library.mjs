const DATABASE = 'slopescan-model-library';
const STORE = 'models';

function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(STORE, {keyPath: 'id', autoIncrement: true});
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function useStore(mode, operation) {
    const database = await openDatabase();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = database.transaction(STORE, mode);
            const request = operation(transaction.objectStore(STORE));
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error || Error('จัดเก็บโมเดลไม่สำเร็จ'));
        });
    } finally {
        database.close();
    }
}

export function saveModel(file, format) {
    if (!file.size) throw Error('ไฟล์โมเดลว่างเปล่า');
    // Save the original bytes. Conversion or reconstruction is unnecessary to open it again.
    const model = {name: file.name, size: file.size, format, savedAt: Date.now(), blob: file};
    return useStore('readwrite', store => store.add(model));
}

export function saveSharedModels(models) {
    return useStore('readwrite', store => {
        let request;
        for (const model of models) request = store.put(model);
        return request;
    });
}

export function listModels() {
    return useStore('readonly', store => store.getAll());
}

export function getModel(id) {
    return useStore('readonly', store => store.get(id));
}

export function deleteModel(id) {
    return useStore('readwrite', store => store.delete(id));
}
