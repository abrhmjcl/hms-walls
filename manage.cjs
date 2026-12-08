/* Usage: node manage.cjs install|verify|status|restore|uninstall [app-or-asar-path] */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const os = require('os');
const { execFileSync } = require('child_process');

const MARKER = '// BEGIN AGY-WALLPAPER';
const LEGACY_MARKER = '// BEGIN LOCAL ASCII WALLPAPERS';
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');

const isFile = (p) => {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function resolveArchive(customArg) {
  const custom =
    customArg ||
    process.argv[3] ||
    process.env.ANTIGRAVITY_ASAR ||
    process.env.ANTIGRAVITY_APP_PATH;

  if (custom) {
    const resolved = path.resolve(custom);
    if (isFile(resolved)) return resolved;
    const nested = [
      path.join(resolved, 'Contents', 'Resources', 'app.asar'),
      path.join(resolved, 'resources', 'app.asar'),
      path.join(resolved, 'app.asar')
    ].find(isFile);
    if (nested) return nested;
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        return path.join(resolved, 'app.asar');
      }
    } catch {}
    return resolved;
  }

  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Antigravity.app/Contents/Resources/app.asar',
          path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar')
        ]
      : process.platform === 'win32'
      ? [
          ...(process.env.LOCALAPPDATA
            ? [
                path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'resources', 'app.asar'),
                path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar')
              ]
            : []),
          ...(process.env.ProgramFiles
            ? [
                path.join(process.env.ProgramFiles, 'Antigravity', 'resources', 'app.asar'),
                path.join(process.env.ProgramFiles, 'antigravity', 'resources', 'app.asar')
              ]
            : [])
        ]
      : process.platform === 'linux'
      ? [
          '/opt/Antigravity/resources/app.asar',
          '/opt/antigravity/resources/app.asar',
          '/usr/lib/antigravity/resources/app.asar',
          '/usr/lib/Antigravity/resources/app.asar',
          path.join(os.homedir(), '.local', 'share', 'antigravity', 'resources', 'app.asar'),
          path.join(os.homedir(), '.local', 'share', 'Antigravity', 'resources', 'app.asar')
        ]
      : [];

  return candidates.find(fs.existsSync) || candidates[0] || '';
}

const appDirOf = (archivePath) => path.dirname(path.dirname(archivePath || ''));

function parseAsar(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.readUInt32LE(0) !== 4) {
    throw Error('Unexpected ASAR format');
  }
  const dataStart = 8 + bytes.readUInt32LE(4);
  const headerLen = bytes.readUInt32LE(12);
  if (dataStart < 16 || dataStart > bytes.length || 16 + headerLen > dataStart) {
    throw Error('Unexpected ASAR format');
  }
  const header = JSON.parse(bytes.subarray(16, 16 + headerLen).toString('utf8'));
  return { header, dataStart };
}

