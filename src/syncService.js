const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const config = require('./config');
const stateStore = require('./stateStore');

const { fetch } = globalThis;

const LOCAL_ROOT = config.localRoot;
const REMOTE_ROOT = normalizeRemoteDir(config.baseRemoteDir);

function normalizeRemoteDir(dir) {
  let value = dir;
  if (!value.startsWith('/')) {
    value = `/${value}`;
  }
  if (!value.endsWith('/')) {
    value = `${value}/`;
  }
  return value;
}

function remotePathFromRelative(relativePath) {
  return REMOTE_ROOT + relativePath.split(path.sep).join('/');
}

function normalizeRelativePath(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function collectParentDirectories(relativePath, targetSet) {
  const normalized = normalizeRelativePath(relativePath);
  const parts = normalized.split('/');
  parts.pop();
  while (parts.length) {
    targetSet.add(parts.join('/'));
    parts.pop();
  }
}

async function deleteRemoteDirectory(relativePath, attempt = 0) {
  const remotePath = ensureTrailingSlash(remotePathFromRelative(relativePath));
  const url = buildRemoteUrl(remotePath);

  let response;
  try {
    response = await fetch(url, {
      method: 'DELETE',
      headers: {
        AccessKey: config.accessKey,
      },
    });
  } catch (error) {
    if (attempt < config.retryCount) {
      return deleteRemoteDirectory(relativePath, attempt + 1);
    }
    throw new Error(`Error de red eliminando directorio ${relativePath}: ${error.message}`);
  }

  if (response.status === 404) {
    return;
  }

  if (!response.ok) {
    const body = await response.text();
    if (attempt < config.retryCount) {
      return deleteRemoteDirectory(relativePath, attempt + 1);
    }
    throw new Error(
      `Error ${response.status} eliminando directorio ${relativePath}: ${body}`
    );
  }
}

async function deleteRemoteFile(relativePath, attempt = 0) {
  const remotePath = remotePathFromRelative(relativePath);
  const url = buildRemoteUrl(remotePath);

  let response;
  try {
    response = await fetch(url, {
      method: 'DELETE',
      headers: {
        AccessKey: config.accessKey,
      },
    });
  } catch (error) {
    if (attempt < config.retryCount) {
      return deleteRemoteFile(relativePath, attempt + 1);
    }
    throw new Error(`Error de red eliminando ${relativePath}: ${error.message}`);
  }

  if (response.status === 404) {
    return;
  }

  if (!response.ok) {
    const body = await response.text();
    if (attempt < config.retryCount) {
      return deleteRemoteFile(relativePath, attempt + 1);
    }
    throw new Error(`Error ${response.status} eliminando ${relativePath}: ${body}`);
  }
}

async function scanLocalEntries(rootDir = LOCAL_ROOT) {
  const files = [];
  const directories = new Set();

  let stats;
  try {
    stats = await fsp.stat(rootDir);
  } catch (error) {
    throw new Error(`No se puede acceder al directorio local ${rootDir}: ${error.message}`);
  }

  if (!stats.isDirectory()) {
    throw new Error(`La ruta configurada (${rootDir}) no es un directorio.`);
  }

  async function walk(currentDir) {
    const relativeDir = path.relative(rootDir, currentDir);
    if (relativeDir) {
      directories.add(normalizeRelativePath(relativeDir));
    }

    const entries = await fsp.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue; // Ignorar archivos y carpetas ocultas
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const stats = await fsp.stat(fullPath);
        const relativePath = path.relative(rootDir, fullPath);
        files.push({
          fullPath,
          relativePath,
          size: stats.size,
          mtimeMs: stats.mtimeMs,
        });
      }
    }
  }

  await walk(rootDir);
  return { files, directories };
}

async function listLocalFiles(rootDir = LOCAL_ROOT) {
  const { files } = await scanLocalEntries(rootDir);
  return files;
}

