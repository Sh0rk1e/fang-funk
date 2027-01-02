const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
global.window = global;
require('../src/hscript_runtime.js');
require('../src/shader_loader.js');

test('translates sprite subclasses and object keys without qualifying keys', () => {
  const source = `
    class Swimmer extends flixel.FlxSprite {
      public var up:Bool = false;
      public function new(value:Bool) {
        super();
        up = value;
        setPosition(up ? 10 : 20, 30);
      }
      public function move() {
        return {x: x + 1, y: y};
      }
    }
    function check() {
      var s = new Swimmer(true);
      return s.move();
    }
  `;
  class Sprite {
    setPosition(x, y) { this.x = x; this.y = y; }
  }
  const js = FangHScript.transpileToJs(source);
  new vm.Script('function example() {' + js + '}');
  const runtime = FangHScript.createRuntime(source, { flixel: { FlxSprite: Sprite } });
  assert.equal(runtime.ok, true);
  const result = runtime.call('check');
  assert.equal(result.x, 11);
  assert.equal(result.y, 30);
});

test('moves OpenFL varying initializers into main and deduplicates time', () => {
  const shader = FangShaderLoader.translateOpenFLFrag(`
    #pragma header
    vec2 uv = openfl_TextureCoordv.xy;
    vec2 coord = openfl_TextureCoordv * openfl_TextureSize;
    uniform float iTime;
    void main() {
      vec2 local = openfl_TextureCoordv.xy;
      gl_FragColor = vec4(uv + coord + local, 0.0, 1.0);
    }
  `);
  assert.equal((shader.match(/uniform float iTime;/g) || []).length, 1);
  assert.match(shader, /vec2 uv;/);
  assert.match(shader, /void main\(\) \{\s*uv = openfl_TextureCoordv.xy;/);
  assert.match(shader, /vec2 local = openfl_TextureCoordv.xy;/);
});

test('refreshes live game values for script hooks', () => {
  const runtime = FangHScript.createRuntime('function tick() { health += 0.1; return songScore; }',
    { health: 0.5, songScore: 0 });
  runtime.sync({ health: 0.4, songScore: 120 });
  assert.equal(runtime.call('tick'), 120);
  assert.equal(runtime.state().health, 0.5);
});

test('CoolUtil is available in repeated postUpdate hooks', () => {
  const runtime = FangHScript.createRuntime(`
    function postUpdate() { return CoolUtil.quantize(98.7654, 100); }
  `);
  assert.equal(runtime.call('postUpdate'), 98.77);
  assert.equal(runtime.call('postUpdate'), 98.77);
  assert.equal(runtime.lastError, null);
});

test('CoolUtil supports bounds, colors and XML attributes', () => {
  const runtime = FangHScript.createRuntime(`
    function check() {
      return [CoolUtil.bound(12, 0, 10), CoolUtil.lerpColor(0xff000000, 0xffffffff, 0.5),
        CoolUtil.getAtt({value: 'yes'}, 'value')];
    }
  `);
  assert.deepEqual(runtime.call('check'), [10, 0xff808080, 'yes']);
});

test('stage layer names cannot break compilation of other scripts', () => {
  const runtime = FangHScript.createRuntime('function tick() { return validLayer.x; }', {
    'layer with spaces': {}, '2nd-layer': {}, 'default': {}, validLayer: { x: 42 },
  });
  assert.equal(runtime.ok, true);
  assert.equal(runtime.call('tick'), 42);
});

test('removing particles from a sprite group invokes the group removal method', () => {
  const group = {
    members: [{ y: -600 }, { y: 20 }],
    remove(item) { this.members.splice(this.members.indexOf(item), 1); return item; },
  };
  const runtime = FangHScript.createRuntime(`
    function update() {
      for (item in group.members) if (item.y < 0) group.remove(item, true);
    }
  `, { group });
  runtime.call('update');
  assert.equal(runtime.lastError, null);
  assert.deepEqual(group.members, [{ y: 20 }]);
});

test('public variables and functions are shared between scripts and remain mutable', () => {
  const owner = 'public var counter = 1; public function double(n) { return n * 2; } function tick() { counter += 1; }';
  const reader = 'function tick() { counter = double(counter); }';
  const names = FangHScript.publicNames(owner);
  assert.deepEqual(names, ['counter', 'double']);
  const a = FangHScript.createRuntime(owner, {}, names);
  const b = FangHScript.createRuntime(reader, {}, names);
  const shared = { ...a.exports };
  b.sync(shared);
  b.call('tick');
  assert.equal(b.state().counter, 2);
  shared.counter = b.state().counter;
  a.sync(shared);
  a.call('tick');
  assert.equal(a.state().counter, 3);
  assert.equal(typeof shared.double, 'function');
});

test('engine camera globals can be synchronized across event and song scripts', () => {
  const owner = FangHScript.createRuntime(`
    static var strumLineDadZoom:Float = 0;
    function create() { strumLineDadZoom = 0.72; }
    function update() { return strumLineDadZoom; }
  `, { strumLineDadZoom: 0 });
  const event = FangHScript.createRuntime(`
    function onEvent() { strumLineDadZoom += 0.1; }
  `, { strumLineDadZoom: 0 }, ['strumLineDadZoom']);

  owner.call('create');
  event.sync(owner.state());
  event.call('onEvent');
  owner.sync(event.state());
  assert.ok(Math.abs(owner.call('update') - 0.82) < 1e-9);
  assert.equal(event.lastError, null);
});

test('supports nested generics, shift operators, local typed functions, and shadowed vars', () => {
  const code = `
    var table:Map<String, Array<Float>> = null;
    function run(a:Int) {
      function helper(x:Int, label:String):Int {
        var label = label + "!";
        return (x << 4) + label.length;
      }
      var res = 0;
      if (a > 0) res = helper(a, "hi") else res = -1;
      return res;
    }
  `;
  const rt = FangHScript.createRuntime(code, {});
  assert.equal(rt.lastError, null);
  assert.equal(rt.call('run', 2), 35);
  assert.equal(rt.call('run', 0), -1);
});

test('supports arrow block before if and switch expressions in concatenation', () => {
  const code = `
    public var last = "";
    function check(flag:Bool, name:String) {
      var cb = (v:String) -> { last = v; }
      if (flag) cb("yes");
      return "rpc." + switch (name) {
        case "Chart Editor": "choosingChart";
        case "Stage Editor": "choosingStage";
        default: "other";
      };
    }
  `;
  const rt = FangHScript.createRuntime(code, {}, ['last']);
  assert.equal(rt.lastError, null);
  assert.equal(rt.call('check', true, 'Chart Editor'), 'rpc.choosingChart');
  assert.equal(rt.state().last, 'yes');
  assert.equal(rt.call('check', false, 'Unknown'), 'rpc.other');
});

test('keeps generic FlxCamera background layers behind characters and HUD', () => {
  const gameSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'game.js'), 'utf8');
  assert.match(gameSrc, /FlxCamera:\s*function\s*\(\)\s*\{[\s\S]{0,80}cam\._hudCamera = false;/);
  assert.match(gameSrc, /HudCamera:\s*function\s*\(\)\s*\{[\s\S]{0,60}_hudCamera:\s*true/);
});

test('publicNames shares both public and static top-level declarations across scripts', () => {
  const src = `
    public var sharedA = 1;
    static var sharedB = 2;
    public static var sharedC = 3;
    static function sharedFn(x) { return x + 1; }
    var privateLocal = 9;
  `;
  const names = FangHScript.publicNames(src);
  assert.deepEqual(names, ['sharedA', 'sharedB', 'sharedC', 'sharedFn']);
});
