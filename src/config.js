const path = require('path');
const dotenv = require('dotenv');

const envFile = process.env.ENV_PATH || path.resolve(process.cwd(), '.env');
dotenv.config({ path: envFile, override: false });

const required = ['BUNNY_STORAGE_ACCESS_KEY'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(
    `Faltan variables de entorno requeridas: ${missing.join(', ')}. ` +
      'Crea un archivo .env (o establece las variables en tu entorno) con las credenciales del storage.'
  );
}

const normalizeDir = (value, defaultValue) => {
  const resolved = value ?? defaultValue;
  if (!resolved) {
    throw new Error('No se pudo resolver la ruta del directorio local a sincronizar.');
  }
  return path.resolve(resolved);
};

const projectUploadsRoot = path.resolve(process.cwd(), 'uploads');
const localRoot = normalizeDir(process.env.LOCAL_UPLOADS_DIR, projectUploadsRoot);

function resolveDefaultRemoteDir() {
  if (process.env.BUNNY_STORAGE_BASE_DIR) {
    return process.env.BUNNY_STORAGE_BASE_DIR;
  }

  if (localRoot === projectUploadsRoot) {
    return '/uploads/';
  }

  if (localRoot.startsWith(`${projectUploadsRoot}${path.sep}`)) {
    const suffix = localRoot
      .slice(projectUploadsRoot.length + 1)
      .split(path.sep)
      .join('/');
    return `/uploads/${suffix}/`;
  }

  return '/';
}

const config = {
  localRoot,
  storageZoneName: process.env.BUNNY_STORAGE_ZONE ?? 'quizfun',
  accessKey: process.env.BUNNY_STORAGE_ACCESS_KEY,
  host: process.env.BUNNY_STORAGE_HOST ?? 'ny.storage.bunnycdn.com',
  baseRemoteDir: resolveDefaultRemoteDir(),
  syncIntervalMs: Number(process.env.SYNC_INTERVAL_MS ?? 5 * 60 * 1000),
  maxConcurrentUploads: Number(process.env.SYNC_MAX_CONCURRENCY ?? 4),
  retryCount: Number(process.env.SYNC_RETRY_COUNT ?? 2),
  useRemoteInventory: process.env.SYNC_USE_REMOTE_INVENTORY === 'true',
  stateFile: path.resolve(
    process.cwd(),
    process.env.SYNC_STATE_FILE ?? '.bunny-sync-state.json'
  ),
  bootstrapRemoteInventory: process.env.SYNC_BOOTSTRAP_REMOTE !== 'false',
};

if (!config.baseRemoteDir.startsWith('/')) {
  config.baseRemoteDir = `/${config.baseRemoteDir}`;
}
if (!config.baseRemoteDir.endsWith('/')) {
  config.baseRemoteDir = `${config.baseRemoteDir}/`;
}

module.exports = config;

