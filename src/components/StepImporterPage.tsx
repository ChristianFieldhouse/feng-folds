import React, { useMemo, useRef, useState } from 'react';
import {
  buildProjectFromExtractedPart,
  ExtractedStepPart,
  parseStepPressings,
  StepImportDefaults,
} from '../geometry/stepImport';
import { computePressing } from '../geometry/sheetMetal';
import { unfoldStepSheetMetal } from '../geometry/sheetMetalUnfolder';
import { areSheetMetalPartsIdentical } from '../geometry/partDedupe';
import {
  buildDrawingPDFBlob,
  buildFlatPatternDXFBlob,
  buildSheetMetalFlatDXFBlob,
  buildStepFilename,
  encodeProjectToHash,
  exportFlatPatternToDXF,
  exportSheetMetalFlatToDXF,
  GeneratedFile,
  saveSheetMetalTabPayload,
  storeStepFileForTabs,
} from '../utils/exportUtils';
import { MATERIAL_PRESETS, RAL_COLORS, todayFormatted } from '../presets';
import { EarsMode, PressingProject, SheetMetalPart, SheetMetalProject } from '../types';
import { flatCurveToSvgPath } from './SheetMetalFlat2D';
import { DrawingSheetSVG } from './DrawingSheetSVG';
import { SheetMetalDrawingSVG } from './SheetMetalDrawingSVG';
import { AssemblyWorkspace } from './AssemblyWorkspace';
import { analyseMember } from '../geometry/assembly';
import { buildPressingModelGroup } from './Preview3D';
import { buildSheetMetalModelGroup } from './SheetMetalPreview3D';
import { renderIsometricSnapshotPng } from '../utils/studio3D';
import { GmailDraftAttachmentSelection, GmailDraftModal, IsoPreviewItem } from './GmailDraftModal';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FileUp,
  Layers,
  Link2,
  Loader2,
  Mail,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface StepImporterPageProps {
  onOpenProject: (project: PressingProject) => void;
  onOpenSheetMetal: (project: SheetMetalProject) => void;
  onBackToEditor: () => void;
}

interface UploadedStepFile {
  parts: SheetMetalPart[];
  name: string;
  text: string;
  fileKey: string;
}

async function readLargeAssembly(text: string, fileName: string, kFactor: number, status: (s: string) => void) {
  const worker = new Worker(new URL('../geometry/stepImport.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<SheetMetalPart[]>((resolve, reject) => {
      const parts: SheetMetalPart[] = [];
      worker.onerror = e => reject(new Error(e.message || 'Could not load the STEP geometry worker.'));
      worker.onmessageerror = () => reject(new Error('Could not transfer the assembly geometry.'));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.complete) resolve(parts);
        else if (data.parts) parts.push(...data.parts);
        else status(`${fileName} · ${data.done}${data.total >= data.done ? ' / ' + data.total : ''} solids`);
      };
      worker.postMessage({ text, fileName, kFactor });
    });
  } finally {
    worker.terminate();
  }
}

interface ImportedOcctRecord {
  part: SheetMetalPart;
  solidIndexInFile: number;
  fileName: string;
  fileKey: string;
  stepText: string;
  matchingLinear: ExtractedStepPart | null;
  detectedQty: number;
}