async function listRemoteFiles(baseDir = REMOTE_ROOT) {
  const queue = [baseDir];
  const files = new Map();
  const directories = new Set();

  while (queue.length) {
    const currentDir = queue.shift();
    const url = buildRemoteUrl(currentDir);
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          AccessKey: config.accessKey,
        },
      });
    } catch (error) {
      throw new Error(`No se pudo conectar con Bunny.net (${error.message})`);
    }

    if (response.status === 404) {
      continue; // El directorio aún no existe en el storage.
    }

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Error al listar ${currentDir}: ${response.status} ${body}`);
    }

    const entries = await response.json();
    for (const entry of entries) {
      const { ObjectName, IsDirectory, Length, Path: entryPath } = entry;
      const composedPath = ensureTrailingSlash(entryPath) + ObjectName;
      if (IsDirectory) {
        const directoryRemotePath = `${composedPath}/`;
        const relativeDir = toRelativeRemotePath(directoryRemotePath).replace(/\/+$/, '');
        if (relativeDir) {
          directories.add(relativeDir);
        }
        queue.push(directoryRemotePath);
        continue;
      }
      const remoteRelative = toRelativeRemotePath(composedPath);
      files.set(remoteRelative, {
        length: Length,
        fullRemotePath: composedPath,
      });
    }
  }

  return { files, directories };
}

function ensureTrailingSlash(value) {
  if (value.endsWith('/')) {
    return value;
  }
  return `${value}/`;
}

function toRelativeRemotePath(remotePath) {
  const normalized = ensureStartsWithSlash(remotePath);
  const baseNormalized = ensureStartsWithSlash(REMOTE_ROOT);
  if (!normalized.startsWith(baseNormalized)) {
    return normalized.replace(/^\/+/, '');
  }
  return normalized.slice(baseNormalized.length);
}

function ensureStartsWithSlash(value) {
  return value.startsWith('/') ? value : `/${value}`;
}

function buildRemoteUrl(remotePath) {
  const normalized = remotePath.replace(/^\/+/, '');
  return `https://${config.host}/${config.storageZoneName}/${normalized}`;
}

async function detectPendingUploads({ remoteInventory, state } = {}) {
  const { files: localFiles, directories: localDirectoriesSet } = await scanLocalEntries();
  const localSet = new Set();
  const pending = [];
  const alreadySynced = [];
  const staleSet = new Set();

  const remoteFiles = remoteInventory ? remoteInventory.files : null;
  const remoteDirectories = remoteInventory ? remoteInventory.directories : new Set();

  for (const localFile of localFiles) {
    const remoteRelative = normalizeRelativePath(localFile.relativePath);
    localSet.add(remoteRelative);
    const stateEntry = state.files[remoteRelative];
    const remoteInfo = remoteFiles ? remoteFiles.get(remoteRelative) : null;

    const matchesState = Boolean(
      stateEntry &&
        stateEntry.size === localFile.size &&
        Math.round(stateEntry.mtimeMs) === Math.round(localFile.mtimeMs)
    );

    if (remoteInfo) {
      if (remoteInfo.length === localFile.size) {
        alreadySynced.push({
          relativePath: remoteRelative,
          size: localFile.size,
          mtimeMs: localFile.mtimeMs,
        });
        continue;
      }
    } else if (matchesState) {
      alreadySynced.push({
        relativePath: remoteRelative,
        size: localFile.size,
        mtimeMs: localFile.mtimeMs,
      });
      continue;
    }

    pending.push(localFile);
  }

  for (const key of Object.keys(state.files)) {
    if (!localSet.has(key)) {
      staleSet.add(key);
    }
  }

  if (remoteFiles) {
    for (const remoteRelative of remoteFiles.keys()) {
      if (!localSet.has(remoteRelative)) {
        staleSet.add(remoteRelative);
      }
    }
  }

  const remoteOnlyDirectories = new Set();
  if (remoteDirectories && remoteDirectories.size) {
    for (const dir of remoteDirectories) {
      if (dir && !localDirectoriesSet.has(dir)) {
        remoteOnlyDirectories.add(dir);
      }
    }
  }

  return {
    localFilesCount: localFiles.length,
    remoteFilesCount: remoteFiles ? remoteFiles.size : undefined,
    pending,
    alreadySynced,
    staleEntries: Array.from(staleSet),
    localDirectories: localDirectoriesSet,
    remoteOnlyDirectories,
  };
}

async function uploadFile({ fullPath, relativePath, size }, attempt = 0) {
  const remotePath = remotePathFromRelative(relativePath);
  const url = buildRemoteUrl(remotePath);
  const stream = fs.createReadStream(fullPath);

  const headers = {
    AccessKey: config.accessKey,
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(size),
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'PUT',
      headers,
      body: stream,
      duplex: 'half',
    });
  } catch (error) {
    stream.destroy();
    if (attempt < config.retryCount) {
      return uploadFile({ fullPath, relativePath, size }, attempt + 1);
    }
    throw new Error(`Error de red subiendo ${relativePath}: ${error.message}`);
  }

  if (!response.ok) {
    const body = await response.text();
    if (attempt < config.retryCount) {
      return uploadFile({ fullPath, relativePath, size }, attempt + 1);
    }
    throw new Error(`Error ${response.status} subiendo ${relativePath}: ${body}`);
  }
}