function entries(header) {
  const map = new Map();
  (function walk(tree, prefix) {
    for (const [name, item] of Object.entries(tree.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (item.files) walk(item, p);
      else map.set(p, item);
    }
  })(header, '');
  return map;
}

function packedText(bytes, filePath) {
  const { header, dataStart } = parseAsar(bytes);
  const item = entries(header).get(filePath);
  if (!item || item.unpacked || item.link) return null;
  const off = Number(item.offset);
  const size = Number(item.size);
  if (
    !Number.isFinite(off) ||
    !Number.isFinite(size) ||
    off < 0 ||
    size < 0 ||
    dataStart + off + size > bytes.length
  ) {
    throw Error('Unexpected ASAR format');
  }
  return bytes.subarray(dataStart + off, dataStart + off + size).toString('utf8');
}

// Electron fuses follow a fixed sentinel; index 4 is EnableEmbeddedAsarIntegrityValidation.
function scanFuseWire(buf, limit = buf.length, state = { seenOff: false, seenUnknown: false }) {
  let pos = 0;
  while ((pos = buf.indexOf(FUSE_SENTINEL, pos)) >= 0 && pos < limit) {
    const w = pos + FUSE_SENTINEL.length;
    pos++;
    if (w + 2 > buf.length || buf[w] !== 1) {
      state.seenUnknown = true;
      continue;
    }
    const len = buf[w + 1];
    if (len <= 4 || w + 2 + len > buf.length) {
      state.seenUnknown = true;
      continue;
    }
    const flag = buf.subarray(w + 2, w + 2 + len).toString('latin1')[4];
    if (flag === '1') return 'on';
    if (flag === '0') state.seenOff = true;
    else state.seenUnknown = true;
  }
  return null;
}

function asarIntegrityFuse(targetDir = appDirOf(resolveArchive())) {
  const exe =
    process.platform === 'darwin'
      ? path.join(targetDir, 'Frameworks', 'Electron Framework.framework', 'Electron Framework')
      : process.platform === 'win32'
      ? path.join(targetDir, 'Antigravity.exe')
      : [path.join(targetDir, 'antigravity'), path.join(targetDir, 'Antigravity')].find(fs.existsSync) ||
        path.join(targetDir, 'antigravity');

  if (!fs.existsSync(exe)) return 'unknown';
  const state = { seenOff: false, seenUnknown: false };
  let fd;
  try {
    fd = fs.openSync(exe, 'r');
    const CHUNK = 4 * 1024 * 1024;
    const TAIL = 512;
    const buf = Buffer.allocUnsafe(CHUNK + TAIL);
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      const eof = n < buf.length;
      const limit = eof ? n : n - TAIL;
      if (scanFuseWire(buf.subarray(0, n), limit, state) === 'on') return 'on';
      if (eof) break;
      pos += limit;
    }
    return !state.seenUnknown && state.seenOff ? 'off' : 'unknown';
  } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') {
      try {
        const bytes = fs.readFileSync(exe);
        if (scanFuseWire(bytes, bytes.length, state) === 'on') return 'on';
        return !state.seenUnknown && state.seenOff ? 'off' : 'unknown';
      } catch {
        return 'unknown';
      }
    }
    return 'unknown';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function compiles(source, filename) {
  try {
    new vm.Script(`(function (exports, require, module, __filename, __dirname) {${source}\n})`, {
      filename
    });
    return true;
  } catch {
    return false;
  }
}

function inspect(original, preloadAddon, mainAddon, targetDir = appDirOf(resolveArchive())) {
  const errors = [];
  const warnings = [];
  let pkg = {};
  try {
    pkg = JSON.parse(packedText(original, 'package.json') || '{}');
  } catch {}

  const preload = packedText(original, 'dist/preload.js');
  const main = packedText(original, 'dist/main.js');

  if (pkg.productName !== 'Antigravity') errors.push('package.json does not describe Antigravity');
  if (pkg.main !== 'dist/main.js') errors.push('app entry point is no longer dist/main.js');
  if (preload === null) errors.push('dist/preload.js is missing or unpacked');
  if (main === null) errors.push('dist/main.js is missing or unpacked');

  if (preload?.includes(MARKER) || main?.includes(MARKER)) {
    errors.push('archive already contains agy-wallpaper without a matching backup');
  }
  if (preload?.includes(LEGACY_MARKER) || main?.includes(LEGACY_MARKER)) {
    errors.push('archive still has the upstream ascii-wallpapers mod installed; restore its backup first');
  }
  if (preload !== null && /\bdrawAgyScene\b/.test(preload)) {
    errors.push('dist/preload.js already declares drawAgyScene');
  }
  if (preload !== null && !compiles(`${preload}\n\n${MARKER}\n;\n${preloadAddon}`, 'dist/preload.js')) {
    errors.push('patched dist/preload.js would not compile');
  }
  if (main !== null && !compiles(`${main}\n\n${MARKER}\n;\n${mainAddon}`, 'dist/main.js')) {
    errors.push('patched dist/main.js would not compile');
  }

  const fuse = asarIntegrityFuse(targetDir);
  if (fuse === 'on') errors.push('Electron ASAR integrity validation is enabled for this build');
  if (fuse === 'unknown' && process.platform === 'darwin') {
    errors.push('could not verify macOS Electron ASAR integrity fuse');
  } else if (fuse === 'unknown') {
    warnings.push('could not read Electron fuses from executable');
  }

  if (preload !== null) {
    if (!preload.includes('const electron_1 = require("electron")')) {
      warnings.push('preload has no electron_1; preferences fall back to localStorage');
    }
    if (!preload.includes('electronNativeAPI')) {
      warnings.push('preload has no electronNativeAPI; title bar color will stay stock');
    }
    if (!preload.includes("'agent:update-active-count'")) {
      warnings.push('preload does not report active agents; agent reactivity disabled');
    }
  }

  return { version: pkg.version || 'unknown', errors, warnings };
}

