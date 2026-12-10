import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {unzipSync} from '../vendor/fflate/browser.js';
import {RELEASE,CAPTURE_LIMIT,BROWSER_LIMIT,browserPreviewAllowed} from '../config.mjs';
import {captureZip} from '../capture-zip.mjs';

test('desktop capture and browser preview have distinct limits', () => {
    assert.equal(CAPTURE_LIMIT,200);
    assert.equal(browserPreviewAllowed(7,false),false);
    assert.equal(browserPreviewAllowed(8,false),true);
    assert.equal(browserPreviewAllowed(BROWSER_LIMIT,false),true);
    assert.equal(browserPreviewAllowed(BROWSER_LIMIT+1,false),false);
    assert.equal(browserPreviewAllowed(8,true),false);
});

test('HTML launch assets use the current release', async () => {
    const html = await readFile(new URL('../index.html',import.meta.url),'utf8');
    for (const asset of ['app.mjs','config.mjs','style.css','pipeline.mjs','viewer.mjs','desktop-viewer.mjs','capture-zip.mjs','model-library.mjs','stereo.mjs']) {
        assert.ok(html.includes(`${asset}?v=${RELEASE}`),asset);
    }
    assert.ok(html.includes(`0 / ${CAPTURE_LIMIT} ภาพ`));
    assert.ok(html.includes('href="./results/"'));
    const results = await readFile(new URL('../results/index.html',import.meta.url),'utf8');
    for (const asset of ['results.mjs','style.css','desktop-viewer.mjs','model-library.mjs','shared-result.mjs']) {
        assert.ok(results.includes(`${asset}?v=${RELEASE}`),asset);
    }
});

test('capture ZIP preserves original file bytes and detected extension', async () => {
    const photos = [
        {name:'f00001.jpg', extension:'.png', original:new Blob([new Uint8Array([4,5])])},
        {name:'f00002.jpg', full:new Blob([new Uint8Array([6,7,8])])}
    ];
    const progress = [];
    const blob = await captureZip(photos,(done,total)=>progress.push([done,total]));
    const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    assert.deepEqual([...zip['f00001.png']],[4,5]);
    assert.deepEqual([...zip['f00002.jpg']],[6,7,8]);
    assert.deepEqual(progress,[[1,2],[2,2]]);
});
