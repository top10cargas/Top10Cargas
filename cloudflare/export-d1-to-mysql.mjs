#!/usr/bin/env node
/**
 * Convierte un dump SQLite exportado de Cloudflare D1 (`wrangler d1 export`)
 * a un archivo .sql compatible con MySQL / MariaDB (InfinityFree phpMyAdmin).
 *
 * Uso:
 *   npx wrangler d1 export top10cargas-db --remote --output=d1-dump.sql
 *   node cloudflare/export-d1-to-mysql.mjs d1-dump.sql infinityfree/d1-migrated-mysql.sql
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const inputPath = process.argv[2];
const outputPath = process.argv[3] || path.resolve(__dirname, '../infinityfree/d1-migrated-mysql.sql');
const baseSchemaPath = path.resolve(__dirname, '../infinityfree/database_mysql.sql');

if (!inputPath) {
  console.error('Uso: node cloudflare/export-d1-to-mysql.mjs <archivo-d1.sql> [salida-mysql.sql]');
  process.exit(1);
}

if (!fs.existsSync(inputPath)) {
  console.error(`Archivo no encontrado: ${inputPath}`);
  process.exit(1);
}

const baseSchema = fs.existsSync(baseSchemaPath)
  ? fs.readFileSync(baseSchemaPath, 'utf8')
  : '';

const rawDump = fs.readFileSync(inputPath, 'utf8');

// Separa sentencias SQL respetando comillas simples
function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "'" && inSingleQuote && next === "'") {
      current += "''";
      i++;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = !inSingleQuote;
    }
    if (ch === ';' && !inSingleQuote) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const statements = splitSqlStatements(rawDump);
const insertStatements = [];

for (const stmt of statements) {
  // Ignorar comandos exclusivos de SQLite / DDL (el DDL MySQL ya viene de database_mysql.sql)
  if (!/^INSERT\s+INTO\s+/i.test(stmt)) continue;
  if (/sqlite_sequence/i.test(stmt)) continue;

  // Convierte INSERT INTO "tabla" ("col1",...) VALUES (...) -> INSERT IGNORE INTO `tabla` (`col1`,...) VALUES (...)
  const converted = stmt
    .replace(/^INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+"?([a-zA-Z0-9_]+)"?/i, 'INSERT IGNORE INTO `$1`')
    .replace(/^INSERT\s+IGNORE\s+INTO\s+(`[^`]+`)\s*\(([^)]+)\)/i, (_, tbl, cols) => {
      const cleanCols = cols.replace(/"([a-zA-Z0-9_]+)"/g, '`$1`');
      return `INSERT IGNORE INTO ${tbl} (${cleanCols})`;
    });

  insertStatements.push(converted + ';');
}

const outputContent = [
  baseSchema.trim(),
  '',
  '-- ============================================================',
  `-- DATOS EXPORTADOS DESDE CLOUDFLARE D1 (${new Date().toISOString()})`,
  `-- Total de registros INSERT: ${insertStatements.length}`,
  '-- ============================================================',
  '',
  ...insertStatements,
  ''
].join('\n');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, outputContent, 'utf8');

console.log(`✅ Archivo MySQL generado en: ${outputPath}`);
console.log(`📦 Registros INSERT convertidos: ${insertStatements.length}`);
