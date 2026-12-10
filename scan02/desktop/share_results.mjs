import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sealResults} from '../shared-result.mjs';

const [destination, ...entries] = process.argv.slice(2);
if (!destination || !entries.length || entries.length % 2 || entries.length > 8) {
    throw Error('Usage: node share_results.mjs OUTPUT_DIR MODEL_PATH DISPLAY_NAME.ply [MODEL_PATH DISPLAY_NAME.ply ...]');
}
const output = resolve(destination);
const repository = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const difference = relative(repository, output);
if (!isAbsolute(difference) && difference !== '..' && !difference.startsWith('..' + sep)) {
    throw Error('Write the bundle and private link outside the Git checkout.');
}

const files = [];
for (let i = 0; i < entries.length; i += 2) {
    files.push({name: entries[i + 1], data: await readFile(entries[i])});
}
const {id, bundle, hash} = await sealResults(files);
await mkdir(output);
await writeFile(join(output, id + '.bin'), bundle, {flag:'wx'});
const url = 'https://korakotkkrt-dev.github.io/object-scan-camera/scan02/results/';
await writeFile(join(output, 'private-link.txt'), url + hash + '\n', {flag:'wx', mode:0o600});
console.log('Encrypted model bundle: ' + id + '.bin');
