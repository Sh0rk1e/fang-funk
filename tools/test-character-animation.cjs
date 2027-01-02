const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../src/fnf.js');

function controller() {
  const frames = [{}, {}, {}, {}];
  const entry = () => ({ frames, fps: 24, loop: false });
  return FangFnf.createSpriteController({
    animations: { idle: entry(), singLEFT: entry(), singDOWN: entry(), singUP: entry(),
      singRIGHT: entry(), singRIGHTmiss: entry(), 'singUP-loop': { ...entry(), loop: true } },
    scale: 1,
  });
}

test('finished singing poses replay on a repeated unforced note', () => {
  const sprite = controller();
  sprite.play('singLEFT');
  sprite.update(0.3);
  assert.equal(sprite.finished, true);
  sprite.play('singLEFT');
  assert.equal(sprite.finished, false);
  assert.equal(sprite.frameIdx, 0);
  sprite.update(0.05);
  assert.equal(sprite.frameIdx, 1);
});

test('directional fallbacks preserve direction and case', () => {
  const sprite = controller();
  sprite.play('singrightmiss', true);
  assert.equal(sprite.anim, 'singRIGHTmiss');
  sprite.play('SINGUP-ALT', true);
  assert.equal(sprite.anim, 'singUP');
  sprite.play('singDOWNmiss', true);
  assert.equal(sprite.anim, 'singDOWN');
});

test('repeated notes restart a loop continuation', () => {
  const sprite = controller();
  sprite.play('singUP', true);
  sprite.update(0.3);
  assert.equal(sprite.anim, 'singUP-loop');
  sprite.play('singUP', true);
  assert.equal(sprite.anim, 'singUP');
  assert.equal(sprite.frameIdx, 0);
});

test('pose timers scale with playbackRate while sprite frames play at real-time FPS without cutting off idle', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'game.js'), 'utf8');
  assert.match(gameSrc, /const animRate = this\.mode === 'playing' \? \(this\.modifiers\.playbackRate \|\| 1\.0\) : 1\.0;/);
  assert.match(gameSrc, /this\.playerPoseTimer = Math\.max\(0, this\.playerPoseTimer - dt \* animRate\);/);
  assert.match(gameSrc, /this\.oppPoseTimer = Math\.max\(0, this\.oppPoseTimer - dt \* animRate\);/);
  assert.match(gameSrc, /this\.gfPoseTimer = Math\.max\(0, this\.gfPoseTimer - dt \* animRate\);/);
  assert.match(gameSrc, /this\.song\.playerSprite\.update\(dt\);/);
  assert.match(gameSrc, /this\.song\.oppSprite\.update\(dt\);/);
  assert.match(gameSrc, /this\.song\.gfSprite\.update\(dt\);/);
  assert.match(gameSrc, /if \(!pIdle \|\| p\.finished \|\| p\.usesDancePairs\?\.\(\)\) p\.dance\(/);
  assert.doesNotMatch(gameSrc, /playerPoseTimer - dt \* 1\.4/);
});
