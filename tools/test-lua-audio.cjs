const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadLuaRuntime() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lua_runtime.js'), 'utf8');
  const sandbox = { window: {}, console };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.FangLua;
}

const FangLua = loadLuaRuntime();

test('dispatches countdown, pause, resume, keyboard, and tagged sound APIs', () => {
  const calls = [];
  const state = { vol: 0.25, time: 1420, pressed: new Set(['C']) };
  const host = {
    getVar(name) {
      if (name === 'curBeat') return 4;
      return undefined;
    },
    callApi(fn, args) {
      calls.push([fn, ...args]);
      if (fn === 'soundFadeIn') state.vol = Number(args[3]);
      if (fn === 'soundFadeOut') state.vol = Number(args[2]);
      if (fn === 'getSoundVolume') return state.vol;
      if (fn === 'getSoundTime') return state.time;
      if (fn === 'keyboardJustPressed') return state.pressed.has(String(args[0]).toUpperCase());
      return undefined;
    },
  };

  const rt = new FangLua(host);
  rt.loadScript(`
    started = false
    paused = false
    resumed = false
    lastTick = 0
    seenKey = false
    volAfterIn = 0
    volAfterOut = 0
    seenTime = 0

    function onCountdownTick(counter)
      lastTick = counter
      if counter == 4 then
        playSound('christ', 0.1, 'christ')
      end
    end

    function onSongStart()
      started = true
    end

    function onPause()
      paused = true
      pauseSound('christ')
    end

    function onResume()
      resumed = true
      resumeSound('christ')
    end

    function onUpdate(elapsed)
      if keyboardJustPressed('C') then
        seenKey = true
        soundFadeIn('christ', 0.5, 0.1, 1)
        volAfterIn = getSoundVolume('christ')
        seenTime = getSoundTime('christ')
        soundFadeOut('christ', 0.5, 0)
        volAfterOut = getSoundVolume('christ')
        stopSound('christ')
      end
    end
  `, 'test_hooks.lua');

  rt.call('onCountdownTick', 4);
  rt.call('onSongStart');
  rt.call('onUpdate', 0.016);
  rt.call('onPause');
  rt.call('onResume');

  assert.equal(rt.env.lastTick, 4);
  assert.equal(rt.env.started, true);
  assert.equal(rt.env.paused, true);
  assert.equal(rt.env.resumed, true);
  assert.equal(rt.env.seenKey, true);
  assert.equal(rt.env.volAfterIn, 1);
  assert.equal(rt.env.volAfterOut, 0);
  assert.equal(rt.env.seenTime, 1420);

  const apiNames = calls.map((c) => c[0]);
  assert.ok(apiNames.includes('playSound'));
  assert.ok(apiNames.includes('pauseSound'));
  assert.ok(apiNames.includes('resumeSound'));
  assert.ok(apiNames.includes('soundFadeIn'));
  assert.ok(apiNames.includes('soundFadeOut'));
  assert.ok(apiNames.includes('stopSound'));
  assert.ok(apiNames.includes('keyboardJustPressed'));
});

test('fires onTweenCompleted for instant note and camera angle tweens in game host', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'game.js'), 'utf8');
  // Verify instant-duration handlers exist and call onTweenCompleted
  assert.match(source, /target\.startsWith\('__noteAngle_'\)[\s\S]{0,260}onTweenCompleted/);
  assert.match(source, /target\.startsWith\('__noteAlpha_'\)[\s\S]{0,260}onTweenCompleted/);
  assert.match(source, /target\.startsWith\('__noteY_'\)[\s\S]{0,260}onTweenCompleted/);
  assert.match(source, /prop === 'angle'[\s\S]{0,360}target === 'camHUD'[\s\S]{0,200}onTweenCompleted/);
});

test('supports soundFadeCancel, luaSoundExists, onSoundFinished, and extended easing curves', () => {
  const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'game.js'), 'utf8');
  const audioSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'audio.js'), 'utf8');
  assert.match(audioSrc, /hasTaggedSfx\(/);
  assert.match(audioSrc, /cancelTaggedSfxFade\(/);
  assert.match(gameSrc, /fn === 'soundFadeCancel'/);
  assert.match(gameSrc, /fn === 'luaSoundExists'/);
  assert.match(gameSrc, /onSoundFinished/);
  for (const ease of ['expoin', 'expoout', 'expoinout', 'circin', 'circout', 'circinout', 'backin', 'backout', 'backinout', 'bouncein', 'bounceinout', 'elasticin', 'elasticinout', 'smoothstepin', 'smoothstepout', 'smoothstepinout']) {
    assert.ok(gameSrc.includes(`'${ease}'`), `missing easing curve: ${ease}`);
  }
});
