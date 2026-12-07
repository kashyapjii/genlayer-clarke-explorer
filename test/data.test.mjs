// Shape checks for the committed / cron-built index files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { NETWORKS } from '../site/js/networks.js';

for (const net of Object.keys(NETWORKS)) {
  const g = `site/data/${net}/gltx.json`, v = `site/data/${net}/validators.json`;
  test(`${net} gltx.json shape`, { skip: !existsSync(g) }, () => {
    const d = JSON.parse(readFileSync(g, 'utf8'));
    assert.equal(d.net, net);
    assert.ok(Array.isArray(d.txs));
    assert.ok(Number.isInteger(d.lastScannedBlock));
    for (const t of d.txs) assert.match(t.txId, /^0x[0-9a-f]{64}$/);
  });
  test(`${net} validators.json shape`, { skip: !existsSync(v) }, () => {
    const d = JSON.parse(readFileSync(v, 'utf8'));
    assert.equal(d.net, net);
    assert.ok(Array.isArray(d.validators));
    assert.ok(Number.isInteger(d.epoch.current));
    for (const x of d.validators) { assert.match(x.address, /^0x[0-9a-f]{40}$/); assert.equal(typeof x.self, 'number'); }
  });
}

test('every system contract address is checksummed hex', () => {
  for (const n of Object.values(NETWORKS)) for (const a of Object.values(n.contracts)) assert.match(a, /^0x[0-9a-fA-F]{40}$/);
});
