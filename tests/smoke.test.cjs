'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const manager = require(path.join(ROOT, 'manage.cjs'));

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function buildTestAsar(fileMap) {
  const files = {};
  const chunks = [];
  let offset = 0;
  for (const [relPath, raw] of Object.entries(fileMap)) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
    const parts = relPath.split('/');
    let cur = files;
    for (let i = 0; i < parts.length - 1; i++) {
      cur[parts[i]] = cur[parts[i]] || { files: {} };
      cur = cur[parts[i]].files;
    }
    const blockSize = 4194304;
    const blocks = [];
    for (let i = 0; i < buf.length; i += blockSize) blocks.push(sha256(buf.subarray(i, i + blockSize)));
    cur[parts[parts.length - 1]] = {
      offset: String(offset),
      size: buf.length,
      integrity: { algorithm: 'SHA256', hash: sha256(buf), blockSize, blocks }
    };
    chunks.push(buf);
    offset += buf.length;
  }
  const json = Buffer.from(JSON.stringify({ files }), 'utf8');
  const padded = Math.ceil((4 + json.length) / 4) * 4;
  const head = Buffer.alloc(4 + padded);
  head.writeUInt32LE(padded, 0);
  head.writeUInt32LE(json.length, 4);
  json.copy(head, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(head.length, 4);
  return Buffer.concat([size, head, ...chunks]);
}

function createFakeCanvas() {
  const ops = [];
  const ctx = {
    canvas: null,
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    getTransform: () => ({ a: 1 }),
    setTransform: () => {},
    scale: () => {},
    save: () => {},
    restore: () => {},
    clearRect: () => {},
    fillRect: (...a) => ops.push(['fillRect', ...a]),
    fillText: (...a) => ops.push(['fillText', ...a]),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    drawImage: (...a) => ops.push(['drawImage', a.length]),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} })
  };
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    dataset: {},
    ops,
    getContext: () => ctx
  };
  ctx.canvas = canvas;
  return { canvas, ctx };
}

