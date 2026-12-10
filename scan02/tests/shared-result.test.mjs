import assert from 'node:assert/strict';
import test from 'node:test';
import {parseResultLink, sealResults, unlockResults} from '../shared-result.mjs';

test('a shared result retains original files without revealing their names', async () => {
    const files = [
        {name:'เทคโนภูเก็ต - Gaussian.ply', data:Uint8Array.of(1,2,3,4)},
        {name:'Point cloud.ply', data:Uint8Array.of(255,254,0)}
    ];
    const {id, hash, bundle} = await sealResults(files);
    const token = parseResultLink(hash);
    assert.equal(token.id,id);
    assert.ok(!new TextDecoder().decode(bundle).includes(files[0].name));
    assert.deepEqual(await unlockResults(bundle,token),files);
    assert.equal(parseResultLink('#result=../key'),null);
});

test('an incorrect key, tampered bytes or different result ID cannot decrypt', async () => {
    const {hash,bundle} = await sealResults([{name:'result.ply',data:Uint8Array.of(11)}]);
    const token = parseResultLink(hash);
    const wrongKey = (token.key.startsWith('A') ? 'B' : 'A') + token.key.slice(1);
    await assert.rejects(unlockResults(bundle,{...token,key:wrongKey}));
    const otherId = (token.id.startsWith('0') ? '1' : '0') + token.id.slice(1);
    await assert.rejects(unlockResults(bundle,{...token,id:otherId}));
    const changed = bundle.slice();
    changed[changed.length - 1] ^= 1;
    await assert.rejects(unlockResults(changed,token));
    await assert.rejects(sealResults([{name:'../result.ply',data:Uint8Array.of(9)}]));
});