function repack(original, preloadAddon, mainAddon) {
  const { header, dataStart } = parseAsar(original);
  const chunks = [];
  let offset = 0;

  function walk(tree, prefix = '') {
    for (const [name, item] of Object.entries(tree.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (item.files) {
        walk(item, p);
        continue;
      }
      if (item.unpacked || item.link) continue;
      const off = Number(item.offset);
      const sz = Number(item.size);
      if (!Number.isFinite(off) || !Number.isFinite(sz) || off < 0 || sz < 0 || dataStart + off + sz > original.length) {
        throw Error('Unexpected ASAR format');
      }
      let content = original.subarray(dataStart + off, dataStart + off + sz);
      if (p === 'dist/preload.js' || p === 'dist/main.js') {
        content = Buffer.concat([
          content,
          Buffer.from(`\n\n${MARKER}\n;\n`),
          Buffer.from(p === 'dist/preload.js' ? preloadAddon : mainAddon)
        ]);
        const blockSize = item.integrity?.blockSize || 4194304;
        const blocks = [];
        for (let i = 0; i < content.length; i += blockSize) {
          blocks.push(sha256(content.subarray(i, i + blockSize)));
        }
        item.integrity = { algorithm: 'SHA256', hash: sha256(content), blockSize, blocks };
      }
      item.offset = String(offset);
      item.size = content.length;
      offset += content.length;
      chunks.push(content);
    }
  }
  walk(header);

  const json = Buffer.from(JSON.stringify(header));
  const padded = Math.ceil((4 + json.length) / 4) * 4;
  const head = Buffer.alloc(4 + padded);
  head.writeUInt32LE(padded, 0);
  head.writeUInt32LE(json.length, 4);
  json.copy(head, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(head.length, 4);
  const output = Buffer.concat([size, head, ...chunks]);

  const decoded = parseAsar(output);
  (function verify(tree) {
    for (const item of Object.values(tree.files || {})) {
      if (item.files) {
        verify(item);
        continue;
      }
      if (item.unpacked || item.link) continue;
      const data = output.subarray(
        decoded.dataStart + Number(item.offset),
        decoded.dataStart + Number(item.offset) + item.size
      );
      if (data.length !== item.size) throw Error('Repacked archive verification failed');
      if (item.integrity) {
        if (sha256(data) !== item.integrity.hash) throw Error('Repacked archive verification failed');
        if (Array.isArray(item.integrity.blocks)) {
          const bs = item.integrity.blockSize || 4194304;
          if (data.length > 0 && Math.ceil(data.length / bs) !== item.integrity.blocks.length) {
            throw Error('Repacked archive verification failed');
          }
          for (let i = 0, bi = 0; i < data.length; i += bs, bi++) {
            if (sha256(data.subarray(i, i + bs)) !== item.integrity.blocks[bi]) {
              throw Error('Repacked archive verification failed');
            }
          }
        }
      }
    }
  })(decoded.header);

  return output;
}

function permissionError(targetPath) {
  if (process.platform === 'win32') {
    return Error(`Permission denied writing to ${targetPath}. Run PowerShell as Administrator or close Antigravity completely.`);
  }
  return Error(`Permission denied writing to ${targetPath}. Run with sudo.`);
}

function replaceAtomic(bytes, targetArchive) {
  const temp = `${targetArchive}.agy-wallpaper.tmp.${process.pid}`;
  try {
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, targetArchive);
  } catch (e) {
    try {
      fs.unlinkSync(temp);
    } catch {}
    if (e.code === 'EBUSY') {
      throw Error('app.asar is in use. Close Antigravity completely (including tray icon) and retry.');
    }
    if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(targetArchive);
    throw e;
  }
}

function writeAtomic(target, data) {
  const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, target);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(target);
    throw e;
  }
}

