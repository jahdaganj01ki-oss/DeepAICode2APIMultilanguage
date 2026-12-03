const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { prepareGatewayBinary } = require('../out/gateway-binary.js');

test('caches gateway binaries by content without overwriting running versions', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deepai-gateway-'));
  const source = path.join(directory, 'bundled');
  const cache = path.join(directory, 'cache');
  try {
    await writeFile(source, 'gateway v1');
    const firstPath = await prepareGatewayBinary(source, cache, 'deepaicode2api-linux-amd64', 'linux');
    await writeFile(source, 'gateway v2');
    const secondPath = await prepareGatewayBinary(source, cache, 'deepaicode2api-linux-amd64', 'linux');
    const reusedPath = await prepareGatewayBinary(source, cache, 'deepaicode2api-linux-amd64', 'linux');

    assert.notEqual(firstPath, secondPath);
    assert.equal(secondPath, reusedPath);
    assert.equal(await readFile(firstPath, 'utf8'), 'gateway v1');
    assert.equal(await readFile(secondPath, 'utf8'), 'gateway v2');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
