const config = require('./config');
const { syncOnce } = require('./syncService');

let running = false;

async function runSync() {
  if (running) {
    console.log('Sincronización omitida: ya hay un proceso en curso.');
    return;
  }
  running = true;
  const start = Date.now();
  try {
    console.log(`[sync] Inicio de sincronización ${new Date().toISOString()}`);
    const result = await syncOnce();
    const duration = ((Date.now() - start) / 1000).toFixed(1);
    const remoteCount = result.remoteFilesCount ?? 'n/d';
    const fileDeleteErrorsCount = result.fileDeleteErrors ? result.fileDeleteErrors.length : 0;
    const dirDeleteErrorsCount = result.directoryDeleteErrors
      ? result.directoryDeleteErrors.length
      : 0;
    console.log(
      `[sync] Finalizado en ${duration}s. Local: ${result.localFilesCount}, ` +
        `Remoto: ${remoteCount}, Subidos: ${result.uploaded}, Eliminados archivos: ${result.deletedFiles}, ` +
        `Eliminados directorios: ${result.deletedDirectories}, Pendientes: ${result.pending.length}, ` +
        `Errores subida: ${result.errors.length}, Errores borrado archivos: ${fileDeleteErrorsCount}, ` +
        `Errores borrado directorios: ${dirDeleteErrorsCount}`
    );
    if (result.errors.length) {
      console.error('[sync] Errores encontrados:');
      for (const issue of result.errors) {
        console.error(`  - ${issue.file}: ${issue.error.message}`);
      }
    }
    if (fileDeleteErrorsCount) {
      console.error('[sync] Errores al eliminar:');
      for (const issue of result.fileDeleteErrors) {
        console.error(`  - ${issue.file}: ${issue.error.message}`);
      }
    }
    if (dirDeleteErrorsCount) {
      console.error('[sync] Errores al eliminar directorios:');
      for (const issue of result.directoryDeleteErrors) {
        console.error(`  - ${issue.directory}: ${issue.error.message}`);
      }
    }
  } catch (error) {
    console.error('[sync] Error no controlado:', error);
  } finally {
    running = false;
  }
}

async function main() {
  console.log('Servicio de sincronización Bunny.net');
  console.log(`Directorio local: ${config.localRoot}`);
  console.log(`Zona de storage: ${config.storageZoneName}`);
  console.log(`Host: ${config.host}`);

  await runSync();

  if (process.env.SYNC_RUN_ONCE === 'true') {
    return;
  }

  console.log(`Intervalo de sincronización: ${config.syncIntervalMs / 1000}s`);
  setInterval(() => {
    runSync().catch((error) => {
      console.error('[sync] Error en ejecución programada:', error);
    });
  }, config.syncIntervalMs);
}

main().catch((error) => {
  console.error('No se pudo iniciar el servicio de sincronización:', error);
  process.exitCode = 1;
});