function readReceipt(receiptPath, backupPath) {
  if (!fs.existsSync(receiptPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
    return parsed;
  } catch {
    throw Error(`Corrupt receipt at ${receiptPath}; remove it or restore from ${backupPath}`);
  }
}

function signedMacBundle(archive) {
  if (process.platform !== 'darwin') return null;
  const resources = path.dirname(archive);
  const contents = path.dirname(resources);
  const bundle = path.dirname(contents);
  if (
    path.basename(archive) !== 'app.asar' ||
    path.basename(resources) !== 'Resources' ||
    path.basename(contents) !== 'Contents' ||
    !bundle.endsWith('.app')
  ) {
    return null;
  }
  return isFile(path.join(contents, '_CodeSignature', 'CodeResources')) ? bundle : null;
}

function restoreMacBundle(bundle, archive, current, original) {
  const resources = path.dirname(archive);
  const artifacts = fs
    .readdirSync(resources)
    .filter((name) => /^app\.asar\.agy-wallpaper\.(?:json|backup(?:\.[\w.+-]+-\d+)?)$/.test(name));
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-wallpaper-restore-'));
  const removed = [];
  try {
    for (const name of artifacts) fs.copyFileSync(path.join(resources, name), path.join(staging, name));
    for (const name of artifacts) {
      fs.unlinkSync(path.join(resources, name));
      removed.push(name);
    }
    if (!original.equals(current)) replaceAtomic(original, archive);
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'pipe' });
  } catch (error) {
    try {
      for (const name of removed) fs.copyFileSync(path.join(staging, name), path.join(resources, name));
      if (!original.equals(current) && !fs.readFileSync(archive).equals(current)) replaceAtomic(current, archive);
    } catch (rollbackError) {
      throw Error(`Could not roll back repair; backups at ${staging}: ${rollbackError.message}`);
    }
    fs.rmSync(staging, { recursive: true, force: true });
    if (error.code === 'EACCES' || error.code === 'EPERM') throw permissionError(resources);
    if (error.status) throw Error('macOS could not validate restored signature. Reinstall Antigravity.');
    throw error;
  }
  fs.rmSync(staging, { recursive: true, force: true });
}

