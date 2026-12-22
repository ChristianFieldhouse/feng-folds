import type { GeneratedFile } from './exportUtils';

const GMAIL_COMPOSE_SCOPE = 'https://www.googleapis.com/auth/gmail.compose';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const STORAGE_CLIENT_ID_KEY = 'feng_folds_google_client_id';
const STORAGE_DEFAULT_TO_KEY = 'feng_folds_gmail_default_to';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenError {
  type?: string;
  message?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: GoogleTokenError) => void;
  }) => GoogleTokenClient;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

export interface InlineEmailImage {
  cid: string;
  blob: Blob;
  filename: string;
  mimeType: string;
}

export interface GmailDraftRequest {
  clientId: string;
  to: string;
  subject: string;
  body: string;
  htmlBody?: string;
  inlineImages?: InlineEmailImage[];
  attachments: GeneratedFile[];
}

export interface GmailDraftResult {
  draftId: string;
  messageId: string;
  gmailUrl: string;
}

let cachedToken: { clientId: string; token: string; expiresAt: number } | null = null;
let gisLoadPromise: Promise<void> | null = null;

export function getEnvGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function getConfiguredGoogleClientId(): string {
  const fromEnv = getEnvGoogleClientId();
  if (fromEnv) return fromEnv;
  try {
    return (window.localStorage.getItem(STORAGE_CLIENT_ID_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  try {
    if (trimmed) {
      window.localStorage.setItem(STORAGE_CLIENT_ID_KEY, trimmed);
    } else {
      window.localStorage.removeItem(STORAGE_CLIENT_ID_KEY);
    }
  } catch {
    // Ignore storage errors (e.g. private browsing)
  }
  if (cachedToken && cachedToken.clientId !== trimmed) {
    cachedToken = null;
  }
}

export function getDefaultGmailRecipient(): string {
  try {
    return (window.localStorage.getItem(STORAGE_DEFAULT_TO_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveDefaultGmailRecipient(to: string): void {
  try {
    const trimmed = to.trim();
    if (trimmed) {
      window.localStorage.setItem(STORAGE_DEFAULT_TO_KEY, trimmed);
    } else {
      window.localStorage.removeItem(STORAGE_DEFAULT_TO_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearCachedGmailToken(): void {
  cachedToken = null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let bin = '';
    for (let j = 0; j < sub.length; j++) {
      bin += String.fromCharCode(sub[j]);
    }
    parts.push(bin);
  }
  return btoa(parts.join(''));
}

export function encodeBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function wrapBase64(b64: string, width = 76): string {
  if (!b64) return '';
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const bytes = new TextEncoder().encode(clean);
  return `=?UTF-8?B?${bytesToBase64(bytes)}?=`;
}

function sanitizeFilenameForHeader(filename: string): string {
  return filename.replace(/["\\\r\n]/g, '_');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts a plain-text email message into clean HTML, optionally inserting:
 * - a discreet `(web view)` hyperlink on the `Part:` line
 * - one or more inline isometric preview images (`cid:...`):
 *   - for numbered batch lists (`1. ...`, `2. ...`), each image is placed directly below its matching design line
 *   - otherwise, images are placed cleanly right above `Thanks,` / `Kind regards,` (or at the bottom)
 */
export function plainTextToEmailHtml(
  plainText: string,
  options?: {
    webViewUrl?: string;
    inlineImageCid?: string;
    inlineImageAlt?: string;
    inlineImages?: Array<{ cid: string; alt?: string }>;
  }
): string {
  const safeUrl = options?.webViewUrl ? escapeHtml(options.webViewUrl) : '';
  const linkHtml = safeUrl
    ? ` <a href="${safeUrl}" style="color:#059669;text-decoration:underline;">(web view)</a>`
    : '';

  const images: Array<{ cid: string; alt: string }> =
    options?.inlineImages && options.inlineImages.length > 0
      ? options.inlineImages.map((img, idx) => ({
          cid: img.cid,
          alt: img.alt || `Isometric 3D preview ${idx + 1}`,
        }))
      : options?.inlineImageCid
        ? [{ cid: options.inlineImageCid, alt: options.inlineImageAlt || 'Isometric 3D preview' }]
        : [];

  const renderImgBlock = (img: { cid: string; alt: string }, compact: boolean) =>
    `<div style="margin:${compact ? '6px 0 12px 0' : '12px 0'};"><img src="cid:${escapeHtml(img.cid)}" alt="${escapeHtml(img.alt)}" style="display:block;max-width:${compact ? '360px' : '480px'};width:100%;height:auto;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;" /></div>`;

  let insertedLink = false;
  const placedImageIndices = new Set<number>();
  const rawLines = plainText.split(/\r?\n/);
  const htmlParts: string[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    // Before sign-off, place any remaining unplaced inline images
    if (
      images.length > placedImageIndices.size &&
      /^\s*(thanks|regards|cheers|kind regards)[,!.]?\s*$/i.test(line)
    ) {
      for (let idx = 0; idx < images.length; idx++) {
        if (!placedImageIndices.has(idx)) {
          htmlParts.push(renderImgBlock(images[idx], images.length > 1));
          placedImageIndices.add(idx);
        }
      }
    }

    const escaped = escapeHtml(line);
    if (linkHtml && !insertedLink && /^Part:\s+\S/.test(line)) {
      insertedLink = true;
      htmlParts.push(`${escaped}${linkHtml}<br>`);
    } else {
      htmlParts.push(i < rawLines.length - 1 ? `${escaped}<br>` : escaped);
    }

    // For batch numbered part lines ("1. PartName — ..."), insert that part's isometric image directly underneath
    if (images.length > 0) {
      const numMatch = line.match(/^\s*(\d+)\.\s+\S/);
      if (numMatch) {
        const idx = parseInt(numMatch[1], 10) - 1;
        if (idx >= 0 && idx < images.length && !placedImageIndices.has(idx)) {
          htmlParts.push(renderImgBlock(images[idx], images.length > 1));
          placedImageIndices.add(idx);
        }
      }
    }
  }

  // Place any remaining unplaced images at the bottom
  for (let idx = 0; idx < images.length; idx++) {
    if (!placedImageIndices.has(idx)) {
      htmlParts.push(renderImgBlock(images[idx], images.length > 1));
      placedImageIndices.add(idx);
    }
  }

  if (linkHtml && !insertedLink) {
    htmlParts.push(
      `<div style="margin-top:8px;"><a href="${safeUrl}" style="color:#059669;text-decoration:underline;">(web view)</a></div>`
    );
  }

  return (
    `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111827;">` +
    `<div>${htmlParts.join('')}</div>` +
    `</body></html>`
  );
}

export async function buildMultipartMimeMessage(params: {
  to: string;
  subject: string;
  body: string;
  htmlBody?: string;
  inlineImages?: InlineEmailImage[];
  attachments: GeneratedFile[];
  boundary?: string;
  unsent?: boolean;
}): Promise<string> {
  const boundary =
    params.boundary ??
    `----=_FEngFolds_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  const headers: string[] = [];
  if (params.unsent) {
    headers.push('X-Unsent: 1');
  }
  const cleanTo = params.to.replace(/[\r\n]+/g, ' ').trim();
  if (cleanTo) {
    headers.push(`To: ${cleanTo}`);
  }
  headers.push(`Subject: ${encodeHeaderValue(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);

  const sections: string[] = [];
  const bodyBytes = new TextEncoder().encode(params.body);
  const inlineImages = params.inlineImages ?? [];

  if (params.htmlBody) {
    const altBoundary = `${boundary}_ALT`;
    const htmlBytes = new TextEncoder().encode(params.htmlBody);
    const altPart = [
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      `--${altBoundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(bytesToBase64(bodyBytes)),
      `--${altBoundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(bytesToBase64(htmlBytes)),
      `--${altBoundary}--`,
    ].join('\r\n');

    if (inlineImages.length > 0) {
      const relBoundary = `${boundary}_REL`;
      const relParts: string[] = [
        `--${boundary}`,
        `Content-Type: multipart/related; boundary="${relBoundary}"`,
        '',
        `--${relBoundary}`,
        altPart,
      ];
      for (const img of inlineImages) {
        const buf = await img.blob.arrayBuffer();
        const b64 = wrapBase64(bytesToBase64(new Uint8Array(buf)));
        const safeName = sanitizeFilenameForHeader(img.filename);
        relParts.push(
          [
            `--${relBoundary}`,
            `Content-Type: ${img.mimeType}; name="${safeName}"`,
            `Content-ID: <${img.cid}>`,
            `Content-Disposition: inline; filename="${safeName}"`,
            'Content-Transfer-Encoding: base64',
            '',
            b64,
          ].join('\r\n')
        );
      }
      relParts.push(`--${relBoundary}--`);
      sections.push(relParts.join('\r\n'));
    } else {
      sections.push([`--${boundary}`, altPart].join('\r\n'));
    }
  } else {
    // Plain-text body part (UTF-8 base64 so symbols like ×, °, Ø, £ never corrupt)
    sections.push(
      [
        `--${boundary}`,
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(bytesToBase64(bodyBytes)),
      ].join('\r\n')
    );
  }

  // Attachment parts
  for (const att of params.attachments) {
    const buf = await att.blob.arrayBuffer();
    const b64 = wrapBase64(bytesToBase64(new Uint8Array(buf)));
    const safeName = sanitizeFilenameForHeader(att.filename);
    const mimeType = att.mimeType || 'application/octet-stream';
    sections.push(
      [
        `--${boundary}`,
        `Content-Type: ${mimeType}; name="${safeName}"`,
        `Content-Disposition: attachment; filename="${safeName}"`,
        'Content-Transfer-Encoding: base64',
        '',
        b64,
      ].join('\r\n')
    );
  }

  sections.push(`--${boundary}--`);

  return `${headers.join('\r\n')}\r\n\r\n${sections.join('\r\n')}\r\n`;
}

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }
  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Failed to load Google Identity Services script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function requestGmailAccessToken(
  clientId: string,
  forcePrompt = false
): Promise<string> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new Error('Google OAuth Client ID is required.');
  }

  if (
    !forcePrompt &&
    cachedToken &&
    cachedToken.clientId === trimmedId &&
    Date.now() < cachedToken.expiresAt - 60_000
  ) {
    return cachedToken.token;
  }

  await loadGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize properly.');
  }

  return new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: trimmedId,
      scope: GMAIL_COMPOSE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                'Google sign-in was cancelled or did not return an access token.'
            )
          );
          return;
        }
        const ttlMs = (resp.expires_in ?? 3500) * 1000;
        cachedToken = {
          clientId: trimmedId,
          token: resp.access_token,
          expiresAt: Date.now() + ttlMs,
        };
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        if (err.type === 'popup_closed') {
          reject(new Error('Google sign-in popup was closed before completing.'));
        } else if (err.type === 'popup_failed_to_open') {
          reject(new Error('Browser blocked the Google sign-in popup. Please allow popups for this site.'));
        } else {
          reject(new Error(err.message || `Google sign-in failed (${err.type ?? 'unknown error'}).`));
        }
      },
    });

    tokenClient.requestAccessToken({ prompt: forcePrompt ? 'consent' : '' });
  });
}

async function postDraftToGmail(accessToken: string, rawBase64Url: string): Promise<Response> {
  return fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        raw: rawBase64Url,
      },
    }),
  });
}