export const StepImporterPage: React.FC<StepImporterPageProps> = ({
  onOpenProject,
  onOpenSheetMetal,
  onBackToEditor,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedStepFile[]>([]);
  const [assembly, setAssembly] = useState<UploadedStepFile | null>(null);
  const [importedRecords, setImportedRecords] = useState<ImportedOcctRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState<string>('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [gmailModalOpen, setGmailModalOpen] = useState(false);
  const [partNames, setPartNames] = useState<Record<string, string>>({});
  const [partQuantities, setPartQuantities] = useState<Record<string, number>>({});
  const svgRefsMap = useRef<Map<string, React.RefObject<SVGSVGElement | null>>>(new Map());

  const getSvgRef = (id: string): React.RefObject<SVGSVGElement | null> => {
    let ref = svgRefsMap.current.get(id);
    if (!ref) {
      ref = { current: null };
      svgRefsMap.current.set(id, ref);
    }
    return ref;
  };

  const [defaults, setDefaults] = useState<StepImportDefaults>({
    material: 'Aluminium 1060',
    densityKgPerM3: 2705,
    finish: 'PPC Ral 7016',
    thicknessOverride: null,
    kFactor: 0.38333,
    ears: 'top',
    drawnBy: 'APF',
    checkedBy: 'DJF',
    approvedBy: 'APF',
  });

  const buildSheetMetalProject = (
    p: SheetMetalPart,
    solidIdx: number,
    stepText: string,
    titleOverride?: string,
    qty = 1
  ): SheetMetalProject => {
    const title = titleOverride?.trim() || p.title;
    return {
      part: title === p.title ? p : { ...p, title },
      material: defaults.material,
      densityKgPerM3: defaults.densityKgPerM3,
      finish: defaults.finish,
      kFactor: defaults.kFactor,
      titleBlock: {
        title,
        dwgNo: p.dwgNo,
        rev: 'A',
        qty: Math.max(1, Math.floor(qty)),
        drawnBy: defaults.drawnBy,
        checkedBy: defaults.checkedBy,
        approvedBy: defaults.approvedBy,
        date: todayFormatted(),
        revisions: [],
      },
      stepText,
      solidIndex: solidIdx,
    };
  };

  const openSheetMetalInNewTab = (rec: ImportedOcctRecord, titleOverride?: string, qty = 1) => {
    const title = titleOverride?.trim() || rec.part.title;
    const safeQty = Math.max(1, Math.floor(qty));
    const hash = saveSheetMetalTabPayload({
      fileKey: rec.fileKey,
      solidIndex: rec.solidIndexInFile,
      material: defaults.material,
      densityKgPerM3: defaults.densityKgPerM3,
      finish: defaults.finish,
      kFactor: defaults.kFactor,
      fileName: rec.fileName,
      titleBlock: {
        title,
        dwgNo: rec.part.dwgNo,
        rev: 'A',
        qty: safeQty,
        drawnBy: defaults.drawnBy,
        checkedBy: defaults.checkedBy,
        approvedBy: defaults.approvedBy,
        date: todayFormatted(),
        revisions: [],
      },
    });
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      onOpenSheetMetal(buildSheetMetalProject(rec.part, rec.solidIndexInFile, rec.stepText, title, safeQty));
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => /\.(step|stp)$/i.test(f.name));
    if (files.length === 0) {
      setParseError('Please select one or more .STEP / .STP files.');
      return;
    }

    setParseError(null);
    setUploadedFiles([]);
    setImportedRecords([]);
    svgRefsMap.current.clear();
    setIsLoading(true);

    try {
      const nextUploaded: UploadedStepFile[] = [];
      const nextRecords: ImportedOcctRecord[] = [];

      for (let fIdx = 0; fIdx < files.length; fIdx++) {
        const file = files[fIdx];
        setLoadingLabel(
          files.length > 1 ? `${file.name} (${fIdx + 1}/${files.length})` : file.name
        );
        const text = await file.text();
        const large = file.size >= 4_000_000 || (text.match(/MANIFOLD_SOLID_BREP\s*\(/gi)?.length ?? 0) > 50;
        const unfolded = large ? await readLargeAssembly(text, file.name, defaults.kFactor, setLoadingLabel)
          : await unfoldStepSheetMetal(text, {
          fileName: file.name,
          kFactor: defaults.kFactor,
        });
        const assemblyOnly = large && unfolded.length > 1;
        const fileKey = assemblyOnly ? '' : storeStepFileForTabs(text);
        // Preserve every occurrence in assembly coordinates before the flat-pattern list groups repeats.
        nextUploaded.push({ name: file.name, text, fileKey, parts: unfolded });
        // The legacy linear-pressing list reparses the entire STEP and serializes
        // links per part. The assembly workspace needs only the OCCT solids.
        if (assemblyOnly) continue;
        const sheets = unfolded.filter(p => analyseMember(p).kind === 'Sheet metal');
        if (!sheets.length) continue;

        let extracted: ExtractedStepPart[] = [];
        try {
          extracted = parseStepPressings(text);
        } catch {
          extracted = [];
        }

        const usedLin = new Set<number>();
        const matchLinear = (sm: SheetMetalPart): ExtractedStepPart | null => {
          const [minX, minY, minZ] = sm.mesh.bounds.min;
          const [maxX, maxY, maxZ] = sm.mesh.bounds.max;
          const smExt = [maxX - minX, maxY - minY, maxZ - minZ].sort((a, b) => a - b);
          let bestIdx = -1;
          let bestScore = Infinity;
          for (let i = 0; i < extracted.length; i++) {
            if (usedLin.has(i)) continue;
            const cand = extracted[i];
            if (cand.faceCount > 0 && sm.faceCount > 0 && cand.faceCount !== sm.faceCount) continue;
            const nameBonus = cand.rawName === sm.rawName ? 0 : 50;
            const extDiff =
              Math.abs(cand.sortedExtents[0] - smExt[0]) +
              Math.abs(cand.sortedExtents[1] - smExt[1]) +
              Math.abs(cand.sortedExtents[2] - smExt[2]);
            const score = nameBonus + extDiff;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) {
            usedLin.add(bestIdx);
            return extracted[bestIdx];
          }
          return null;
        };

        unfolded.forEach((sm, sIdx) => {
          if (!sheets.includes(sm)) return;
          const matchingLin = matchLinear(sm);
          const duplicate = nextRecords.find((existing) =>
            areSheetMetalPartsIdentical(existing.part, sm, existing.matchingLinear, matchingLin)
          );
          if (duplicate) {
            duplicate.detectedQty += 1;
            return;
          }
          nextRecords.push({
            part: { ...sm, id: `f${fIdx}-${sm.id}` },
            solidIndexInFile: sIdx,
            fileName: file.name,
            fileKey,
            stepText: text,
            matchingLinear: matchingLin,
            detectedQty: 1,
          });
        });
      }

      if (!nextUploaded.some(f=>f.parts.length)) {
        setParseError('No 3D solid bodies found in the uploaded STEP file(s).');
        return;
      }

      setUploadedFiles(nextUploaded);
      setImportedRecords(nextRecords);
      setPartNames({});
      setPartQuantities({});
      if (files.length === 1 && (nextUploaded[0].parts.length > 1 || nextRecords.length === 0)) {
        setAssembly(nextUploaded[0]);
        return;
      }

      // Convenience fast-path: if a single file with 1 unique non-linear 3D part is dropped, open it straight away
      if (files.length === 1 && nextRecords.length === 1 && nextRecords[0].detectedQty === 1) {
        const rec = nextRecords[0];
        const lin = rec.matchingLinear;
        const isLinear =
          lin && !lin.error && lin.sections.length > 0 && lin.verification?.status !== 'fail';
        if (!isLinear) {
          onOpenSheetMetal(buildSheetMetalProject(rec.part, rec.solidIndexInFile, rec.stepText, undefined, rec.detectedQty));
        }
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse STEP file(s).');
    } finally {
      setIsLoading(false);
    }
  };

  const unifiedEntries = useMemo(() => {
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    return importedRecords.map((rec) => {
      const sm = rec.part;
      const lin = rec.matchingLinear;
      const isLinear =
        Boolean(lin) &&
        !lin!.error &&
        lin!.sections.length > 0 &&
        lin!.verification?.status !== 'fail';

      const inputTitle = partNames[sm.id] ?? sm.title;
      const effectiveTitle = inputTitle.trim() || sm.title;
      const quantity = Math.max(1, Math.floor(partQuantities[sm.id] ?? rec.detectedQty));

      let linearProject: PressingProject | null = null;
      let linearPressing: ReturnType<typeof computePressing> | null = null;
      let linearUrl: string | null = null;
      if (isLinear && lin) {
        linearProject = buildProjectFromExtractedPart(lin, defaults);
        linearProject = {
          ...linearProject,
          titleBlock: {
            ...linearProject.titleBlock,
            title: effectiveTitle,
            qty: quantity,
          },
        };
        linearPressing = computePressing(
          linearProject.sections,
          linearProject.part,
          linearProject.holes,
          linearProject.notches
        );
        const hash = encodeProjectToHash(linearProject);
        linearUrl = `${baseUrl}${hash}`;
      }

      const sheetMetalProject = buildSheetMetalProject(
        sm,
        rec.solidIndexInFile,
        rec.stepText,
        effectiveTitle,
        quantity
      );
      const weightKg = sm.volumeMm3 * 1e-9 * defaults.densityKgPerM3;
      return {
        rec,
        sm,
        inputTitle,
        effectiveTitle,
        quantity,
        weightKg,
        isLinear,
        linearProject,
        linearPressing,
        linearUrl,
        sheetMetalProject,
      };
    });
  }, [importedRecords, defaults, partNames, partQuantities]);

  const linearCount = unifiedEntries.filter((e) => e.isLinear).length;

  const handleCopyOne = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // ignore clipboard restrictions
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleCopyAllLinks = async () => {
    const lines = unifiedEntries
      .filter((e) => e.isLinear && e.linearProject && e.linearUrl)
      .map((e) => {
        const pressing = computePressing(
          e.linearProject!.sections,
          e.linearProject!.part,
          e.linearProject!.holes,
          e.linearProject!.notches
        );
        return `${e.sm.title} (${e.sm.thickness}mm, blank ${pressing.extrusionLength.toFixed(1)}×${pressing.developedHeight.toFixed(1)}mm): ${e.linearUrl}`;
      });
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
    } catch {
      // ignore
    }
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2200);
  };

  if (assembly) return <AssemblyWorkspace file={assembly.name}
    projects={assembly.parts.map((p,i)=>buildSheetMetalProject(p,i,assembly.text))}
    close={()=>setAssembly(null)} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-950 text-slate-100">
      <div className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-bold tracking-tight text-white">
                STEP · Sheet Metal, Weldments &amp; Assemblies
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Drop any <code className="text-slate-200">.STEP</code> part or multi-body assembly
              to generate individual drawings and a general arrangement. Files are processed locally.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToEditor}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Parametric Editor
          </button>
        </div>

        {/* Assumed Material & Sheet Defaults */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
          <div className="mb-2.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Sheet &amp; Drawing Defaults
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Material</span>
              <select
                value={defaults.material}
                onChange={(e) => {
                  const m = MATERIAL_PRESETS.find((x) => x.name === e.target.value);
                  if (m) {
                    setDefaults((d) => ({
                      ...d,
                      material: m.name,
                      densityKgPerM3: m.density,
                      kFactor: m.kFactor,
                    }));
                  }
                }}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              >
                {MATERIAL_PRESETS.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Finish</span>
              <input
                type="text"
                list="import-ral-list"
                value={defaults.finish}
                onChange={(e) => setDefaults((d) => ({ ...d, finish: e.target.value }))}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              />
              <datalist id="import-ral-list">
                {Object.keys(RAL_COLORS).map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">K-Factor</span>
              <input
                type="number"
                step="0.001"
                value={defaults.kFactor}
                onChange={(e) =>
                  setDefaults((d) => ({ ...d, kFactor: parseFloat(e.target.value) || 0.38333 }))
                }
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Parametric Thickness</span>
              <select
                value={defaults.thicknessOverride === null ? 'auto' : String(defaults.thicknessOverride)}
                onChange={(e) =>
                  setDefaults((d) => ({
                    ...d,
                    thicknessOverride: e.target.value === 'auto' ? null : parseFloat(e.target.value),
                  }))
                }
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              >
                <option value="auto">Auto-detect from STEP</option>
                <option value="1.5">Fixed 1.5 mm</option>
                <option value="2">Fixed 2 mm</option>
                <option value="3">Fixed 3 mm</option>
                <option value="4">Fixed 4 mm</option>
                <option value="5">Fixed 5 mm</option>
                <option value="6">Fixed 6 mm</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Hanging Ears (Linear)</span>
              <select
                value={defaults.ears}
                onChange={(e) =>
                  setDefaults((d) => ({ ...d, ears: e.target.value as EarsMode }))
                }
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              >
                <option value="top">Yes (Top edge)</option>
                <option value="bottom">Yes (Bottom edge)</option>
                <option value="both">Both edges</option>
                <option value="none">No ears</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Drawn By (DN)</span>
              <input
                type="text"
                value={defaults.drawnBy}
                onChange={(e) => setDefaults((d) => ({ ...d, drawnBy: e.target.value }))}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              />
            </label>
          </div>
        </div>

        {/* Drag & Drop STEP Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length && !isLoading) {
              handleFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => !isLoading && fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
            isDragging
              ? 'border-emerald-400 bg-emerald-950/30'
              : 'border-slate-700 bg-slate-900/50 hover:border-emerald-500/70 hover:bg-slate-900'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".step,.stp,.STEP,.STP"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {isLoading ? (
            <>
              <Loader2 className="mb-2 h-8 w-8 animate-spin text-emerald-400" />
              <p className="text-sm font-semibold text-white">
                Unfolding {loadingLabel} with OpenCASCADE WASM…
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Extracting exact B-Rep flanges, bends, cutouts, and 2D flat patterns
              </p>
            </>
          ) : (
            <>
              <FileUp className="mb-2 h-8 w-8 text-emerald-400" />
              <p className="text-sm font-semibold text-white">
                {uploadedFiles.length > 0
                  ? `Loaded ${uploadedFiles.length} file${uploadedFiles.length === 1 ? '' : 's'}: ${uploadedFiles.map((f) => f.name).join(', ')} (click or drop to replace)`
                  : 'Drop one or more SolidWorks .STEP files here, or click to browse'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Supports single complex 3D parts, multiple STEP files, and multi-body assemblies (AP203 / AP214 / AP242)
              </p>
            </>
          )}
        </div>

        {parseError && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-700/70 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{parseError}</span>
          </div>
        )}

        {uploadedFiles.filter(f=>f.parts.length).map((f,i)=><button key={i}
          className="mr-2 rounded-md bg-emerald-400 px-3 py-2 text-sm font-semibold text-slate-950"
          onClick={()=>setAssembly(f)}>Drawings &amp; GA · {f.name} ({f.parts.length} parts)</button>)}
        {/* Unified Unfolded Parts Grid */}
        {unifiedEntries.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-sm font-semibold text-white">
                  Unfolded {unifiedEntries.length} sheet metal{' '}
                  {unifiedEntries.length === 1 ? 'part' : 'parts'}
                </div>
                {(() => {
                  const passCount = unifiedEntries.filter((e) => e.sm.verification.status === 'pass').length;
                  const warnCount = unifiedEntries.filter((e) => e.sm.verification.status === 'warn').length;
                  const failCount = unifiedEntries.filter((e) => e.sm.verification.status === 'fail').length;
                  return (
                    <div className="flex items-center gap-1.5 text-[11px] font-medium">
                      {passCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-700/60 bg-emerald-950/50 px-2 py-0.5 text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          {passCount} exact unfold
                        </span>
                      )}
                      {warnCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-700/60 bg-amber-950/50 px-2 py-0.5 text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          {warnCount} check
                        </span>
                      )}
                      {failCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-700/60 bg-rose-950/50 px-2 py-0.5 text-rose-300">
                          <XCircle className="h-3 w-3" />
                          {failCount} issue
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {linearCount > 0 && (
                  <button
                    type="button"
                    onClick={handleCopyAllLinks}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-500 hover:text-white"
                  >
                    {copiedAll ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedAll ? 'Copied Linear Links!' : `Copy ${linearCount} Parametric Links`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setGmailModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400 hover:bg-rose-900/50 hover:text-white"
                  title="Draft an email (Gmail or Outlook .eml) with a .zip of all uploaded STEP files + every part's A3 PDF & 1:1 DXF"
                >
                  <Mail className="h-3.5 w-3.5 text-rose-400" />
                  Draft All in Email ({unifiedEntries.length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {unifiedEntries.map(({ rec, sm, inputTitle, effectiveTitle, quantity, weightKg, isLinear, linearProject, linearPressing, linearUrl }) => {
                const { width, height, cutCurves, bends } = sm.flat;
                const maxD = Math.max(width, height, 20);
                const pad = maxD * 0.12 + 4;
                const u = maxD / 180;
                return (
                  <div
                    key={sm.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/95 p-3.5 shadow-lg"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inputTitle}
                          onChange={(e) =>
                            setPartNames((prev) => ({ ...prev, [sm.id]: e.target.value }))
                          }
                          placeholder={sm.title}
                          title={`Rename part (original: ${sm.rawName})`}
                          aria-label="Part name"
                          className="min-w-0 flex-1 rounded-md border border-transparent bg-slate-950/60 px-2 py-1 text-sm font-bold text-white transition hover:border-slate-700 focus:border-emerald-500 focus:bg-slate-950 focus:outline-none"
                        />
                        <label
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-400"
                          title="Quantity required"
                        >
                          <span>Qty</span>
                          <input
                            type="number"
                            min={1}
                            max={9999}
                            value={quantity}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              setPartQuantities((prev) => ({
                                ...prev,
                                [sm.id]: Number.isFinite(parsed) && parsed >= 1 ? parsed : 1,
                              }));
                            }}
                            aria-label={`Quantity for ${effectiveTitle}`}
                            className="w-11 bg-transparent text-right font-mono text-xs font-semibold text-white focus:outline-none"
                          />
                        </label>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate font-mono text-slate-500" title={sm.rawName}>
                          {rec.fileName}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {rec.detectedQty > 1 && (
                            <span
                              className="rounded bg-emerald-950/70 px-1.5 py-0.5 font-mono text-emerald-300 ring-1 ring-emerald-700/50"
                              title={`Auto-detected ${rec.detectedQty} identical instances in the uploaded STEP`}
                            >
                              Auto ×{rec.detectedQty}
                            </span>
                          )}
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-emerald-300">
                            {sm.thickness}mm · {sm.bendCount} bends
                          </span>
                        </div>
                      </div>

                      {/* 2D Flat Pattern Thumbnail */}
                      <div className="h-36 w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-950 p-1.5">
                        <svg
                          viewBox={`${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}`}
                          className="h-full w-full"
                          preserveAspectRatio="xMidYMid meet"
                        >
                          <g stroke="#e2e8f0" strokeWidth={1.1 * u} fill="none">
                            {cutCurves.map((c, ci) => (
                              <path key={ci} d={flatCurveToSvgPath(c, height)} />
                            ))}
                          </g>
                          {bends.map((b) =>
                            b.centerLines.map((cl, si) => (
                              <line
                                key={`${b.id}-${si}`}
                                x1={cl.x1}
                                y1={height - cl.y1}
                                x2={cl.x2}
                                y2={height - cl.y2}
                                stroke={b.direction === 'UP' ? '#34d399' : '#38bdf8'}
                                strokeWidth={1.1 * u}
                                strokeDasharray={`${4 * u} ${2.5 * u}`}
                              />
                            ))
                          )}
                        </svg>
                      </div>

                      {/* Verification Badge */}
                      <div
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                          sm.verification.status === 'pass'
                            ? 'border-emerald-700/50 bg-emerald-950/40 text-emerald-200'
                            : sm.verification.status === 'warn'
                              ? 'border-amber-700/50 bg-amber-950/40 text-amber-200'
                              : 'border-rose-700/60 bg-rose-950/45 text-rose-200'
                        }`}
                      >
                        {sm.verification.status === 'pass' ? (
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : sm.verification.status === 'warn' ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        <span className="truncate font-medium">{sm.verification.summary}</span>
                      </div>

                      {/* Telemetry */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-300">
                        <span>
                          Blank:{' '}
                          <strong className="text-emerald-400">
                            {width.toFixed(1)}×{height.toFixed(1)}
                          </strong>
                        </span>
                        <span>
                          Flanges: <strong>{sm.flangeCount}</strong>
                        </span>
                        <span>
                          Wt: <strong>{weightKg.toFixed(2)} kg</strong>
                        </span>
                      </div>
                    </div>

                    {/* Card Actions */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-3">
                      {isLinear && linearProject && linearUrl ? (
                        <>
                          <a
                            href={linearUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                            title="Open refined 2D pressing drawing & editor in a new tab"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open Link
                          </a>
                          <button
                            type="button"
                            onClick={() => onOpenProject(linearProject)}
                            className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
                            title="Load directly into the main Parametric 2D Drawing editor"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => openSheetMetalInNewTab(rec, effectiveTitle, quantity)}
                            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 transition hover:border-slate-500 hover:text-white"
                            title="Open OCCT 3D Unfolder & Isometric Drawing in a new tab"
                          >
                            <Box className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyOne(sm.id, linearUrl)}
                            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 transition hover:border-slate-500 hover:text-white"
                            title="Copy shareable parametric URL"
                          >
                            {copiedId === sm.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Link2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (linearPressing) {
                                exportFlatPatternToDXF(linearPressing, effectiveTitle, {
                                  thicknessMm: linearProject.part.thickness,
                                  material: linearProject.part.material,
                                  qty: quantity,
                                });
                              }
                            }}
                            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-amber-400 transition hover:border-slate-500"
                            title="Download 1:1 flat pattern DXF (with pressing ears & bends)"
                          >
                            <FileCode2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openSheetMetalInNewTab(rec, effectiveTitle, quantity)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                            title="Open 3D Unfolder & A3 Drawing in a new tab"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            3D &amp; Drawing
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              exportSheetMetalFlatToDXF(sm, effectiveTitle, {
                                thicknessMm: sm.thickness,
                                material: defaults.material,
                                qty: quantity,
                              })
                            }
                            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-amber-400 transition hover:border-slate-500"
                            title="Download 1:1 flat pattern DXF"
                          >
                            <FileCode2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Off-screen A3 SVG sheets mounted ONLY while Gmail modal is open so we can render crisp vector PDFs for all parts */}
      {gmailModalOpen && unifiedEntries.length > 0 && (
        <div className="pointer-events-none fixed -left-[9999px] top-0 h-[297mm] w-[420mm] opacity-0">
          {unifiedEntries.map(({ sm, isLinear, linearProject, linearPressing, sheetMetalProject }) =>
            isLinear && linearProject && linearPressing ? (
              <DrawingSheetSVG
                key={`pdf-${sm.id}`}
                project={linearProject}
                pressing={linearPressing}
                svgRef={getSvgRef(sm.id)}
                interactive={false}
              />
            ) : (
              <SheetMetalDrawingSVG
                key={`pdf-${sm.id}`}
                project={sheetMetalProject}
                svgRef={getSvgRef(sm.id)}
              />
            )
          )}
        </div>
      )}

      {/* Batch Draft Email Modal */}
      <GmailDraftModal
        open={gmailModalOpen}
        onClose={() => setGmailModalOpen(false)}
        partTitle={
          uploadedFiles.length === 1
            ? `${uploadedFiles[0].name.replace(/\.(step|stp)$/i, '')}_fabrication_pack`
            : 'Fabrication_Pack'
        }
        defaultSubject={
          uploadedFiles.length === 1
            ? `Fabrication Pack — ${uploadedFiles[0].name.replace(/\.(step|stp)$/i, '')} (${unifiedEntries.length} ${unifiedEntries.length === 1 ? 'part' : 'parts'})`
            : `Fabrication Pack — ${uploadedFiles.length} STEP files (${unifiedEntries.length} parts)`
        }
        defaultBody={[
          'Hi,',
          '',
          `Please find attached the fabrication pack for ${unifiedEntries.length} sheet metal ${unifiedEntries.length === 1 ? 'part' : 'parts'} (${defaults.material}, ${defaults.finish}):`,
          '',
          ...unifiedEntries.map((e, i) => {
            const blank =
              e.isLinear && e.linearPressing
                ? `${e.linearPressing.extrusionLength.toFixed(1)} × ${e.linearPressing.developedHeight.toFixed(1)} mm`
                : `${e.sm.flat.width.toFixed(1)} × ${e.sm.flat.height.toFixed(1)} mm`;
            return `${i + 1}. ${e.effectiveTitle} (Qty ${e.quantity}) — ${e.sm.thickness}mm, Blank ${blank}, ${e.sm.bendCount} bend${e.sm.bendCount === 1 ? '' : 's'}, ${e.weightKg.toFixed(2)} kg`;
          }),
          '',
          'Kind regards,',
          defaults.drawnBy,
        ].join('\n')}
        hasStepOption={true}
        defaultIncludeStep={true}
        stepLabel={`Uploaded STEP file${uploadedFiles.length === 1 ? '' : 's'} (${uploadedFiles.length})`}
        buildIsoPreviews={async () => {
          const items: IsoPreviewItem[] = [];
          for (const entry of unifiedEntries) {
            const model =
              entry.isLinear && entry.linearPressing && entry.linearProject
                ? buildPressingModelGroup(entry.linearPressing, entry.linearProject.part)
                : buildSheetMetalModelGroup(entry.sm, defaults.finish);
            const blob = await renderIsometricSnapshotPng(model, 560, 320);
            if (blob) {
              items.push({ label: `${entry.effectiveTitle} (Qty ${entry.quantity})`, blob });
            }
          }
          return items;
        }}
        buildAttachments={async (selection: GmailDraftAttachmentSelection) => {
          const files: GeneratedFile[] = [];
          const usedNames = new Set<string>();
          const uniqueName = (raw: string): string => {
            if (!usedNames.has(raw)) {
              usedNames.add(raw);
              return raw;
            }
            const dot = raw.lastIndexOf('.');
            const base = dot > 0 ? raw.slice(0, dot) : raw;
            const ext = dot > 0 ? raw.slice(dot) : '';
            let n = 2;
            while (usedNames.has(`${base}_${n}${ext}`)) n++;
            const next = `${base}_${n}${ext}`;
            usedNames.add(next);
            return next;
          };

          // 1. All uploaded STEP files
          if (selection.includeStep) {
            for (const uf of uploadedFiles) {
              const matchingEntries = unifiedEntries.filter((e) => e.rec.fileKey === uf.fileKey);
              let stepName = uf.name;
              if (matchingEntries.length === 1) {
                const only = matchingEntries[0];
                stepName = buildStepFilename(only.effectiveTitle, {
                  thicknessMm:
                    only.isLinear && only.linearProject
                      ? only.linearProject.part.thickness
                      : only.sm.thickness,
                  material:
                    only.isLinear && only.linearProject
                      ? only.linearProject.part.material
                      : defaults.material,
                  qty: only.quantity,
                });
              }
              files.push({
                blob: new Blob([uf.text], { type: 'application/step;charset=utf-8' }),
                filename: uniqueName(stepName),
                mimeType: 'application/step',
              });
            }
          }

          // 2. All individual part A3 PDFs & 1:1 flat DXFs
          for (const entry of unifiedEntries) {
            if (selection.includePdf) {
              const svgEl = getSvgRef(entry.sm.id).current;
              if (svgEl) {
                const pdf = await buildDrawingPDFBlob(svgEl, entry.effectiveTitle);
                files.push({ ...pdf, filename: uniqueName(pdf.filename) });
              }
            }
            if (selection.includeDxf) {
              const dxfMeta = {
                thicknessMm:
                  entry.isLinear && entry.linearProject
                    ? entry.linearProject.part.thickness
                    : entry.sm.thickness,
                material:
                  entry.isLinear && entry.linearProject
                    ? entry.linearProject.part.material
                    : defaults.material,
                qty: entry.quantity,
              };
              const dxf =
                entry.isLinear && entry.linearPressing
                  ? buildFlatPatternDXFBlob(entry.linearPressing, entry.effectiveTitle, dxfMeta)
                  : buildSheetMetalFlatDXFBlob(entry.sm, entry.effectiveTitle, dxfMeta);
              files.push({ ...dxf, filename: uniqueName(dxf.filename) });
            }
          }

          return files;
        }}
      />
    </div>
  );
};