test('zero external HTTP/HTTPS URLs in runtime and manager code', () => {
  const files = [
    path.join(ROOT, 'manage.cjs'),
    path.join(ROOT, 'src', 'main.js'),
    path.join(ROOT, 'src', 'scenes.js'),
    path.join(ROOT, 'src', 'preload.js')
  ];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const urls = src.match(/https?:\/\/[^\s'"`)]+/g) || [];
    assert.deepEqual(urls, [], `Unexpected external URL in ${path.basename(file)}: ${urls.join(', ')}`);
  }
});

test('ASAR inspect and repack round-trip with SHA-256 verification', () => {
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');
  const scenesSrc = fs.readFileSync(path.join(ROOT, 'src', 'scenes.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');

  const baseAsar = buildTestAsar({
    'package.json': JSON.stringify({ productName: 'Antigravity', version: '2.38.0', main: 'dist/main.js' }),
    'dist/main.js': 'const { app } = require("electron");\n',
    'dist/preload.js': 'const electron_1 = require("electron");\n// electronNativeAPI \'agent:update-active-count\'\n'
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wp-asar-'));
  try {
    const report = manager.inspect(baseAsar, `${scenesSrc}\n${preloadSrc}`, mainSrc, tmpDir);
    assert.equal(report.version, '2.38.0');
    assert.deepEqual(report.errors, []);

    const patched = manager.repack(baseAsar, `${scenesSrc}\n${preloadSrc}`, mainSrc);
    const outPreload = manager.packedText(patched, 'dist/preload.js');
    const outMain = manager.packedText(patched, 'dist/main.js');
    assert.ok(outPreload.includes(manager.MARKER));
    assert.ok(outMain.includes(manager.MARKER));
    assert.ok(outPreload.includes('drawAgyScene'));

    // Already patched should fail inspect()
    const doubleReport = manager.inspect(patched, `${scenesSrc}\n${preloadSrc}`, mainSrc, tmpDir);
    assert.ok(doubleReport.errors.some((e) => /already contains agy-wallpaper/i.test(e)));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inspect rejects legacy upstream marker and enabled Electron integrity fuse', () => {
  const legacyAsar = buildTestAsar({
    'package.json': JSON.stringify({ productName: 'Antigravity', version: '2.38.0', main: 'dist/main.js' }),
    'dist/main.js': `${manager.LEGACY_MARKER}\n`,
    'dist/preload.js': 'console.log(1);'
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wp-fuse-'));
  try {
    const report = manager.inspect(legacyAsar, 'console.log(1);', 'console.log(2);', tmpDir);
    assert.ok(report.errors.some((e) => /upstream ascii-wallpapers/i.test(e)));

    const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
    const onWire = Buffer.concat([sentinel, Buffer.from([1, 6]), Buffer.from('000010')]);
    const offWire = Buffer.concat([sentinel, Buffer.from([1, 6]), Buffer.from('000000')]);
    assert.equal(manager.scanFuseWire(onWire), 'on');
    const state = { seenOff: false, seenUnknown: false };
    assert.equal(manager.scanFuseWire(offWire, offWire.length, state), null);
    assert.equal(state.seenOff, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('scenes.js renders aurora, blackhole, and radar across glyph modes without errors', () => {
  const scenesSrc = fs.readFileSync(path.join(ROOT, 'src', 'scenes.js'), 'utf8');
  const fakeDoc = {
    createElement: (tag) => {
      assert.equal(tag, 'canvas');
      return createFakeCanvas().canvas;
    }
  };
  const drawAgyScene = new Function('document', `${scenesSrc}\nreturn drawAgyScene;`)(fakeDoc);
  const { canvas, ctx } = createFakeCanvas();
  canvas.width = 640;
  canvas.height = 360;

  const themes = [
    { id: 'aurora', beam: '#1f6b62', sky: '#061220', floor: '#0d2233', glyph: '#10202e' },
    { id: 'blackhole', beam: '#5a2a4a', sky: '#04020a', floor: '#0a0614', glyph: '#120a12' },
    { id: 'radar', beam: '#6a4612', sky: '#0c0702', floor: '#160c03', glyph: '#2e1e08' }
  ];

  for (const theme of themes) {
    for (const glyphs of ['ascii', 'braille', 'blocks', 'katakana']) {
      canvas.ops.length = 0;
      drawAgyScene(ctx, 640, 360, theme, 1.5, 0.9, { l: 160, r: 480, t: 38 }, {
        energy: 0.6,
        pulse: 0.5,
        glyphs,
        scale: 'normal'
      });
      assert.ok(canvas.ops.some((op) => op[0] === 'drawImage'), `Expected drawImage for ${theme.id}/${glyphs}`);
    }
  }
});

test('main.js enforces 127.0.0.1 top-level origin and validates preferences strictly', async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wp-userdata-'));
  const handlers = new Map();

  const fakeElectron = {
    app: { getPath: (k) => (k === 'userData' ? tmpUserData : tmpUserData) },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) }
  };
  const fakeRequire = (id) => {
    if (id === 'electron') return fakeElectron;
    if (id === 'fs') return fs;
    if (id === 'path') return path;
    throw Error(`Unexpected require(${id})`);
  };

  try {
    new vm.Script(`(function(require){${mainSrc}\n})`, { filename: 'src/main.js' }).runInThisContext()(fakeRequire);
    const get = handlers.get('agy-wallpaper:get');
    const save = handlers.get('agy-wallpaper:save');
    assert.ok(typeof get === 'function' && typeof save === 'function');

    const goodFrame = { url: 'https://127.0.0.1:43210/workbench.html', parent: null };
    const goodEvent = { senderFrame: goodFrame, sender: { mainFrame: goodFrame, getType: () => 'window' } };

    // Origin rejection cases
    for (const badEvent of [
      { senderFrame: { url: 'https://evil.example/', parent: null }, sender: { getType: () => 'window' } },
      { senderFrame: { url: 'http://127.0.0.1:43210/', parent: null }, sender: { getType: () => 'window' } },
      { senderFrame: { url: 'https://127.0.0.1:43210/', parent: {} }, sender: { getType: () => 'window' } },
      { senderFrame: goodFrame, sender: { mainFrame: goodFrame, getType: () => 'webview' } }
    ]) {
      assert.throws(() => get(badEvent), /Unsupported wallpaper origin/);
      assert.throws(() => save(badEvent, {}), /Unsupported wallpaper origin/);
    }

    // Invalid payloads rejected
    for (const bad of [
      null,
      'not json',
      JSON.stringify({ theme: 'clouds', intensity: 100, paused: false }),
      JSON.stringify({ theme: 'aurora', intensity: 10, paused: false }),
      JSON.stringify({ theme: 'aurora', intensity: 100, paused: 'no' }),
      JSON.stringify({ theme: 'aurora', intensity: 100, paused: false, topBarPos: 'bottom' }),
      'x'.repeat(1025)
    ]) {
      assert.throws(() => save(goodEvent, { 'agyWallpaper.v1': bad }), /Invalid wallpaper preferences/);
    }

    // Valid save & read round-trip
    const payload = JSON.stringify({
      theme: 'blackhole',
      intensity: 85,
      paused: false,
      reactive: true,
      recolor: true,
      glyphs: 'braille',
      scale: 'fine',
      quota: true,
      topBarPos: 'left'
    });
    save(goodEvent, { 'agyWallpaper.v1': payload });
    const stored = get(goodEvent);
    const parsed = JSON.parse(stored['agyWallpaper.v1']);
    assert.equal(parsed.theme, 'blackhole');
    assert.equal(parsed.intensity, 85);
    assert.equal(parsed.topBarPos, 'left');
  } finally {
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  }
});
