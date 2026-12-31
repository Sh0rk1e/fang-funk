const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function makeMockFile(relPath, content) {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
  const name = relPath.split('/').pop();
  return {
    name,
    size: buf.length,
    webkitRelativePath: relPath,
    _relPath: relPath,
    async text() { return buf.toString('utf8'); },
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
  };
}

function loadModLoader() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'modloader.js'), 'utf8');
  const sandbox = {
    window: {
      FangAudio: {
        stemMap: new Map(),
        bufferMap: new Map(),
        async decodeAudioBuffer() { return null; },
      },
      FangCharacters: {},
      FangFNF: {},
    },
    document: {
      documentElement: { dataset: {} },
      createElement: () => ({ getContext: () => null }),
    },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Blob,
    console,
    fetch: async () => ({ ok: false }),
    DOMParser: class { parseFromString() { return { querySelectorAll: () => [] }; } },
    Image: class { set src(_) {} },
  };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.FangModLoader;
}

test('discovers a minimal PsychEngine mod with chart, pack.json, and week', async () => {
  const loader = loadModLoader();
  const files = [
    makeMockFile('TestPsych/pack.json', JSON.stringify({ name: 'Test Psych', description: 'Minimal mod', color: [255, 100, 50] })),
    makeMockFile('TestPsych/weeks/testweek.json', JSON.stringify({ storyName: 'Test Week', songs: [['MySong', 'dad', [120, 120, 255]]] })),
    makeMockFile('TestPsych/data/mysong/mysong-hard.json', JSON.stringify({
      song: {
        song: 'MySong',
        bpm: 140,
        speed: 2.2,
        stage: 'stage',
        player1: 'bf',
        player2: 'dad',
        notes: [{ mustHitSection: true, sectionNotes: [[0, 0, 0], [500, 1, 0]] }],
      },
    })),
    makeMockFile('TestPsych/data/mysong/script.lua', 'function onCreate() end'),
  ];

  const packs = await loader.scanModsFromFiles(files);
  assert.equal(packs.length, 1);
  assert.equal(packs[0].modName, 'TEST PSYCH');
  assert.equal(packs[0].songs.length, 1);
  assert.equal(packs[0].songs[0].title, 'MYSONG');
});

test('discovers a minimal Codename Engine mod inside a bracketed [Demo] wrapper folder', async () => {
  const loader = loadModLoader();
  const files = [
    makeMockFile('MyMod [Demo]/mods/SubMod/songs/cool-track/meta.json', JSON.stringify({ displayName: 'Cool Track', bpm: 128 })),
    makeMockFile('MyMod [Demo]/mods/SubMod/songs/cool-track/charts/hard.json', JSON.stringify({
      codenameChart: true,
      scrollSpeed: 2.5,
      stage: 'stage',
      strumLines: [
        { type: 0, characters: ['dad'], notes: [{ id: 0, time: 0, sLen: 0 }] },
        { type: 1, characters: ['bf'], notes: [{ id: 1, time: 500, sLen: 0 }] },
      ],
      events: [],
    })),
    makeMockFile('MyMod [Demo]/mods/SubMod/songs/cool-track/scripts/events.hx', 'function create() {}'),
  ];

  const packs = await loader.scanModsFromFiles(files);
  assert.equal(packs.length, 1);
  assert.equal(packs[0].songs.length, 1);
  assert.match(packs[0].songs[0].title, /cool.?track/i);
});
