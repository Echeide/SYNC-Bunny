const fs = require('fs/promises');
const path = require('path');
const config = require('./config');

const stateFilePath = path.resolve(config.stateFile);

let loaded = false;
let dirty = false;
let state = {
  files: {},
};

function normalizeRelative(relativePath) {
  return relativePath.split(path.sep).join('/');
}

async function ensureLoaded() {
  if (loaded) {
    return state;
  }
  try {
    const contents = await fs.readFile(stateFilePath, 'utf8');
    const parsed = JSON.parse(contents);
    if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
      state = {
        files: parsed.files,
      };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`[state] No se pudo leer ${stateFilePath}: ${error.message}. Se iniciará un estado vacío.`);
    }
  }
  loaded = true;
  return state;
}

async function getState() {
  await ensureLoaded();
  return state;
}

async function getEntry(relativePath) {
  await ensureLoaded();
  const key = normalizeRelative(relativePath);
  return state.files[key] ?? null;
}

async function markSynced(relativePath, data) {
  await ensureLoaded();
  const key = normalizeRelative(relativePath);
  const record = {
    size: data.size,
    mtimeMs: data.mtimeMs,
    syncedAt: data.syncedAt ?? Date.now(),
  };
  state.files[key] = record;
  dirty = true;
  return record;
}

async function removeEntry(relativePath) {
  await ensureLoaded();
  const key = normalizeRelative(relativePath);
  if (state.files[key]) {
    delete state.files[key];
    dirty = true;
  }
}

async function persist() {
  await ensureLoaded();
  if (!dirty) {
    return;
  }
  const dir = path.dirname(stateFilePath);
  await fs.mkdir(dir, { recursive: true });
  const payload = JSON.stringify(state, null, 2);
  await fs.writeFile(stateFilePath, `${payload}\n`, 'utf8');
  dirty = false;
}

module.exports = {
  getState,
  getEntry,
  markSynced,
  removeEntry,
  persist,
};

