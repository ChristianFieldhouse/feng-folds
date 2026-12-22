import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundleFilesToZip, crc32 } from './zipUtils';

describe('zipUtils', () => {
  it('computes standard IEEE CRC-32', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('creates a valid ZIP archive readable by standard unzip / Python zipfile', async () => {
    const pdfContent = '%PDF-1.4\n' + 'A'.repeat(500) + '\n%%EOF\n';
    const dxfContent = '0\nSECTION\n2\nENTITIES\n0\nLINE\n0\nENDSEC\n0\nEOF\n';

    const zipped = await bundleFilesToZip(
      [
        {
          blob: new Blob([pdfContent], { type: 'application/pdf' }),
          filename: 'Cill_Flashing.pdf',
          mimeType: 'application/pdf',
        },
        {
          blob: new Blob([dxfContent], { type: 'application/dxf' }),
          filename: 'Cill_Flashing_flat.dxf',
          mimeType: 'application/dxf',
        },
      ],
      'Cill Flashing'
    );

    expect(zipped.filename).toBe('Cill_Flashing.zip');
    expect(zipped.mimeType).toBe('application/zip');

    // Write to a temp file and verify integrity & exact extracted contents with Python zipfile
    const tmpZip = path.join(os.tmpdir(), `feng_folds_test_${Date.now()}.zip`);
    try {
      fs.writeFileSync(tmpZip, Buffer.from(await zipped.blob.arrayBuffer()));
      const out = execFileSync(
        'python3',
        [
          '-c',
          [
            'import json, sys, zipfile',
            'with zipfile.ZipFile(sys.argv[1], "r") as z:',
            '    assert z.testzip() is None',
            '    print(json.dumps({n: z.read(n).decode("utf-8") for n in z.namelist()}))',
          ].join('\n'),
          tmpZip,
        ],
        { encoding: 'utf8' }
      );
      const extracted = JSON.parse(out) as Record<string, string>;
      expect(extracted['Cill_Flashing.pdf']).toBe(pdfContent);
      expect(extracted['Cill_Flashing_flat.dxf']).toBe(dxfContent);
    } finally {
      if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
    }
  });
});