export async function createGmailDraft(request: GmailDraftRequest): Promise<GmailDraftResult> {
  const mime = await buildMultipartMimeMessage({
    to: request.to,
    subject: request.subject,
    body: request.body,
    htmlBody: request.htmlBody,
    inlineImages: request.inlineImages,
    attachments: request.attachments,
  });
  const raw = encodeBase64Url(new TextEncoder().encode(mime));

  let token = await requestGmailAccessToken(request.clientId, false);
  let resp = await postDraftToGmail(token, raw);

  // If cached token expired or was revoked, refresh once
  if (resp.status === 401) {
    clearCachedGmailToken();
    token = await requestGmailAccessToken(request.clientId, true);
    resp = await postDraftToGmail(token, raw);
  }

  if (!resp.ok) {
    let detail = `Gmail API error (${resp.status})`;
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      if (errJson.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // keep status fallback
    }
    throw new Error(detail);
  }

  const data = (await resp.json()) as {
    id?: string;
    message?: { id?: string };
  };

  const draftId = data.id ?? '';
  const messageId = data.message?.id ?? '';
  const gmailUrl = messageId
    ? `https://mail.google.com/mail/#drafts?compose=${encodeURIComponent(messageId)}`
    : 'https://mail.google.com/mail/#drafts';

  return { draftId, messageId, gmailUrl };
}

export async function downloadEmlDraft(params: {
  to: string;
  subject: string;
  body: string;
  htmlBody?: string;
  inlineImages?: InlineEmailImage[];
  attachments: GeneratedFile[];
  filenameBase?: string;
}): Promise<string> {
  const mime = await buildMultipartMimeMessage({
    to: params.to,
    subject: params.subject,
    body: params.body,
    htmlBody: params.htmlBody,
    inlineImages: params.inlineImages,
    attachments: params.attachments,
    unsent: true,
  });

  const base = (params.filenameBase || params.subject || 'pressing')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const filename = `${base || 'pressing'}_draft.eml`;

  const blob = new Blob([mime], { type: 'message/rfc822;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}
