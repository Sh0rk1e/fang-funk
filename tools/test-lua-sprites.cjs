const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../src/game.js');

function setup() {
  let host, resolveImage, resolveAtlas;
  const image = new Promise(resolve => { resolveImage = resolve; });
  const atlas = new Promise(resolve => { resolveAtlas = resolve; });
  global.FangLua = class {
    constructor(h) { host = h; }
    loadScript() {}
    call() {}
  };
  global.DOMParser = class {
    parseFromString() {
      return { querySelectorAll: () => [0, 1, 2].map(i => ({
        getAttribute: key => ({
          name: 'idle' + i, width: '20', height: '30',
          frameWidth: '40', frameHeight: '50', x: String(i * 20), y: '0',
        })[key] ?? null,
      })) };
    }
  };
  const game = Object.create(FangGame.prototype);
  game.luaSprites = new Map();
  game.luaTexts = new Map();
  game.charProps = {};
  game.luaRuntimes = [];
  game.song = { modAssets: {
    luaScripts: [{ code: '', name: 'test' }],
    loadImage: () => image,
    loadAnimatedSprite: () => atlas,
  } };
  game._initModLua();
  return { game, call: (name, ...args) => host.callApi(name, args), resolveImage, resolveAtlas };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('sizes a static sprite before its image loads', async () => {
  const { game, call, resolveImage } = setup();
  call('makeLuaSprite', 's', 'asset');
  call('setGraphicSize', 's', 100, 0);
  game._setLuaProp('s.scale.y', 3);
  resolveImage({ width: 200, height: 80 });
  await settle();
  assert.equal(game.luaSprites.get('s').scaleX, 0.5);
  assert.equal(game.luaSprites.get('s').scaleY, 3);
  call('setGraphicSize', 's', 50, 40);
  assert.equal(game.luaSprites.get('s').scaleX, 0.25);
  assert.equal(game.luaSprites.get('s').scaleY, 0.5);
});

test('registers animations and sizes by frame, before and after atlas loading', async () => {
  const { game, call, resolveAtlas } = setup();
  call('makeAnimatedLuaSprite', 's', 'asset');
  call('addAnimationByIndices', 's', 'first', 'idle', '2,0', 12, true);
  call('objectPlayAnimation', 's', 'first');
  call('setGraphicSize', 's', 80, 0);
  resolveAtlas({ img: { width: 200, height: 100 }, xmlText: '' });
  await settle();
  const sp = game.luaSprites.get('s');
  assert.equal(sp.scaleX, 2);
  assert.deepEqual(sp.anims.first.frames.map(f => f.name), ['idle2', 'idle0']);
  call('addAnimationByPrefix', 's', 'later', 'idle', 24, false);
  assert.equal(sp.anims.later.frames.length, 3);
});

test('a later scaleObject supersedes a pending size', async () => {
  const { game, call, resolveImage } = setup();
  call('makeLuaSprite', 's', 'asset');
  call('setGraphicSize', 's', 100, 0);
  call('scaleObject', 's', 2, 4);
  resolveImage({ width: 200, height: 80 });
  await settle();
  assert.equal(game.luaSprites.get('s').scaleX, 2);
  assert.equal(game.luaSprites.get('s').scaleY, 4);
});
