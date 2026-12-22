import React, { useCallback, useRef, useState } from 'react';
import { SheetMetalProject } from '../types';
import { MATERIAL_PRESETS, RAL_COLORS, todayFormatted } from '../presets';
import { unfoldStepSheetMetal } from '../geometry/sheetMetalUnfolder';
import { buildSheetMetalModelGroup, SheetMetalPreview3D } from './SheetMetalPreview3D';
import { renderIsometricSnapshotPng } from '../utils/studio3D';
import { SheetMetalFlat2D } from './SheetMetalFlat2D';
import { resolveSheetMetalScale, SheetMetalDrawingSVG } from './SheetMetalDrawingSVG';
import { DrawingViewport, PanOffset } from './DrawingViewport';
import { GmailDraftAttachmentSelection, GmailDraftModal } from './GmailDraftModal';
import {
  buildDrawingPDFBlob,
  buildSheetMetalFlatDXFBlob,
  exportDrawingToPDF,
  exportDrawingToSVG,
  exportSheetMetalFlatToDXF,
  GeneratedFile,
} from '../utils/exportUtils';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Columns2,
  Download,
  FileCode2,
  FileText,
  FileUp,
  Loader2,
  Mail,
  ShieldCheck,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface SheetMetalWorkspaceProps {
  project: SheetMetalProject | null;
  onChange: (next: SheetMetalProject) => void;
  onBackToImport?: () => void;
  sidebarOpen: boolean;
  onCloseMobile?: () => void;
}

type ViewMode = 'split' | 'drawing' | 'model';
type PreviewTab = '3d' | '2d';