async function uploadPendingFiles(pending) {
  if (!pending.length) {
    return { uploaded: 0, errors: [] };
  }

  const errors = [];
  let uploadedCount = 0;
  for (let i = 0; i < pending.length; i += config.maxConcurrentUploads) {
    const chunk = pending.slice(i, i + config.maxConcurrentUploads);
    await Promise.all(
      chunk.map(async (file) => {
        try {
          await uploadFile(file);
          await stateStore.markSynced(normalizeRelativePath(file.relativePath), {
            size: file.size,
            mtimeMs: file.mtimeMs,
          });
          uploadedCount += 1;
        } catch (error) {
          errors.push({ file: file.relativePath, error });
        }
      })
    );
  }

  return { uploaded: uploadedCount, errors };
}

async function deleteRemoteFiles(staleEntries) {
  if (!staleEntries.length) {
    return { deleted: 0, errors: [], directoryCandidates: [] };
  }

  const errors = [];
  let deleted = 0;
  const directoryCandidates = new Set();

  for (const relativePath of staleEntries) {
    try {
      await deleteRemoteFile(relativePath);
      await stateStore.removeEntry(relativePath);
      deleted += 1;
      collectParentDirectories(relativePath, directoryCandidates);
    } catch (error) {
      errors.push({ file: relativePath, error });
    }
  }

  return { deleted, errors, directoryCandidates: Array.from(directoryCandidates) };
}

async function deleteRemoteDirectories(candidateDirectories, localDirectoriesSet) {
  if (!candidateDirectories.length) {
    return { deleted: 0, errors: [] };
  }

  const errors = [];
  let deleted = 0;

  const unique = Array.from(
    new Set(candidateDirectories.filter((dir) => dir && !localDirectoriesSet.has(dir)))
  );

  unique.sort((a, b) => b.split('/').length - a.split('/').length);

  for (const directory of unique) {
    try {
      await deleteRemoteDirectory(directory);
      deleted += 1;
    } catch (error) {
      errors.push({ directory, error });
    }
  }

  return { deleted, errors };
}

async function syncOnce() {
  const state = await stateStore.getState();
  let remoteInventory = null;
  const shouldBootstrap =
    config.bootstrapRemoteInventory && Object.keys(state.files ?? {}).length === 0;
  if (config.useRemoteInventory || shouldBootstrap) {
    remoteInventory = await listRemoteFiles();
  }
  const detection = await detectPendingUploads({ remoteInventory, state });

  if (detection.alreadySynced.length) {
    await Promise.all(
      detection.alreadySynced.map((entry) =>
        stateStore.markSynced(entry.relativePath, {
          size: entry.size,
          mtimeMs: entry.mtimeMs,
          syncedAt: Date.now(),
        })
      )
    );
  }

  let deletionOutcome = { deleted: 0, errors: [], directoryCandidates: [] };
  if (detection.staleEntries.length) {
    deletionOutcome = await deleteRemoteFiles(detection.staleEntries);
  }

  const { uploaded, errors } = await uploadPendingFiles(detection.pending);

  const directoryDeletionCandidates = new Set(detection.remoteOnlyDirectories || []);
  for (const dir of deletionOutcome.directoryCandidates) {
    directoryDeletionCandidates.add(dir);
  }

  const directoryDeletionOutcome = await deleteRemoteDirectories(
    Array.from(directoryDeletionCandidates),
    detection.localDirectories || new Set()
  );

  await stateStore.persist();

  return {
    ...detection,
    remoteFilesCount:
      detection.remoteFilesCount ?? (remoteInventory ? remoteInventory.files.size : undefined),
    uploaded,
    errors,
    deletedFiles: deletionOutcome.deleted,
    fileDeleteErrors: deletionOutcome.errors,
    deletedDirectories: directoryDeletionOutcome.deleted,
    directoryDeleteErrors: directoryDeletionOutcome.errors,
  };
}

module.exports = {
  detectPendingUploads,
  syncOnce,
  listLocalFiles,
  listRemoteFiles,
};

