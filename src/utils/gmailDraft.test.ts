import { describe, expect, it } from 'vitest';
import {
  buildMultipartMimeMessage,
  encodeBase64Url,
  plainTextToEmailHtml,
} from './gmailDraft';

describe('gmailDraft MIME builder', () => {
  it('builds a valid multipart/mixed RFC 2822 message with PDF and DXF attachments', async () => {
    const pdfBlob = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], {
      type: 'application/pdf',
    });
    const dxfBlob = new Blob(['0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'], {
      type: 'application/dxf',
    });

    const mime = await buildMultipartMimeMessage({
      to: 'laser@example.com',
      subject: 'Pressing Quote — 500 × 210 mm',
      body: 'Hi,\n\nPlease find attached the A3 drawing (PDF) and flat pattern (DXF).\n',
      attachments: [
        { blob: pdfBlob, filename: 'Cill_Flashing.pdf', mimeType: 'application/pdf' },
        { blob: dxfBlob, filename: 'Cill_Flashing_flat.dxf', mimeType: 'application/dxf' },
      ],
      boundary: 'TEST_BOUNDARY_123',
    });

    expect(mime).toContain('To: laser@example.com\r\n');
    // Subject has non-ASCII em-dash & multiplication sign, so it should be UTF-8 base64 encoded
    expect(mime).toContain('Subject: =?UTF-8?B?');
    expect(mime).toContain('MIME-Version: 1.0\r\n');
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="TEST_BOUNDARY_123"\r\n');
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"\r\n');
    expect(mime).toContain('Content-Type: application/pdf; name="Cill_Flashing.pdf"\r\n');
    expect(mime).toContain('Content-Disposition: attachment; filename="Cill_Flashing.pdf"\r\n');
    expect(mime).toContain('JVBERi0xLjQ='); // base64("%PDF-1.4")
    expect(mime).toContain('Content-Type: application/dxf; name="Cill_Flashing_flat.dxf"\r\n');
    expect(mime).toContain('--TEST_BOUNDARY_123--\r\n');

    // Verify base64url encoding strips +, /, =
    const raw = encodeBase64Url(new TextEncoder().encode(mime));
    expect(raw).not.toMatch(/[+/=]/);
  });

  it('omits To header when recipient is empty and keeps ASCII subjects plain', async () => {
    const mime = await buildMultipartMimeMessage({
      to: '   ',
      subject: 'Part 101 Fabrication Files',
      body: 'Attached.',
      attachments: [],
      boundary: 'B1',
    });

    expect(mime).not.toContain('To:');
    expect(mime).not.toContain('X-Unsent:');
    expect(mime).toContain('Subject: Part 101 Fabrication Files\r\n');
  });

  it('includes X-Unsent: 1 header when building an .eml draft for Outlook / Apple Mail', async () => {
    const mime = await buildMultipartMimeMessage({
      to: 'fab@example.com',
      subject: 'Outlook Draft Test',
      body: 'Please quote.',
      attachments: [],
      boundary: 'B2',
      unsent: true,
    });

    expect(mime.startsWith('X-Unsent: 1\r\n')).toBe(true);
    expect(mime).toContain('To: fab@example.com\r\n');
  });

  it('builds multipart/related + alternative with inline isometric image and optional (web view) link', async () => {
    const htmlBody = plainTextToEmailHtml(
      'Hi,\n\nPart: Cill <Flashing>\nMaterial: Aluminium\n\nThanks,',
      {
        webViewUrl: 'https://feng-folds.web.app/#p=abc123',
        inlineImageCid: 'iso-preview@feng-folds',
        inlineImageAlt: 'Cill Flashing — Isometric',
      }
    );

    expect(htmlBody).toContain('Part: Cill &lt;Flashing&gt; <a href="https://feng-folds.web.app/#p=abc123"');
    expect(htmlBody).toContain('>(web view)</a>');
    expect(htmlBody).toContain('<img src="cid:iso-preview@feng-folds"');

    const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const mime = await buildMultipartMimeMessage({
      to: 'fab@example.com',
      subject: 'HTML + Inline Image Test',
      body: 'Hi,\n\nPart: Cill <Flashing>\n\nThanks,',
      htmlBody,
      inlineImages: [
        {
          cid: 'iso-preview@feng-folds',
          blob: pngBlob,
          filename: 'isometric_preview.png',
          mimeType: 'image/png',
        },
      ],
      attachments: [],
      boundary: 'B3',
    });

    expect(mime).toContain('Content-Type: multipart/related; boundary="B3_REL"\r\n');
    expect(mime).toContain('Content-Type: multipart/alternative; boundary="B3_ALT"\r\n');
    expect(mime).toContain('Content-ID: <iso-preview@feng-folds>\r\n');
    expect(mime).toContain('Content-Disposition: inline; filename="isometric_preview.png"\r\n');
    expect(mime).toContain('--B3_REL--\r\n');
  });

  it('places one inline isometric image beneath each numbered design in batch emails', () => {
    const html = plainTextToEmailHtml(
      'Hi,\n\n1. Left Bracket — 3mm\n2. Right Bracket — 3mm\n\nKind regards,\nAPF',
      {
        inlineImages: [
          { cid: 'iso-1@feng-folds', alt: 'Left Bracket' },
          { cid: 'iso-2@feng-folds', alt: 'Right Bracket' },
        ],
      }
    );

    const p1 = html.indexOf('1. Left Bracket');
    const img1 = html.indexOf('cid:iso-1@feng-folds');
    const p2 = html.indexOf('2. Right Bracket');
    const img2 = html.indexOf('cid:iso-2@feng-folds');
    const signoff = html.indexOf('Kind regards,');

    expect(p1).toBeGreaterThan(-1);
    expect(img1).toBeGreaterThan(p1);
    expect(p2).toBeGreaterThan(img1);
    expect(img2).toBeGreaterThan(p2);
    expect(signoff).toBeGreaterThan(img2);
  });
});
