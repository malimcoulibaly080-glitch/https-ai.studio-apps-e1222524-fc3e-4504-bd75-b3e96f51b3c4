import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  mtime?: Date;
}

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.backups',
  '.aistudio',
  '.playwright-cli',
  'dist',
  'dev-dist',
  '.next',
  'coverage',
  'build',
  'Pods',
  '.gradle',
  '.cache',
]);

const EXCLUDED_EXACT_PATHS = new Set([
  '.DS_Store',
  'Thumbs.db',
  'firebase-applet-config.json',
  'firebase_applet_config.xml',
]);

const EXCLUDED_SECRET_EXTENSIONS = ['.pem', '.key', '.p12', '.jks', '.keystore', '.mobileprovision', '.log'];

/**
 * Determines whether a project-relative POSIX path is safe to include in an admin source export ZIP.
 * Strictly blocks all runtime secret files (.env, keys, keystores) and build/dependency caches.
 */
export function shouldIncludeInProjectZip(relPosixPath: string): boolean {
  const normalized = String(relPosixPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return false;

  const segments = normalized.split('/');
  const baseName = segments[segments.length - 1] || '';

  if (segments.some((seg) => EXCLUDED_DIRS.has(seg))) return false;
  if (normalized.startsWith('public/assets/aistudio/')) return false;
  if (EXCLUDED_EXACT_PATHS.has(baseName)) return false;

  // Exclude all .env* files except .env.example
  if ((baseName === '.env' || baseName.startsWith('.env.')) && baseName !== '.env.example') {
    return false;
  }

  const lower = baseName.toLowerCase();
  if (EXCLUDED_SECRET_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return false;
  }

  return true;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Pure Node.js PKZIP archive generator (DEFLATE / STORE, UTF-8 filenames, zero external tools).
 */
export function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawData = entry.data;
    const crc = computeCrc32(rawData);

    const compressedCandidate = rawData.length > 0 ? zlib.deflateRawSync(rawData, { level: 6 }) : rawData;
    const useDeflate = rawData.length > 0 && compressedCandidate.length < rawData.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressedCandidate : rawData;

    const { dosTime, dosDate } = encodeDosDateTime(entry.mtime || new Date());
    const utf8Flag = 0x0800;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(utf8Flag, 6); // UTF-8 filename encoding
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(utf8Flag, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk start
    centralHeader.writeUInt16LE(0, 36); // Internal attrs
    centralHeader.writeUInt32LE(0, 38); // External attrs
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024;

export function collectProjectZipEntries(rootDir: string): ZipEntryInput[] {
  const entries: ZipEntryInput[] = [];

  const walk = (absDir: string, relDir: string) => {
    const dirItems = fs.readdirSync(absDir, { withFileTypes: true });
    dirItems.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of dirItems) {
      const relPosix = relDir ? `${relDir}/${item.name}` : item.name;
      if (!shouldIncludeInProjectZip(relPosix)) continue;

      const absItem = path.join(absDir, item.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(absItem);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        walk(absItem, relPosix);
      } else if (stat.isFile() && stat.size <= MAX_ZIP_ENTRY_BYTES) {
        entries.push({
          name: `bko-livraison/${relPosix}`,
          data: fs.readFileSync(absItem),
          mtime: stat.mtime,
        });
      }
    }
  };

  walk(rootDir, '');
  return entries;
}
