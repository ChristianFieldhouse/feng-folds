import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Mail,
  Paperclip,
  Settings,
  X,
} from 'lucide-react';
import type { GeneratedFile } from '../utils/exportUtils';
import { bundleFilesToZip } from '../utils/zipUtils';
import {
  createGmailDraft,
  downloadEmlDraft,
  getConfiguredGoogleClientId,
  getDefaultGmailRecipient,
  getEnvGoogleClientId,
  GmailDraftResult,
  InlineEmailImage,
  plainTextToEmailHtml,
  saveDefaultGmailRecipient,
  saveGoogleClientId,
} from '../utils/gmailDraft';

export interface GmailDraftAttachmentSelection {
  includePdf: boolean;
  includeDxf: boolean;
  includeStep: boolean;
}

export interface IsoPreviewItem {
  label: string;
  blob: Blob;
}

interface GmailDraftModalProps {
  open: boolean;
  onClose: () => void;
  partTitle?: string;
  webViewUrl?: string;
  defaultSubject: string;
  defaultBody: string;
  hasStepOption?: boolean;
  defaultIncludeStep?: boolean;
  stepLabel?: string;
  buildAttachments: (selection: GmailDraftAttachmentSelection) => Promise<GeneratedFile[]>;
  buildIsoPreview?: () => Promise<Blob | null>;
  buildIsoPreviews?: () => Promise<IsoPreviewItem[]>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GmailDraftModal: React.FC<GmailDraftModalProps> = ({
  open,
  onClose,
  partTitle,
  webViewUrl,
  defaultSubject,
  defaultBody,
  hasStepOption = false,
  defaultIncludeStep = false,
  stepLabel = '3D Solid (.step)',
  buildAttachments,
  buildIsoPreview,
  buildIsoPreviews,
}) => {
  const envClientId = getEnvGoogleClientId();
  const [clientId, setClientId] = useState<string>(() => getConfiguredGoogleClientId());
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  const [to, setTo] = useState<string>(() => getDefaultGmailRecipient());
  const [subject, setSubject] = useState<string>(defaultSubject);
  const [body, setBody] = useState<string>(defaultBody);

  const [includePdf, setIncludePdf] = useState(true);
  const [includeDxf, setIncludeDxf] = useState(true);
  const [includeStep, setIncludeStep] = useState(defaultIncludeStep);
  const hasIsoSupport = Boolean(buildIsoPreview || buildIsoPreviews);
  const [includeIsoImage, setIncludeIsoImage] = useState(hasIsoSupport);
  const [includeWebView, setIncludeWebView] = useState(false);
  const [isoItems, setIsoItems] = useState<Array<{ label: string; blob: Blob; url: string }>>([]);

  const [status, setStatus] = useState<'idle' | 'building' | 'uploading' | 'eml' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [emlDownloadedName, setEmlDownloadedName] = useState<string | null>(null);
  const [result, setResult] = useState<{
    draft: GmailDraftResult;
    files: Array<{ filename: string; size: number }>;
  } | null>(null);

  // Refresh defaults each time the modal opens
  useEffect(() => {
    if (!open) return;
    setSubject(defaultSubject);
    setBody(defaultBody);
    setIncludeIsoImage(Boolean(buildIsoPreview || buildIsoPreviews));
    setIncludeWebView(false);
    setError(null);
    setEmlDownloadedName(null);
    setResult(null);
    setStatus('idle');
    const configured = getConfiguredGoogleClientId();
    setClientId(configured);
    setShowConfig(false);

    let cancelled = false;
    const createdUrls: string[] = [];
    setIsoItems([]);

    const loadPreviews = async () => {
      try {
        let items: IsoPreviewItem[] = [];
        if (buildIsoPreviews) {
          items = await buildIsoPreviews();
        } else if (buildIsoPreview) {
          const blob = await buildIsoPreview();
          if (blob) {
            items = [{ label: partTitle || 'Isometric 3D Preview', blob }];
          }
        }
        if (cancelled) return;
        const withUrls = items.map((item) => {
          const url = URL.createObjectURL(item.blob);
          createdUrls.push(url);
          return { ...item, url };
        });
        setIsoItems(withUrls);
      } catch {
        // Ignore snapshot errors
      }
    };

    if (buildIsoPreviews || buildIsoPreview) {
      loadPreviews();
    }

    return () => {
      cancelled = true;
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [open, defaultSubject, defaultBody, buildIsoPreview, buildIsoPreviews, partTitle]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && status !== 'building' && status !== 'uploading' && status !== 'eml') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, status, onClose]);

  if (!open) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const isBusy = status === 'building' || status === 'uploading' || status === 'eml';
  const hasAnyAttachment = includePdf || includeDxf || (hasStepOption && includeStep);

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(origin);
      setCopiedOrigin(true);
      setTimeout(() => setCopiedOrigin(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const buildZippedAttachment = async (): Promise<{
    zipFile: GeneratedFile;
    includedNames: string[];
  }> => {
    const rawFiles = await buildAttachments({
      includePdf,
      includeDxf,
      includeStep: hasStepOption && includeStep,
    });
    const zipFile = await bundleFilesToZip(rawFiles, partTitle || subject || 'fabrication_files');
    return { zipFile, includedNames: rawFiles.map((f) => f.filename) };
  };

  const buildEmailContent = async (): Promise<{
    htmlBody: string;
    inlineImages: InlineEmailImage[];
  }> => {
    let activeItems: IsoPreviewItem[] = isoItems.map(({ label, blob }) => ({ label, blob }));
    if (includeIsoImage && activeItems.length === 0) {
      if (buildIsoPreviews) {
        activeItems = await buildIsoPreviews();
      } else if (buildIsoPreview) {
        const blob = await buildIsoPreview();
        if (blob) activeItems = [{ label: partTitle || 'Isometric 3D Preview', blob }];
      }
    }

    const inlineImages: InlineEmailImage[] = includeIsoImage
      ? activeItems.map((item, idx) => ({
          cid: `iso-preview-${idx + 1}@feng-folds`,
          blob: item.blob,
          filename: `isometric_preview_${idx + 1}.png`,
          mimeType: 'image/png',
        }))
      : [];

    const htmlBody = plainTextToEmailHtml(body, {
      webViewUrl: includeWebView && webViewUrl ? webViewUrl : undefined,
      inlineImages: includeIsoImage
        ? activeItems.map((item, idx) => ({
            cid: `iso-preview-${idx + 1}@feng-folds`,
            alt: `${item.label} — Isometric 3D Preview`,
          }))
        : [],
    });
    return { htmlBody, inlineImages };
  };

  const handleDownloadEml = async () => {
    setError(null);
    setEmlDownloadedName(null);
    saveDefaultGmailRecipient(to);

    try {
      setStatus('eml');
      const [{ zipFile }, { htmlBody, inlineImages }] = await Promise.all([
        buildZippedAttachment(),
        buildEmailContent(),
      ]);

      const filename = await downloadEmlDraft({
        to,
        subject: subject.trim() || defaultSubject,
        body,
        htmlBody,
        inlineImages,
        attachments: [zipFile],
        filenameBase: partTitle,
      });

      setEmlDownloadedName(filename);
      setStatus('idle');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Failed to generate .eml draft.');
    }
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setEmlDownloadedName(null);

    const activeClientId = (envClientId || clientId).trim();
    if (!activeClientId) {
      setShowConfig(true);
      setError('Enter your Google OAuth Web Client ID first to connect Gmail.');
      return;
    }

    if (!envClientId) {
      saveGoogleClientId(activeClientId);
    }
    saveDefaultGmailRecipient(to);

    try {
      setStatus('building');
      const [{ zipFile }, { htmlBody, inlineImages }] = await Promise.all([
        buildZippedAttachment(),
        buildEmailContent(),
      ]);

      setStatus('uploading');
      const draft = await createGmailDraft({
        clientId: activeClientId,
        to,
        subject: subject.trim() || defaultSubject,
        body,
        htmlBody,
        inlineImages,
        attachments: [zipFile],
      });

      setResult({
        draft,
        files: [{ filename: zipFile.filename, size: zipFile.blob.size }],
      });
      setStatus('done');

      // Try opening the draft directly in Gmail (fallback button is also rendered in case of popup blocker)
      window.open(draft.gmailUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Failed to create Gmail draft.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs sm:p-4"
      onClick={() => !isBusy && onClose()}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-700/90 bg-slate-900 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Draft Email</h2>
              <p className="text-[11px] text-slate-400">
                Save to Gmail or download an .eml draft for Outlook / Apple Mail
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {!envClientId && (
              <button
                type="button"
                onClick={() => setShowConfig((v) => !v)}
                className={`rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white ${
                  showConfig ? 'bg-slate-800 text-emerald-400' : ''
                }`}
                title="Google OAuth Client ID settings"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <form onSubmit={handleCreateDraft} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="space-y-3.5 p-4 text-xs">
            {/* One-time Google OAuth Client ID setup */}
            {showConfig && !envClientId && (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-amber-300">
                    One-time Google OAuth Client ID
                  </span>
                  {clientId.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        saveGoogleClientId(clientId);
                        setShowConfig(false);
                      }}
                      className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      Save &amp; Hide
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="1234567890-xxxx.apps.googleusercontent.com"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <div className="space-y-1 text-[11px] leading-relaxed text-slate-400">
                  <p>
                    In Google Cloud Console: enable <strong className="text-slate-200">Gmail API</strong>,
                    create an <strong className="text-slate-200">OAuth 2.0 Web Client ID</strong>, and add
                    this site to <strong className="text-slate-200">Authorized JavaScript origins</strong>:
                  </p>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 truncate rounded bg-slate-950 px-2 py-1 font-mono text-[11px] text-emerald-300">
                      {origin}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyOrigin}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-slate-500"
                    >
                      {copiedOrigin ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Success state */}
            {result ? (
              <div className="space-y-3 rounded-lg border border-emerald-600/40 bg-emerald-950/30 p-3.5">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-semibold text-emerald-200">
                      Gmail draft created!
                    </p>
                    <p className="text-[11px] text-slate-300">
                      Your draft is saved in Gmail with {result.files.length} attachment
                      {result.files.length === 1 ? '' : 's'}:
                    </p>
                    <ul className="mt-1.5 space-y-1">
                      {result.files.map((f) => (
                        <li
                          key={f.filename}
                          className="flex items-center justify-between rounded bg-slate-950/60 px-2 py-1 font-mono text-[11px] text-slate-200"
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <Paperclip className="h-3 w-3 shrink-0 text-emerald-400" />
                            <span className="truncate">{f.filename}</span>
                          </span>
                          <span className="ml-2 shrink-0 text-slate-400">
                            {formatBytes(f.size)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={result.draft.gmailUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Draft in Gmail
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setResult(null);
                      setStatus('idle');
                    }}
                    className="rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
                  >
                    Draft Another
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* To */}
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-slate-300">
                    To <span className="text-slate-500">(optional — remembered for next time)</span>
                  </span>
                  <input
                    type="text"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="fabricator@example.com"
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                {/* Subject */}
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-slate-300">Subject</span>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    required
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                {/* Body */}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="email-draft-body" className="text-[11px] font-medium text-slate-300">
                      Message
                    </label>
                    <div className="flex items-center gap-3">
                      {hasIsoSupport && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300 hover:text-white">
                          <input
                            type="checkbox"
                            checked={includeIsoImage}
                            onChange={(e) => setIncludeIsoImage(e.target.checked)}
                            className="accent-emerald-500"
                          />
                          <span>
                            Inline 3D isometric{isoItems.length > 1 ? `s (${isoItems.length})` : ' image'}
                          </span>
                        </label>
                      )}
                      {webViewUrl && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400 hover:text-slate-200">
                          <input
                            type="checkbox"
                            checked={includeWebView}
                            onChange={(e) => setIncludeWebView(e.target.checked)}
                            className="accent-emerald-500"
                          />
                          <span>(web view) link</span>
                        </label>
                      )}
                    </div>
                  </div>
                  <textarea
                    id="email-draft-body"
                    rows={6}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className="w-full resize-y rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  {includeIsoImage && isoItems.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950/70 p-2">
                      {isoItems.map((item, idx) => (
                        <div
                          key={`${item.label}-${idx}`}
                          className="shrink-0 overflow-hidden rounded border border-slate-700/80 bg-slate-50 p-1"
                          title={item.label}
                        >
                          <img
                            src={item.url}
                            alt={item.label}
                            className="h-24 w-auto max-w-[200px] rounded object-contain"
                          />
                          {isoItems.length > 1 && (
                            <p className="mt-0.5 max-w-[160px] truncate text-center text-[10px] font-medium text-slate-700">
                              {idx + 1}. {item.label}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Attachments */}
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                    <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                    Files to bundle in <code className="text-emerald-400">.zip</code>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500">
                      <input
                        type="checkbox"
                        checked={includePdf}
                        onChange={(e) => setIncludePdf(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span>A3 Drawing (.pdf)</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500">
                      <input
                        type="checkbox"
                        checked={includeDxf}
                        onChange={(e) => setIncludeDxf(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span>Flat Pattern (.dxf)</span>
                    </label>
                    {hasStepOption && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500">
                        <input
                          type="checkbox"
                          checked={includeStep}
                          onChange={(e) => setIncludeStep(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        <span>{stepLabel}</span>
                      </label>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* .eml download confirmation */}
            {emlDownloadedName && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-600/40 bg-emerald-950/30 px-3 py-2 text-[11px] text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  Downloaded <code className="font-mono text-emerald-100">{emlDownloadedName}</code> —
                  double-click it to open as an editable draft in Outlook, Apple Mail, or Thunderbird.
                </span>
              </div>
            )}

            {/* Error message */}
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-700/60 bg-rose-950/40 px-3 py-2 text-[11px] text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Footer actions */}
          {!result && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3">
              <button
                type="button"
                disabled={isBusy || !hasAnyAttachment}
                onClick={handleDownloadEml}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-sky-300 transition hover:border-sky-500/60 hover:text-sky-200 disabled:opacity-50"
                title="Download an .eml draft file with attachments — double-click to open in Outlook, Apple Mail, or Thunderbird (no login required)"
              >
                {status === 'eml' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Building .eml…
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    Outlook / Mail (.eml)
                  </>
                )}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onClose}
                  className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isBusy || !hasAnyAttachment}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {status === 'building' || status === 'uploading' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {status === 'building' ? 'Generating files…' : 'Saving to Gmail…'}
                    </>
                  ) : (
                    <>
                      <Mail className="h-3.5 w-3.5" />
                      Create Gmail Draft
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
