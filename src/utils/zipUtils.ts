import type { GeneratedFile } from './exportUtils';

// Precomputed standard IEEE 802.3 CRC-32 table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function tryDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || bytes.length < 64) {
    return null;
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const writePromise = writer.write(copy).then(() => writer.close());
    const resp = new Response(cs.readable);
    const compressed = new Uint8Array(await resp.arrayBuffer());
    await writePromise;
    return compressed.length < bytes.length ? compressed : null;
  } catch {
    return null;
  }
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function sanitizeZipFilename(name: string): string {
  const base = (name || 'fabrication_files')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${base || 'fabrication_files'}.zip`;
}

/**
 * Bundles one or more GeneratedFiles into a standard PKZIP archive (.zip)
 * using deflate-raw when beneficial (with automatic STORE fallback).
 */
export async function bundleFilesToZip(
  files: GeneratedFile[],
  archiveTitle: string
): Promise<GeneratedFile> {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime(new Date());

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const rawBytes = new Uint8Array(await file.blob.arrayBuffer());
    const nameBytes = encoder.encode(file.filename);
    const checksum = crc32(rawBytes);

    const deflated = await tryDeflateRaw(rawBytes);
    const method = deflated ? 8 : 0; // 8 = DEFLATE, 0 = STORE
    const payload = deflated ?? rawBytes;

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(localHeader.buffer);
    ldv.setUint32(0, 0x04034b50, true); // Local file header signature
    ldv.setUint16(4, 20, true);         // Version needed to extract (2.0)
    ldv.setUint16(6, 0x0800, true);     // General purpose bit flag (UTF-8 filename)
    ldv.setUint16(8, method, true);     // Compression method
    ldv.setUint16(10, dosTime, true);   // Last mod file time
    ldv.setUint16(12, dosDate, true);   // Last mod file date
    ldv.setUint32(14, checksum, true);  // CRC-32
    ldv.setUint32(18, payload.length, true);   // Compressed size
    ldv.setUint32(22, rawBytes.length, true);  // Uncompressed size
    ldv.setUint16(26, nameBytes.length, true); // File name length
    ldv.setUint16(28, 0, true);         // Extra field length
    localHeader.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(centralHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true); // Central file header signature
    cdv.setUint16(4, 20, true);         // Version made by
    cdv.setUint16(6, 20, true);         // Version needed to extract
    cdv.setUint16(8, 0x0800, true);     // UTF-8 filename flag
    cdv.setUint16(10, method, true);    // Compression method
    cdv.setUint16(12, dosTime, true);   // Last mod file time
    cdv.setUint16(14, dosDate, true);   // Last mod file date
    cdv.setUint32(16, checksum, true);  // CRC-32
    cdv.setUint32(20, payload.length, true);   // Compressed size
    cdv.setUint32(24, rawBytes.length, true);  // Uncompressed size
    cdv.setUint16(28, nameBytes.length, true); // File name length
    cdv.setUint16(30, 0, true);         // Extra field length
    cdv.setUint16(32, 0, true);         // File comment length
    cdv.setUint16(34, 0, true);         // Disk number start
    cdv.setUint16(36, 0, true);         // Internal file attributes
    cdv.setUint32(38, 0, true);         // External file attributes
    cdv.setUint32(42, offset, true);    // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const part of centralParts) centralDirSize += part.length;

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);          // EOCD signature
  edv.setUint16(4, 0, true);                   // Disk number
  edv.setUint16(6, 0, true);                   // Disk with central dir
  edv.setUint16(8, files.length, true);        // Entries on this disk
  edv.setUint16(10, files.length, true);       // Total entries
  edv.setUint32(12, centralDirSize, true);     // Size of central directory
  edv.setUint32(16, centralDirOffset, true);   // Offset of start of central directory
  edv.setUint16(20, 0, true);                  // Comment length

  const totalLength = centralDirOffset + centralDirSize + eocd.length;
  const archive = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  archive.set(eocd, cursor);

  return {
    blob: new Blob([archive], { type: 'application/zip' }),
    filename: sanitizeZipFilename(archiveTitle),
    mimeType: 'application/zip',
  };
}
