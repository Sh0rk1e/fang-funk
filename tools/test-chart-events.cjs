const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../src/fnf.js');
require('../src/game.js');

test('Codename preserves secondary characters, their line and custom event parameters', () => {
  const chart = FangFnf.parseCodenameChart({
    bpm: 120,
    strumLines: [
      { position: 'dad', type: 0, characters: ['dad', 'backup'], notes: [{ time: 100, id: 1 }] },
      { position: 'dad', type: 0, characters: ['second'], notes: [{ time: 200, id: 2 }] },
      { position: 'boyfriend', type: 1, characters: ['bf'], notes: [] },
    ],
    events: [{ time: 100, name: 'lightflash', params: [0.8, 0.5] }],
  });
  assert.deepEqual(chart.extraCharacters.map(x => [x.name, x.side, x.lineIndex]),
    [['backup', 'opp', 0], ['second', 'opp', 1]]);
  assert.deepEqual(chart.notes.map(n => n.lineIndex), [0, 1]);
  assert.deepEqual(chart.events[0].codenameEvent.params, [0.8, 0.5]);
  assert.equal(chart.events[0].codenameEvent.name, 'lightflash');
});

test('secondary performers animate only for their own strumline', () => {
  const game = Object.create(FangGame.prototype);
  const played = [];
  const sprite = name => ({ play: anim => played.push([name, anim]) });
  game.chart = { primaryLines: { opp: 0 } };
  game.song = {
    bpm: 120, oppSprite: sprite('dad'),
    extraSprites: [
      { side: 'opp', lineIndex: 0, sprite: sprite('backup') },
      { side: 'opp', lineIndex: 1, sprite: sprite('second') },
    ],
  };
  game._playChartCharacters({ side: 'opp', lineIndex: 1 }, 'singLEFT');
  assert.deepEqual(played, [['second', 'singLEFT']]);
});

test('custom Codename events reach scripts with original parameters and can be cancelled', () => {
  const game = Object.create(FangGame.prototype);
  let received;
  game._hxCallAll = (hook, event) => { received = [hook, event.event]; event.cancel(); };
  game._executePsychEvent({ name: 'Codename Custom Event', codenameEvent: { name: 'lightflash', params: [1, 2], time: 50 } });
  assert.deepEqual(received, ['onEvent', { name: 'lightflash', params: [1, 2], time: 50 }]);
});

test('slow frames deliver crossed steps and beats in order', () => {
  const game = Object.create(FangGame.prototype);
  const calls = [];
  game.lastStepIndex = 0;
  game.lastBeatIndex = 0;
  game._luaCallAll = () => {};
  game._hxCallAll = (hook, n) => calls.push([hook, n]);
  game._dispatchCrossedSteps(6);
  assert.deepEqual(calls, [
    ['stepHit', 1], ['stepHit', 2], ['stepHit', 3],
    ['stepHit', 4], ['beatHit', 1], ['stepHit', 5],
  ]);
  game._dispatchCrossedSteps(2);
  assert.equal(game.lastStepIndex, 1);
  assert.equal(game.lastBeatIndex, -1);
});

test('Codename camera movement preserves duration, easing and current position', () => {
  const game = Object.create(FangGame.prototype);
  game.cnCam = { zoomOffset: 0 };
  game.camWorldX = 400;
  game.camWorldY = 250;
  game.tweens = new Map();
  game.song = { bpm: 120 };
  game._getEffectiveTimeMs = () => 0;
  game._tempoPosition = () => ({ bpm: 120 });
  game._luaCallAll = () => {};
  game._executePsychEvent({ name: 'Codename Camera Movement', value1: '1',
    value2: JSON.stringify({ steps: 8, ease: 'expo', dir: 'Out', offsetX: 20 }) });
  assert.equal(game.cnCam.target, 1);
  assert.equal(game.cnCam.offsetX, 20);
  assert.deepEqual(game.cnCam.movement, { x: 400, y: 250, elapsed: 0, duration: 1, ease: 'expoOut' });
});

test('Codename timed effects use the BPM at their timestamp', () => {
  const chart = FangFnf.parseCodenameChart({
    bpm: 120, strumLines: [], events: [
      { name: 'Camera Flash', time: 1500, params: [false, -1, 4, 'camHUD'] },
      { name: 'BPM Change', time: 1000, params: [240] },
      { name: 'Add Camera Zoom', time: 1800, params: [0.03, 'camHUD'] },
    ],
  });
  assert.deepEqual(chart.bpmChanges.map(x => x.bpm), [120, 240]);
  const flash = chart.events.find(e => e.name === 'Camera Flash');
  assert.equal(Number(flash.value1), 0.25);
  assert.equal(flash.value2, '#ffffff');
  const zoom = chart.events.find(e => e.name === 'Add Camera Zoom');
  assert.equal(zoom.value1, '0');
  assert.equal(zoom.value2, '0.03');
});
