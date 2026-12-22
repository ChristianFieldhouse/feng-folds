import { jsPDF } from 'jspdf';
import 'svg2pdf.js';
import { ComputedPressing, PartParams, PressingProject, SheetMetalPart, TitleBlockInfo } from '../types';
import { generateFlatPatternDXF, generateSheetMetalFlatDXF } from '../geometry/dxfExport';
import { generatePressingSTEP } from '../geometry/stepExport';
import { SHEET_H, SHEET_W } from '../components/DrawingSheetSVG';
import {
  buildDxfFilename,
  buildFabricationFilename,
  buildStepFilename,
  FabricationFilenameMeta,
} from './filenameUtils';

export { buildDxfFilename, buildFabricationFilename, buildStepFilename };
export type { FabricationFilenameMeta };

function safeFilename(title: string, ext: string): string {
  const base = (title || 'pressing')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${base || 'pressing'}.${ext}`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface GeneratedFile {
  blob: Blob;
  filename: string;
  mimeType: string;
}

/**
 * Generates the live A3 SVG drawing sheet as a crisp vector A3 PDF blob (420 x 297 mm).
 */
async function appendDrawing(doc: jsPDF, svgEl: SVGSVGElement) {
  // Clone SVG so we can set explicit mm dimensions and strip any interactive hover artifacts
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('width', `${SHEET_W}mm`);
  clone.setAttribute('height', `${SHEET_H}mm`);

  // Ensure any <image> tags have data URLs so svg2pdf embeds them cleanly
  const images = Array.from(clone.querySelectorAll('image'));
  await Promise.all(
    images.map(async (img) => {
      const href = img.getAttribute('href') || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (href && !href.startsWith('data:')) {
        try {
          const resp = await fetch(href);
          const blob = await resp.blob();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          img.setAttribute('href', dataUrl);
        } catch {
          // Keep original href if fetch fails
        }
      }
    })
  );

  await doc.svg(clone, {
    x: 0,
    y: 0,
    width: SHEET_W,
    height: SHEET_H,
  });

}

function drawingDocument() {
  return new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3', compress: true });
}

export async function exportAssemblyPDF(count: number, render: (i: number) => SVGSVGElement, title: string) {
  const doc = drawingDocument();
  for (let i=0; i<count; i++) {
    if (i) doc.addPage('a3', 'landscape');
    await appendDrawing(doc, render(i));
  }
  triggerDownload(doc.output('blob'), safeFilename(title, 'pdf'));
}

export async function buildDrawingPDFBlob(svgEl: SVGSVGElement, title: string): Promise<GeneratedFile> {
  const doc = drawingDocument();
  await appendDrawing(doc, svgEl);
  const blob = doc.output('blob');
  return {
    blob,
    filename: safeFilename(title, 'pdf'),
    mimeType: 'application/pdf',
  };
}

/**
 * Exports the live A3 SVG drawing sheet as a crisp vector A3 PDF (420 x 297 mm).
 */
export async function exportDrawingToPDF(
  svgEl: SVGSVGElement,
  title: string
): Promise<void> {
  const { blob, filename } = await buildDrawingPDFBlob(svgEl, title);
  triggerDownload(blob, filename);
}

export function exportDrawingToSVG(svgEl: SVGSVGElement, title: string): void {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', `${SHEET_W}mm`);
  clone.setAttribute('height', `${SHEET_H}mm`);
  const serializer = new XMLSerializer();
  const source = '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(clone);
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, safeFilename(title, 'svg'));
}

export function buildFlatPatternDXFBlob(
  pressing: ComputedPressing,
  title: string,
  meta?: FabricationFilenameMeta
): GeneratedFile {
  const dxf = generateFlatPatternDXF(pressing);
  const mimeType = 'application/dxf';
  return {
    blob: new Blob([dxf], { type: mimeType }),
    filename: buildDxfFilename(title, meta),
    mimeType,
  };
}

export function exportFlatPatternToDXF(
  pressing: ComputedPressing,
  title: string,
  meta?: FabricationFilenameMeta
): void {
  const { blob, filename } = buildFlatPatternDXFBlob(pressing, title, meta);
  triggerDownload(blob, filename);
}

export function buildSheetMetalFlatDXFBlob(
  part: SheetMetalPart,
  title: string,
  meta?: FabricationFilenameMeta
): GeneratedFile {
  const dxf = generateSheetMetalFlatDXF(part);
  const mimeType = 'application/dxf';
  return {
    blob: new Blob([dxf], { type: mimeType }),
    filename: buildDxfFilename(title, meta),
    mimeType,
  };
}

export function exportSheetMetalFlatToDXF(
  part: SheetMetalPart,
  title: string,
  meta?: FabricationFilenameMeta
): void {
  const { blob, filename } = buildSheetMetalFlatDXFBlob(part, title, meta);
  triggerDownload(blob, filename);
}

export function buildPressingSTEPBlob(
  pressing: ComputedPressing,
  part: PartParams,
  title: string,
  qty?: number
): GeneratedFile {
  const step = generatePressingSTEP(pressing, part, title);
  const mimeType = 'application/step';
  return {
    blob: new Blob([step], { type: `${mimeType};charset=utf-8` }),
    filename: buildStepFilename(title, {
      thicknessMm: part.thickness,
      material: part.material,
      qty: qty ?? 1,
    }),
    mimeType,
  };
}

export function exportPressingToSTEP(
  pressing: ComputedPressing,
  part: PartParams,
  title: string,
  qty?: number
): void {
  const { blob, filename } = buildPressingSTEPBlob(pressing, part, title, qty);
  triggerDownload(blob, filename);
}

export function encodeProjectToHash(project: PressingProject): string {
  const json = JSON.stringify(project);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return '#p=' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeProjectFromHash(hash: string): PressingProject | null {
  if (!hash.startsWith('#p=')) return null;
  try {
    const b64 = hash.slice(3).replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as PressingProject;
    if (Array.isArray(parsed.sections) && parsed.part && parsed.titleBlock) {
      // Backwards-compatible defaults for links shared before end-cut fields existed
      parsed.part.leftEndCut = parsed.part.leftEndCut ?? 'square';
      parsed.part.rightEndCut = parsed.part.rightEndCut ?? 'square';
      parsed.part.endCutAngle = parsed.part.endCutAngle ?? 45;
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export interface StoredSheetMetalTab {
  fileKey: string;
  solidIndex: number;
  material: string;
  densityKgPerM3: number;
  finish: string;
  kFactor: number;
  titleBlock: TitleBlockInfo;
  fileName: string;
}

const SM_TAB_PREFIX = 'feng_sm_tab_';
const SM_FILE_PREFIX = 'feng_sm_file_';

function pruneStoragePrefix(prefix: string, maxKeep: number) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    keys.sort(); // timestamp-prefixed keys sort oldest-first
    while (keys.length > maxKeep) {
      const oldest = keys.shift();
      if (oldest) localStorage.removeItem(oldest);
    }
  } catch {
    // ignore storage access errors
  }
}

export function storeStepFileForTabs(stepText: string): string {
  const fileKey = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  try {
    pruneStoragePrefix(SM_FILE_PREFIX, 2);
    localStorage.setItem(`${SM_FILE_PREFIX}${fileKey}`, stepText);
  } catch {
    // If STEP is larger than localStorage quota, prune aggressively and retry once
    pruneStoragePrefix(SM_FILE_PREFIX, 0);
    pruneStoragePrefix(SM_TAB_PREFIX, 0);
    try {
      localStorage.setItem(`${SM_FILE_PREFIX}${fileKey}`, stepText);
    } catch {
      // ignore
    }
  }
  return fileKey;
}

export function saveSheetMetalTabPayload(payload: StoredSheetMetalTab): string {
  const tabId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  try {
    pruneStoragePrefix(SM_TAB_PREFIX, 10);
    localStorage.setItem(`${SM_TAB_PREFIX}${tabId}`, JSON.stringify(payload));
  } catch {
    // ignore
  }
  return `#unfold=${tabId}`;
}

export function loadSheetMetalTabPayload(
  tabId: string
): (StoredSheetMetalTab & { stepText: string }) | null {
  try {
    const raw = localStorage.getItem(`${SM_TAB_PREFIX}${tabId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSheetMetalTab;
    const stepText = localStorage.getItem(`${SM_FILE_PREFIX}${parsed.fileKey}`);
    if (!stepText) return null;
    return { ...parsed, stepText };
  } catch {
    return null;
  }
}