export const SheetMetalWorkspace: React.FC<SheetMetalWorkspaceProps> = ({
  project,
  onChange,
  onBackToImport,
  sidebarOpen,
  onCloseMobile,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('3d');
  const [hoveredBend, setHoveredBend] = useState<number | null>(null);
  const [drawingZoom, setDrawingZoom] = useState<number>(1);
  const [drawingPan, setDrawingPan] = useState<PanOffset>({ x: 0, y: 0 });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [gmailModalOpen, setGmailModalOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const drawingSvgRef = useRef<SVGSVGElement | null>(null);

  const handleLoadStepFile = async (file: File) => {
    setError(null);
    setIsLoading(true);
    try {
      const text = await file.text();
      const kFactor = project?.kFactor ?? 0.38333;
      const parts = await unfoldStepSheetMetal(text, {
        fileName: file.name,
        kFactor,
      });
      if (parts.length === 0) {
        throw new Error('No 3D solid bodies found in this STEP file.');
      }
      const p = parts[0];
      onChange({
        part: p,
        material: project?.material ?? 'Aluminium 1060',
        densityKgPerM3: project?.densityKgPerM3 ?? 2705,
        finish: project?.finish ?? 'PPC Ral 7016',
        kFactor,
        titleBlock: {
          title: p.title,
          dwgNo: p.dwgNo,
          rev: 'A',
          drawnBy: project?.titleBlock.drawnBy ?? 'APF',
          checkedBy: project?.titleBlock.checkedBy ?? 'DJF',
          approvedBy: project?.titleBlock.approvedBy ?? 'APF',
          date: todayFormatted(),
          revisions: [],
        },
        stepText: text,
        solidIndex: 0,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unfold STEP file.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleReunfold = async (nextKFactor: number, nextRootFlangeId?: number) => {
    if (!project?.stepText) return;
    setIsLoading(true);
    setError(null);
    try {
      const parts = await unfoldStepSheetMetal(project.stepText, {
        fileName: project.part.rawName,
        kFactor: nextKFactor,
        rootFlangeId: nextRootFlangeId ?? project.part.rootFlangeId,
      });
      const idx = project.solidIndex ?? 0;
      const updated = parts[idx] ?? parts[0];
      if (updated) {
        onChange({
          ...project,
          kFactor: nextKFactor,
          part: updated,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-unfold part.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleExportPDF = async () => {
    if (!drawingSvgRef.current || !project) return;
    setExportingPdf(true);
    try {
      await exportDrawingToPDF(drawingSvgRef.current, project.titleBlock.title);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportSVG = () => {
    if (!drawingSvgRef.current || !project) return;
    exportDrawingToSVG(drawingSvgRef.current, project.titleBlock.title);
  };

  const handleExportDXF = () => {
    if (!project) return;
    exportSheetMetalFlatToDXF(project.part, project.titleBlock.title, {
      thicknessMm: project.part.thickness,
      material: project.material,
      qty: project.titleBlock.qty ?? 1,
    });
  };

  const handleBuildIsoPreview = useCallback(
    () =>
      project
        ? renderIsometricSnapshotPng(buildSheetMetalModelGroup(project.part, project.finish))
        : Promise.resolve(null),
    [project]
  );

  const handleBuildGmailAttachments = async (
    selection: GmailDraftAttachmentSelection
  ): Promise<GeneratedFile[]> => {
    if (!project) return [];
    const files: GeneratedFile[] = [];
    if (selection.includePdf) {
      if (!drawingSvgRef.current) {
        throw new Error('Drawing sheet is not ready to export to PDF.');
      }
      files.push(await buildDrawingPDFBlob(drawingSvgRef.current, project.titleBlock.title));
    }
    if (selection.includeDxf) {
      files.push(
        buildSheetMetalFlatDXFBlob(project.part, project.titleBlock.title, {
          thicknessMm: project.part.thickness,
          material: project.material,
          qty: project.titleBlock.qty ?? 1,
        })
      );
    }
    return files;
  };

  // Empty state: Drop zone to upload a 3D STEP sheet metal part
  if (!project) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div className="w-full max-w-xl space-y-4">
          <div className="text-center">
            <h2 className="text-xl font-bold tracking-tight text-white">
              3D Sheet Metal Unfolder (OpenCASCADE WASM)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Drop any multi-axis 3D sheet metal <code className="text-slate-200">.STEP</code> file
              (angled bends, curved flanges, cutouts across bends, B-spline edges) to unfold 100%
              locally in your browser.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleLoadStepFile(f);
            }}
            onClick={() => !isLoading && fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition ${
              isDragging
                ? 'border-emerald-400 bg-emerald-950/30'
                : 'border-slate-700 bg-slate-900/60 hover:border-emerald-500/70 hover:bg-slate-900'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".step,.stp,.STEP,.STP"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleLoadStepFile(f);
                e.target.value = '';
              }}
            />
            {isLoading ? (
              <>
                <Loader2 className="mb-3 h-9 w-9 animate-spin text-emerald-400" />
                <p className="text-sm font-semibold text-white">
                  Loading OpenCASCADE WASM &amp; unfolding B-Rep…
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  First load downloads the CAD kernel (~22 MB, cached by browser)
                </p>
              </>
            ) : (
              <>
                <FileUp className="mb-3 h-9 w-9 text-emerald-400" />
                <p className="text-sm font-semibold text-white">
                  Drop a 3D Sheet Metal .STEP file here, or click to browse
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Generates 1:1 Flat DXF, Bend Table, Isometric 3D View &amp; A3 Fabrication PDF
                </p>
              </>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-700/70 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  const { part } = project;
  const scaleInfo = resolveSheetMetalScale(part.flat.width, part.flat.height, part.flat.bends.length ? 0 : part.thickness);
  const weightKg = part.volumeMm3 * 1e-9 * project.densityKgPerM3;

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-slate-950 text-slate-100">
      {/* Hidden file input for loading a new STEP */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".step,.stp,.STEP,.STP"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadStepFile(f);
          e.target.value = '';
        }}
      />

      {/* Mobile backdrop when sidebar drawer is open */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 top-12 z-30 bg-slate-950/70 backdrop-blur-[1px] md:hidden"
          onClick={() => onCloseMobile?.()}
        />
      )}

      {/* Left Sidebar (drawer on mobile, docked column on desktop) */}
      {sidebarOpen && (
        <aside className="fixed inset-y-0 top-12 left-0 z-40 flex h-[calc(100%-3rem)] w-[min(350px,88vw)] shrink-0 flex-col overflow-y-auto border-r border-slate-800 bg-slate-900 p-3.5 text-xs shadow-2xl md:static md:top-auto md:z-auto md:h-full md:w-[330px] md:shadow-none lg:w-[350px]">
          <div className="space-y-4">
            {/* Upload / Replace STEP button */}
            <div className="space-y-2">
              {onBackToImport && (
                <button
                  type="button"
                  onClick={onBackToImport}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 transition hover:text-emerald-300"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to STEP Import
                </button>
              )}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                    3D Sheet Metal (OCCT)
                  </div>
                  <div className="truncate text-sm font-bold text-white" title={part.rawName}>
                    {project.titleBlock.title}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-emerald-500 hover:text-white disabled:opacity-50"
                >
                  {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                  Load STEP
                </button>
              </div>
            </div>

            {/* Verification Status Badge */}
            <div
              className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
                part.verification.status === 'pass'
                  ? 'border-emerald-700/50 bg-emerald-950/40 text-emerald-200'
                  : part.verification.status === 'warn'
                    ? 'border-amber-700/50 bg-amber-950/40 text-amber-200'
                    : 'border-rose-700/60 bg-rose-950/45 text-rose-200'
              }`}
            >
              {part.verification.status === 'pass' ? (
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : part.verification.status === 'warn' ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
              )}
              <span className="font-medium">{part.verification.summary}</span>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-700/60 bg-rose-950/40 p-2 text-[11px] text-rose-200">
                {error}
              </div>
            )}

            {/* Part Parameters */}
            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Sheet &amp; Unfold Parameters
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Material</span>
                  <select
                    value={project.material}
                    onChange={(e) => {
                      const m = MATERIAL_PRESETS.find((x) => x.name === e.target.value);
                      if (m) {
                        onChange({
                          ...project,
                          material: m.name,
                          densityKgPerM3: m.density,
                        });
                      }
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  >
                    {MATERIAL_PRESETS.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Finish</span>
                  <input
                    type="text"
                    list="sm-ral-list"
                    value={project.finish}
                    onChange={(e) => onChange({ ...project, finish: e.target.value })}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                  <datalist id="sm-ral-list">
                    {Object.keys(RAL_COLORS).map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">K-Factor</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    max="0.9"
                    value={project.kFactor}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (val > 0 && val < 1) {
                        handleReunfold(val);
                      }
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Base (Root) Flange</span>
                  <select
                    value={part.rootFlangeId}
                    onChange={(e) => handleReunfold(project.kFactor, Number(e.target.value))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white"
                  >
                    {part.flanges.map((fl, i) => (
                      <option key={fl.id} value={fl.id}>
                        Flange #{i + 1} ({fl.areaMm2.toFixed(0)} mm²)
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {/* Bend Table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Bend Table ({part.flat.bends.length})
                </span>
                <span className="text-[10px] text-slate-500">Hover to highlight</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-1.5 pl-2 text-left">ID</th>
                      <th className="py-1.5 text-left">Dir</th>
                      <th className="py-1.5 text-right">Angle</th>
                      <th className="py-1.5 text-right">R</th>
                      <th className="py-1.5 pr-2 text-right">Len</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {part.flat.bends.map((b) => (
                      <tr
                        key={b.id}
                        onMouseEnter={() => setHoveredBend(b.index)}
                        onMouseLeave={() => setHoveredBend(null)}
                        className={`cursor-pointer transition ${
                          hoveredBend === b.index ? 'bg-amber-500/20' : 'hover:bg-slate-800/60'
                        }`}
                      >
                        <td className="py-1.5 pl-2 font-bold text-slate-200">B{b.index}</td>
                        <td
                          className={`py-1.5 font-semibold ${
                            b.direction === 'UP' ? 'text-emerald-400' : 'text-sky-400'
                          }`}
                        >
                          {b.direction}
                        </td>
                        <td className="py-1.5 text-right text-slate-100">{b.angleDeg.toFixed(1)}°</td>
                        <td className="py-1.5 text-right text-slate-300">R{b.insideRadius.toFixed(1)}</td>
                        <td className="py-1.5 pr-2 text-right text-slate-300">{b.bendLength.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Title Block Metadata */}
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Title Block
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="col-span-2 flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Title</span>
                  <input
                    type="text"
                    value={project.titleBlock.title}
                    onChange={(e) =>
                      onChange({
                        ...project,
                        titleBlock: { ...project.titleBlock, title: e.target.value },
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Dwg No.</span>
                  <input
                    type="text"
                    value={project.titleBlock.dwgNo}
                    onChange={(e) =>
                      onChange({
                        ...project,
                        titleBlock: { ...project.titleBlock, dwgNo: e.target.value },
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Qty / Rev / Drawn By</span>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      value={Math.max(1, Math.floor(project.titleBlock.qty ?? 1))}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        onChange({
                          ...project,
                          titleBlock: {
                            ...project.titleBlock,
                            qty: Number.isFinite(parsed) && parsed >= 1 ? parsed : 1,
                          },
                        });
                      }}
                      title="Quantity"
                      className="w-12 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-xs text-white"
                    />
                    <input
                      type="text"
                      value={project.titleBlock.rev}
                      onChange={(e) =>
                        onChange({
                          ...project,
                          titleBlock: { ...project.titleBlock, rev: e.target.value },
                        })
                      }
                      title="Revision"
                      className="w-9 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-xs text-white"
                    />
                    <input
                      type="text"
                      value={project.titleBlock.drawnBy}
                      onChange={(e) =>
                        onChange({
                          ...project,
                          titleBlock: { ...project.titleBlock, drawnBy: e.target.value },
                        })
                      }
                      title="Drawn by"
                      className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono text-xs text-white"
                    />
                  </div>
                </label>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Right Main Canvas */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
        {/* Persistent Top Action & View Switcher Bar (always visible in Split, Drawing, and Model modes) */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-2.5 text-[11px] text-slate-300 sm:px-3">
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-md border border-slate-700/80 bg-slate-950 p-0.5">
              {(
                [
                  { id: 'split', label: 'Split View', icon: Columns2 },
                  { id: 'drawing', label: 'A3 Drawing', icon: FileText },
                  { id: 'model', label: '3D / Flat', icon: Box },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setViewMode(item.id)}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                      viewMode === item.id
                        ? 'bg-emerald-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {viewMode !== 'model' && (
              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  onClick={() => setDrawingZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)))}
                  className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
                  title="Zoom drawing out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawingZoom(1);
                    setDrawingPan({ x: 0, y: 0 });
                  }}
                  className="w-11 rounded border border-transparent py-0.5 text-center font-mono text-[11px] hover:border-slate-700 hover:bg-slate-800 hover:text-white"
                  title="Reset zoom & pan to 100%"
                >
                  {Math.round(drawingZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setDrawingZoom((z) => Math.min(4.0, +(z + 0.2).toFixed(2)))}
                  className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
                  title="Zoom drawing in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Always-accessible export actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportDXF}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-amber-300 transition hover:border-amber-500/60"
              title="Download 1:1 flat pattern DXF"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">DXF</span>
            </button>
            <button
              type="button"
              onClick={handleExportSVG}
              className="hidden items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-sky-300 transition hover:border-sky-500/60 sm:inline-flex"
              title="Download vector A3 SVG drawing"
            >
              <Download className="h-3.5 w-3.5" />
              <span>SVG</span>
            </button>
            <button
              type="button"
              onClick={() => setGmailModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-rose-300 transition hover:border-rose-500/60"
              title="Draft an email (Gmail or Outlook .eml) with PDF drawing and DXF flat pattern attached"
            >
              <Mail className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Email</span>
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportPDF}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
              title="Download vector A3 PDF fabrication drawing"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{exportingPdf ? 'Exporting…' : 'Export PDF (A3)'}</span>
            </button>
          </div>
        </div>

        {/* Top live 3D / 2D Flat preview pane */}
        {viewMode !== 'drawing' && (
          <div
            className={`relative flex flex-col border-b border-slate-800 ${
              viewMode === 'split' ? 'h-[40%] min-h-[220px]' : 'flex-1'
            }`}
          >
            {/* View switcher pill */}
            <div className="absolute right-3 bottom-2.5 z-20 flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/95 p-0.5 backdrop-blur">
              <button
                type="button"
                onClick={() => setPreviewTab('3d')}
                className={`rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                  previewTab === '3d' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                3D Folded
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('2d')}
                className={`rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                  previewTab === '2d' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                2D Flat Pattern
              </button>
            </div>

            {previewTab === '3d' ? (
              <SheetMetalPreview3D
                part={part}
                finish={project.finish}
                hoveredBendIndex={hoveredBend}
              />
            ) : (
              <SheetMetalFlat2D
                part={part}
                hoveredBendIndex={hoveredBend}
                onHoverBend={setHoveredBend}
              />
            )}
          </div>
        )}

        {/* Bottom A3 Drawing Sheet */}
        {viewMode !== 'model' && (
          <div className="relative flex min-h-0 flex-1 flex-col bg-slate-800/70">
            <DrawingViewport
              zoom={drawingZoom}
              onZoomChange={setDrawingZoom}
              pan={drawingPan}
              onPanChange={setDrawingPan}
            >
              <SheetMetalDrawingSVG project={project} svgRef={drawingSvgRef} />
            </DrawingViewport>
          </div>
        )}

        {/* Hidden off-screen SVG ref when in model-only mode */}
        {viewMode === 'model' && (
          <div className="pointer-events-none fixed -left-[9999px] h-[297mm] w-[420mm] opacity-0">
            <SheetMetalDrawingSVG project={project} svgRef={drawingSvgRef} />
          </div>
        )}

        {/* Bottom Telemetry Bar */}
        <footer className="flex h-7 shrink-0 items-center justify-between overflow-x-auto border-t border-slate-800 bg-slate-900 px-3 text-[11px] whitespace-nowrap text-slate-400">
          <div className="flex items-center gap-3 font-mono">
            <span>
              Blank:{' '}
              <strong className="text-emerald-400">
                {part.flat.width.toFixed(1)} × {part.flat.height.toFixed(1)} mm
              </strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              Thick: <strong className="text-slate-200">{part.thickness.toFixed(2)} mm</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              Bends: <strong className="text-slate-200">{part.bendCount}</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              Mass: <strong className="text-slate-200">{weightKg.toFixed(2)} kg</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span>
              Scale: <strong className="text-slate-200">{scaleInfo.label}</strong>
            </span>
          </div>
          <div className="hidden text-slate-500 lg:block">
            100% browser-only · OpenCASCADE WASM
          </div>
        </footer>
      </main>

      <GmailDraftModal
        open={gmailModalOpen}
        onClose={() => setGmailModalOpen(false)}
        partTitle={project.titleBlock.title}
        defaultSubject={
          project.titleBlock.dwgNo
            ? `${project.titleBlock.title} (${project.titleBlock.dwgNo}${project.titleBlock.rev ? ` Rev ${project.titleBlock.rev}` : ''}) — Fabrication Files`
            : `${project.titleBlock.title} — Fabrication Files`
        }
        defaultBody={[
          'Hi,',
          '',
          'Please find attached the fabrication files for the following sheet metal part:',
          '',
          `Part: ${project.titleBlock.title}`,
          project.titleBlock.dwgNo
            ? `Drawing No: ${project.titleBlock.dwgNo}${project.titleBlock.rev ? ` (Rev ${project.titleBlock.rev})` : ''}`
            : '',
          `Material: ${project.material}, ${part.thickness.toFixed(2)} mm`,
          project.finish ? `Finish: ${project.finish}` : '',
          `Flat Blank: ${part.flat.width.toFixed(1)} × ${part.flat.height.toFixed(1)} mm`,
          `Bends: ${part.bendCount}`,
          `Est. Mass: ${weightKg.toFixed(2)} kg`,
          '',
          'Thanks,',
        ]
          .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
          .join('\n')}
        hasStepOption={false}
        buildAttachments={handleBuildGmailAttachments}
        buildIsoPreview={handleBuildIsoPreview}
      />
    </div>
  );
};
