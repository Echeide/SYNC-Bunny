# Servicio de sincronización con Bunny.net

Este servicio en Node sincroniza de forma periódica el contenido del directorio `uploads` con el almacenamiento de Bunny.net empleando la [Storage API de Bunny.net](https://docs.bunny.net/reference/storage-api).

## Requisitos previos

- Node.js 18 o superior.
- Acceso a un **Storage Zone** en Bunny.net y su contraseña (se usa como `AccessKey`).

## Configuración

1. Copia el archivo `env.sample` a `.env` y rellena los valores necesarios:

   ```bash
   cp env.sample .env
   ```

   En `.env` debes especificar al menos:

   - `BUNNY_STORAGE_ACCESS_KEY`: la contraseña del storage zone (`363971a7-d5a8-49c2-824106bddcad-bb2a-478f`).
   - `BUNNY_STORAGE_ZONE`: nombre de la zona (por defecto `quizfun`).
   - `BUNNY_STORAGE_HOST`: host según la región (por defecto `ny.storage.bunnycdn.com`).
   - `LOCAL_UPLOADS_DIR`: ruta al directorio local que se sincroniza (por defecto `./uploads`).

   Opcionalmente ajusta:

   - `BUNNY_STORAGE_BASE_DIR`: carpeta destino en el storage (`/uploads/`). Si no se define y `LOCAL_UPLOADS_DIR` apunta a una subcarpeta dentro de `uploads`, el servicio añadirá automáticamente ese sufijo. Por ejemplo, con `LOCAL_UPLOADS_DIR=./uploads/Demo`, el destino por defecto será `/uploads/Demo/`.
   - `SYNC_INTERVAL_MS`: intervalo entre sincronizaciones en milisegundos (por defecto 5 minutos).
   - `SYNC_MAX_CONCURRENCY`: número máximo de subidas concurrentes.
   - `SYNC_RETRY_COUNT`: reintentos por archivo ante fallos temporales.
   - `SYNC_STATE_FILE`: ruta del archivo local donde se guarda el estado de sincronización (por defecto `.bunny-sync-state.json`).
   - `SYNC_USE_REMOTE_INVENTORY`: ajusta a `true` para forzar que en cada ejecución se liste todo el storage remoto (útil para auditorías puntuales, desactivado por defecto).
   - `SYNC_BOOTSTRAP_REMOTE`: controla si la primera ejecución debe listar el storage remoto completo para inicializar el estado (por defecto `true`). Ponlo en `false` si prefieres confiar solo en la subida local inicial.

2. Instala las dependencias:

   ```bash
   npm install
   ```

## Uso

- **Ejecución continua** (sincronización periódica):

  ```bash
  npm start
  ```

  El servicio lanza una sincronización inmediata y programa las siguientes según el intervalo configurado.

- **Ejecución única** (ideal para pruebas o cron jobs externos):

  ```bash
  npm run sync:once
  ```

Durante la sincronización se listan los archivos locales y remotos. Se suben únicamente aquellos que no existen en el storage o cuya longitud difiere. El registro en consola reporta cuántos archivos se detectan, cuántos se suben y los posibles errores.

El servicio mantiene un archivo de estado (por defecto `.bunny-sync-state.json`) donde guarda los metadatos de los archivos ya sincronizados (tamaño y fecha de modificación). Así evita recorrer el árbol remoto completo en ejecuciones posteriores: si el estado está vacío se realizará, salvo que desactives `SYNC_BOOTSTRAP_REMOTE`, un listado integral una única vez para inicializarlo, por lo que la primera ejecución puede tardar más.

Las eliminaciones también se sincronizan de local a Bunny.net: cuando un archivo desaparece del árbol local, el servicio envía una petición `DELETE` a la Storage API y elimina la entrada del estado local si la operación tiene éxito (o si el archivo ya no existe en el CDN). Cuando un directorio queda vacío (porque no existe en local o porque se han eliminado todos sus archivos), se intenta borrar el directorio remoto desde el nivel más profundo hacia arriba. Los errores de borrado se reportan aparte para reintentar en ejecuciones posteriores.

## Notas técnicas

- Las peticiones a Bunny.net incluyen la cabecera `AccessKey` tal como indica la documentación oficial.
- La API crea automáticamente los directorios remotos cuando se sube un archivo a una ruta inexistente.
- Los archivos y carpetas que empiezan por punto (ocultos) se ignoran de la sincronización.
- Si se está ejecutando una sincronización y llega otra ejecución programada, ésta se omite para evitar solapamientos.

## Próximos pasos sugeridos

- Añadir pruebas automatizadas para los casos de comparación local/remoto.
- Persistir un registro histórico de sincronizaciones (por ejemplo, en un archivo JSON o base de datos ligera).
- Integrar un sistema de notificaciones en caso de errores reiterados.

