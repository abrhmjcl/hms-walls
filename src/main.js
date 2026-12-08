/* Offline-only wallpaper preference store; zero external network calls or child processes. */
;(() => {
  'use strict';
  const { app, ipcMain } = require('electron');
  const fs = require('fs');
  const path = require('path');

  const THEMES = new Set(['off', 'aurora', 'blackhole', 'radar']);
  const GLYPHS = new Set(['ascii', 'braille', 'blocks', 'katakana']);
  const SCALES = new Set(['fine', 'normal', 'chunky']);
  const POSITIONS = new Set(['left', 'center', 'right']);
  const KEY = 'agyWallpaper.v1';

  const prefsFile = () => path.join(app.getPath('userData'), 'agy-wallpaper-prefs.json');

  function assertOrigin(event) {
    const sf = event?.senderFrame;
    const sender = event?.sender;
    if (
      !sf ||
      sf.parent ||
      (sender?.mainFrame && sf !== sender.mainFrame) ||
      sender?.getType?.() === 'webview' ||
      !/^https:\/\/127\.0\.0\.1:\d+\//.test(sf.url || '')
    ) {
      throw Error('Unsupported wallpaper origin');
    }
  }

  function readPrefsRaw() {
    try {
      return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
    } catch {
      return {};
    }
  }

  function validatePrefs(raw) {
    if (typeof raw !== 'string' || raw.length > 1024) throw Error('Invalid wallpaper preferences');
    let p;
    try {
      p = JSON.parse(raw);
    } catch {
      throw Error('Invalid wallpaper preferences');
    }
    if (
      !p ||
      typeof p !== 'object' ||
      Array.isArray(p) ||
      !THEMES.has(p.theme) ||
      !Number.isFinite(p.intensity) ||
      p.intensity < 15 ||
      p.intensity > 100 ||
      typeof p.paused !== 'boolean' ||
      (p.reactive !== undefined && typeof p.reactive !== 'boolean') ||
      (p.recolor !== undefined && typeof p.recolor !== 'boolean') ||
      (p.glyphs !== undefined && !GLYPHS.has(p.glyphs)) ||
      (p.scale !== undefined && !SCALES.has(p.scale)) ||
      (p.quota !== undefined && typeof p.quota !== 'boolean') ||
      (p.topBarPos !== undefined && !POSITIONS.has(p.topBarPos))
    ) {
      throw Error('Invalid wallpaper preferences');
    }
    return {
      theme: p.theme,
      intensity: Math.round(p.intensity),
      paused: p.paused,
      reactive: p.reactive !== false,
      recolor: p.recolor !== false,
      glyphs: p.glyphs || 'ascii',
      scale: p.scale || 'normal',
      quota: p.quota !== false,
      topBarPos: p.topBarPos || 'center'
    };
  }

  ipcMain.handle('agy-wallpaper:get', (event) => {
    assertOrigin(event);
    return readPrefsRaw();
  });

  ipcMain.handle('agy-wallpaper:save', (event, changes) => {
    assertOrigin(event);
    const normalized = validatePrefs(changes?.[KEY]);
    const data = JSON.stringify({ [KEY]: JSON.stringify(normalized) });
    const target = prefsFile();
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.writeFileSync(tmp, data, 'utf8');
      fs.renameSync(tmp, target);
    } catch (e) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      throw e;
    }
  });
})();