function main() {
  let action = process.argv[2];
  if (action === 'uninstall') action = 'restore';
  if (!['install', 'restore', 'verify', 'status'].includes(action)) {
    throw Error('Use install, verify, status, restore, or uninstall');
  }

  const resolved = resolveArchive();
  if (!resolved || !isFile(resolved)) throw Error(`Antigravity was not found at ${resolved}`);

  const realPath = process.platform === 'darwin' ? fs.realpathSync(resolved) : resolved;
  const macBundle = signedMacBundle(realPath) || signedMacBundle(resolved);
  const archive = macBundle ? path.join(macBundle, 'Contents', 'Resources', 'app.asar') : resolved;
  const appDir = appDirOf(archive);
  const backup = `${archive}.agy-wallpaper.backup`;
  const receipt = `${archive}.agy-wallpaper.json`;

  if (action === 'install' && macBundle) {
    throw Error('Installation is unavailable for signed macOS Antigravity builds (breaks code signature).');
  }

  const current = fs.readFileSync(archive);
  const digest = sha256(current);
  const r = readReceipt(receipt, backup);

  if (action === 'restore') {
    if (macBundle) {
      if (!r) {
        execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', macBundle], { stdio: 'pipe' });
        console.log('Antigravity already has a valid macOS signature.');
        return;
      }
      if (digest !== r.original && digest !== r.patched) throw Error('App changed since installation.');
      if (digest !== r.original && !isFile(backup)) throw Error('No backup found.');
      const orig = digest === r.original ? current : fs.readFileSync(backup);
      if (sha256(orig) !== r.original) throw Error('Backup checksum mismatch');
      restoreMacBundle(macBundle, archive, current, orig);
      console.log('Original Antigravity restored.');
      return;
    }

    if (!r || !fs.existsSync(backup)) throw Error('No agy-wallpaper backup found');
    if (digest === r.original) {
      console.log('Original app is already restored.');
      return;
    }
    if (digest !== r.patched) {
      throw Error('App changed since installation (likely an app update). Nothing to restore.');
    }
    const origBytes = fs.readFileSync(backup);
    if (sha256(origBytes) !== r.original) throw Error('Backup checksum mismatch');
    replaceAtomic(origBytes, archive);
    console.log(`Original Antigravity ${r.version || ''} restored.`.trim());
    return;
  }

  let original = current;
  let state = 'not installed';
  if (r && digest === r.patched) {
    if (!fs.existsSync(backup)) throw Error('agy-wallpaper is installed but backup is missing');
    original = fs.readFileSync(backup);
    if (sha256(original) !== r.original) throw Error('Backup checksum mismatch');
    state = 'installed';
  } else if (r && digest !== r.original) {
    state = 'removed by an app update';
  }

  // If the legacy upstream mod is installed and has its backup intact, inspect/verify can reference it cleanly.
  const legacyReceiptPath = `${archive}.ascii-wallpapers.json`;
  const legacyBackupPath = `${archive}.ascii-wallpapers.backup`;
  let legacyNote = '';
  if (state === 'not installed' && fs.existsSync(legacyReceiptPath) && fs.existsSync(legacyBackupPath)) {
    try {
      const lr = JSON.parse(fs.readFileSync(legacyReceiptPath, 'utf8'));
      if (lr?.patched === digest) {
        legacyNote = `Legacy ascii-wallpapers (${lr.modVersion || 'unknown'}) is currently active. Restore ${legacyBackupPath} to app.asar before installing agy-wallpaper.`;
        if (action === 'verify' || action === 'status') {
          const lb = fs.readFileSync(legacyBackupPath);
          if (sha256(lb) === lr.original) original = lb;
        }
      }
    } catch {}
  }

  const scenesSource = fs.readFileSync(path.join(__dirname, 'src', 'scenes.js'), 'utf8');
  const preloadSource = fs.readFileSync(path.join(__dirname, 'src', 'preload.js'), 'utf8');
  const mainSource = fs.readFileSync(path.join(__dirname, 'src', 'main.js'), 'utf8');

  const preloadAddon = `${scenesSource}\n${preloadSource}`;
  const report = inspect(original, preloadAddon, mainSource, appDir);
  const label = `Antigravity ${report.version}`;

  if (legacyNote) console.warn(`Note: ${legacyNote}`);
  for (const w of report.warnings) console.warn(`Note: ${w}.`);

  if (action === 'status') {
    console.log(`${label}: agy-wallpaper ${state}${r ? ` (installed ${r.installedAt})` : ''}.`);
    console.log(
      macBundle
        ? 'Unavailable for signed macOS builds.'
        : report.errors.length
        ? `Cannot patch:\n - ${report.errors.join('\n - ')}`
        : 'Ready to patch.'
    );
    return;
  }

  if (report.errors.length) {
    throw Error(`Cannot patch ${label}:\n - ${report.errors.join('\n - ')}`);
  }

  const patched = repack(original, preloadAddon, mainSource);
  if (action === 'verify') {
    console.log(`${label}: archive rebuild verified with all SHA-256 hashes intact. No files modified.`);
    return;
  }

  if (digest === sha256(patched)) {
    console.log(`Latest agy-wallpaper is already installed for ${label}; checksum verified.`);
    return;
  }

  let modVersion = '1.0.0';
  try {
    modVersion = String(JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '1.0.0');
  } catch {}

  let createdBackup = false;
  let movedOld = '';
  let swapped = false;
  try {
    if (fs.existsSync(backup) && sha256(fs.readFileSync(backup)) !== sha256(original)) {
      const old = `${backup}.${r?.version || 'previous'}-${Date.now()}`;
      try {
        fs.renameSync(backup, old);
      } catch (e) {
        if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(old);
        throw e;
      }
      movedOld = old;
    }
    if (!fs.existsSync(backup)) {
      try {
        fs.writeFileSync(backup, original, { flag: 'wx' });
      } catch (e) {
        if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(backup);
        throw e;
      }
      createdBackup = true;
    }

    const nextReceipt = {
      version: report.version,
      modVersion,
      original: sha256(original),
      patched: sha256(patched),
      installedAt: new Date().toISOString(),
      backup
    };
    replaceAtomic(patched, archive);
    swapped = true;
    writeAtomic(receipt, JSON.stringify(nextReceipt, null, 2));
    if (movedOld) console.log(`Kept previous backup at ${movedOld}`);
    console.log(`Installed agy-wallpaper for ${label}. Original archive backed up at ${backup}`);
  } catch (e) {
    if (swapped) {
      try {
        replaceAtomic(original, archive);
      } catch {}
    }
    if (createdBackup) {
      try {
        fs.unlinkSync(backup);
      } catch {}
    }
    if (movedOld) {
      try {
        fs.renameSync(movedOld, backup);
      } catch {}
    }
    throw e;
  }
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

module.exports = {
  MARKER,
  LEGACY_MARKER,
  resolveArchive,
  parseAsar,
  entries,
  packedText,
  scanFuseWire,
  asarIntegrityFuse,
  compiles,
  inspect,
  repack,
  replaceAtomic,
  permissionError,
  main
};
