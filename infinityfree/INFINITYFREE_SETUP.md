# 🐘 Migrar / Importar Base de Datos a InfinityFree (PHP + MySQL)

Como **InfinityFree** usa **MySQL / MariaDB** (y no SQLite como Cloudflare D1), no se puede importar un dump crudo de SQLite directamente en phpMyAdmin sin adaptarlo. Aquí tienes los archivos listos para hacerlo en minutos.

---

## Opción A — Si ya tienes datos en tu base Cloudflare D1

1. Exporta tu base D1 desde la carpeta `cloudflare/`:
   ```bash
   cd cloudflare
   npx wrangler d1 export top10cargas-db --remote --output=d1-dump.sql
   ```
   *(Reemplaza `top10cargas-db` si tu base en Cloudflare tiene otro nombre).*

2. Convierte el archivo SQLite a formato MySQL para InfinityFree:
   ```bash
   node export-d1-to-mysql.mjs d1-dump.sql ../infinityfree/d1-migrated-mysql.sql
   ```

3. Importa **`infinityfree/d1-migrated-mysql.sql`** en **InfinityFree → Control Panel → phpMyAdmin → Seleccionar base de datos → Importar**.

---

## Opción B — Si tu base en D1 está vacía o quieres empezar directo en InfinityFree

Importa directamente el archivo **`infinityfree/database_mysql.sql`** en **InfinityFree → Control Panel → phpMyAdmin → Importar**.

---

## Conectar tu código PHP en InfinityFree

1. En el panel de InfinityFree, entra a **MySQL Databases** y crea (o copia) tu base de datos. Anota:
   - **MySQL Hostname** (ej: `sql305.infinityfree.com`)
   - **Database Name** (ej: `if0_12345678_top10cargas`)
   - **MySQL Username** (ej: `if0_12345678`)
   - **MySQL Password** (tu contraseña de hosting)

2. Abre **`api/db_config.php`** y pega esos 4 datos.

3. Sube toda la carpeta **`api/`** (incluyendo `db_config.php` y `.htaccess`) a **`htdocs/api/`** en InfinityFree mediante el File Manager o FTP.

4. Prueba en tu navegador:
   `https://TU-DOMINIO-INFINITYFREE/api/health.php`
   Debe responder JSON con `"status": "online"` y `"database": "MySQL (InfinityFree)"`.

5. Si tu frontend sigue en GitHub Pages (`top10cargas.com`), abre **`js/config.js`**, coloca:
   ```javascript
   window.TOP10_SERVER_CONFIG = {
     serverUrl: "https://TU-DOMINIO-INFINITYFREE/api"
   };
   ```
   y haz `git push origin main`.
