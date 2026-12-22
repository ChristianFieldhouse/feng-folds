import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PressingProject, SheetMetalProject } from './types';
import { DEFAULT_LAYOUT, PRESETS } from './presets';
import { computePressing } from './geometry/sheetMetal';
import { unfoldStepSheetMetal } from './geometry/sheetMetalUnfolder';
import { DrawingSheetSVG, resolveDrawingScale } from './components/DrawingSheetSVG';
import { ProfilePreview2D } from './components/ProfilePreview2D';
import { buildPressingModelGroup, Preview3D } from './components/Preview3D';
import { renderIsometricSnapshotPng } from './utils/studio3D';
import { TableSidebar } from './components/TableSidebar';
import { StepImporterPage } from './components/StepImporterPage';
import { SheetMetalWorkspace } from './components/SheetMetalWorkspace';
import { DrawingViewport, PanOffset } from './components/DrawingViewport';
import { GmailDraftAttachmentSelection, GmailDraftModal } from './components/GmailDraftModal';
import {
  buildDrawingPDFBlob,
  buildFlatPatternDXFBlob,
  buildPressingSTEPBlob,
  decodeProjectFromHash,
  encodeProjectToHash,
  exportDrawingToPDF,
  exportDrawingToSVG,
  exportFlatPatternToDXF,
  exportPressingToSTEP,
  GeneratedFile,
  loadSheetMetalTabPayload,
} from './utils/exportUtils';
import fengLogoUrl from './assets/feng-logo-000.png';
import {
  Box,
  Check,
  Columns2,
  Download,
  FileCode2,
  FileText,
  Layers,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Share2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

type PageMode = 'editor' | 'import' | 'sheetmetal';
type ViewMode = 'split' | 'drawing' | 'model';
type PreviewTab = '2d' | '3d';

function cloneProject(p: PressingProject): PressingProject {
  return JSON.parse(JSON.stringify(p)) as PressingProject;
}

export const App: React.FC = () => {
  const [pageMode, setPageMode] = useState<PageMode>(() =>
    window.location.hash === '#import'
      ? 'import'
      : window.location.hash.startsWith('#unfold')
        ? 'sheetmetal'
        : 'editor'
  );
  const [sheetMetalProject, setSheetMetalProject] = useState<SheetMetalProject | null>(null);
  const [hydratingSheetMetal, setHydratingSheetMetal] = useState<boolean>(() =>
    window.location.hash.startsWith('#unfold=')
  );
  const [project, setProject] = useState<PressingProject>(() => {
    const fromHash = decodeProjectFromHash(window.location.hash);
    return fromHash ?? cloneProject(PRESETS[0].project);
  });
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() =>
    decodeProjectFromHash(window.location.hash) ? '' : PRESETS[0].id
  );

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('2d');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [hoveredSection, setHoveredSection] = useState<number | null>(null);
  const [drawingZoom, setDrawingZoom] = useState<number>(1);
  const [drawingPan, setDrawingPan] = useState<PanOffset>({ x: 0, y: 0 });
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [gmailModalOpen, setGmailModalOpen] = useState(false);

  const drawingSvgRef = useRef<SVGSVGElement | null>(null);

  const pressing = useMemo(
    () => computePressing(project.sections, project.part, project.holes, project.notches),
    [project.sections, project.part, project.holes, project.notches]
  );

  const scaleInfo = useMemo(
    () => resolveDrawingScale(project, pressing),
    [project, pressing]
  );

  // Hydrate 3D Sheet Metal part opened in a new tab via #unfold=<tabId>
  useEffect(() => {
    const hydrateFromHash = async (hash: string) => {
      if (!hash.startsWith('#unfold=')) return;
      const tabId = hash.slice('#unfold='.length);
      const stored = loadSheetMetalTabPayload(tabId);
      if (!stored) {
        setHydratingSheetMetal(false);
        return;
      }
      setHydratingSheetMetal(true);
      try {
        const parts = await unfoldStepSheetMetal(stored.stepText, {
          fileName: stored.fileName,
          kFactor: stored.kFactor,
        });
        const part = parts[stored.solidIndex] ?? parts[0];
        if (part) {
          setSheetMetalProject({
            part,
            material: stored.material,
            densityKgPerM3: stored.densityKgPerM3,
            finish: stored.finish,
            kFactor: stored.kFactor,
            titleBlock: stored.titleBlock,
            stepText: stored.stepText,
            solidIndex: stored.solidIndex,
          });
          setPageMode('sheetmetal');
        }
      } catch (err) {
        console.error('Failed to hydrate 3D sheet metal tab:', err);
      } finally {
        setHydratingSheetMetal(false);
      }
    };

    if (window.location.hash.startsWith('#unfold=')) {
      hydrateFromHash(window.location.hash);
    }

    const onHashChange = () => {
      if (window.location.hash === '#import') {
        setPageMode('import');
        return;
      }
      if (window.location.hash.startsWith('#unfold=')) {
        setPageMode('sheetmetal');
        hydrateFromHash(window.location.hash);
        return;
      }
      if (window.location.hash === '#unfold') {
        setPageMode('sheetmetal');
        return;
      }
      const decoded = decodeProjectFromHash(window.location.hash);
      if (decoded) {
        setProject(decoded);
        setSelectedPresetId('');
        setPageMode('editor');
      } else {
        setPageMode('editor');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateToImport = () => {
    window.history.pushState(null, '', '#import');
    setPageMode('import');
  };

  const navigateToSheetMetal = (nextSm?: SheetMetalProject) => {
    if (nextSm) setSheetMetalProject(nextSm);
    window.history.pushState(null, '', '#unfold');
    setPageMode('sheetmetal');
  };

  const navigateToEditor = (nextProject?: PressingProject) => {
    if (nextProject) {
      setProject(nextProject);
      setSelectedPresetId('');
      window.history.pushState(null, '', encodeProjectToHash(nextProject));
    } else if (window.location.hash === '#import' || window.location.hash === '#unfold') {
      window.history.pushState(null, '', window.location.pathname);
    }
    setPageMode('editor');
  };

  const handleLoadPreset = (presetId: string) => {
    const found = PRESETS.find((p) => p.id === presetId);
    if (found) {
      setProject(cloneProject(found.project));
      setSelectedPresetId(found.id);
      setPageMode('editor');
      if (window.location.hash) {
        window.history.pushState(null, '', window.location.pathname);
      }
    }
  };

  const handleResetLayout = () => {
    setProject((prev) => ({
      ...prev,
      layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
    }));
  };

  const handleExportPDF = async () => {
    if (!drawingSvgRef.current) return;
    setExportingPdf(true);
    try {
      await exportDrawingToPDF(drawingSvgRef.current, project.titleBlock.title);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportSVG = () => {
    if (!drawingSvgRef.current) return;
    exportDrawingToSVG(drawingSvgRef.current, project.titleBlock.title);
  };

  const handleExportDXF = () => {
    exportFlatPatternToDXF(pressing, project.titleBlock.title, {
      thicknessMm: project.part.thickness,
      material: project.part.material,
      qty: project.titleBlock.qty ?? 1,
    });
  };

  const handleExportSTEP = () => {
    exportPressingToSTEP(pressing, project.part, project.titleBlock.title, project.titleBlock.qty ?? 1);
  };

  const gmailDefaultSubject = useMemo(() => {
    const title = project.titleBlock.title || 'Pressing';
    const ref = [project.titleBlock.dwgNo, project.titleBlock.rev ? `Rev ${project.titleBlock.rev}` : '']
      .filter(Boolean)
      .join(' ');
    return ref ? `${title} (${ref}) — Fabrication Files` : `${title} — Fabrication Files`;
  }, [project.titleBlock.title, project.titleBlock.dwgNo, project.titleBlock.rev]);

  const gmailWebViewUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}${window.location.pathname}${encodeProjectToHash(project)}`;
  }, [project]);

  const gmailDefaultBody = useMemo(() => {
    const lines = [
      'Hi,',
      '',
      'Please find attached the fabrication files for the following pressing:',
      '',
      `Part: ${project.titleBlock.title || 'Pressing'}`,
      project.titleBlock.dwgNo
        ? `Drawing No: ${project.titleBlock.dwgNo}${project.titleBlock.rev ? ` (Rev ${project.titleBlock.rev})` : ''}`
        : '',
      `Material: ${project.part.material}, ${project.part.thickness} mm`,
      project.part.finish ? `Finish: ${project.part.finish}` : '',
      `Flat Blank: ${pressing.extrusionLength.toFixed(1)} × ${pressing.developedHeight.toFixed(1)} mm`,
      `Bends: ${pressing.bends.length}`,
      `Est. Weight: ${pressing.weightKg.toFixed(2)} kg`,
      '',
      'Thanks,',
    ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));
    return lines.join('\n');
  }, [project, pressing]);

  const handleBuildIsoPreview = useCallback(
    () => renderIsometricSnapshotPng(buildPressingModelGroup(pressing, project.part)),
    [pressing, project.part]
  );

  const handleBuildGmailAttachments = async (
    selection: GmailDraftAttachmentSelection
  ): Promise<GeneratedFile[]> => {
    const files: GeneratedFile[] = [];
    if (selection.includePdf) {
      if (!drawingSvgRef.current) {
        throw new Error('Drawing sheet is not ready to export to PDF.');
      }
      files.push(await buildDrawingPDFBlob(drawingSvgRef.current, project.titleBlock.title));
    }
    if (selection.includeDxf) {
      files.push(
        buildFlatPatternDXFBlob(pressing, project.titleBlock.title, {
          thicknessMm: project.part.thickness,
          material: project.part.material,
          qty: project.titleBlock.qty ?? 1,
        })
      );
    }
    if (selection.includeStep) {
      files.push(
        buildPressingSTEPBlob(pressing, project.part, project.titleBlock.title, project.titleBlock.qty ?? 1)
      );
    }
    return files;
  };

  const handleCopyShareLink = async () => {
    const hash = encodeProjectToHash(project);
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    window.history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const hasCustomLayout =
    project.layout.profileOffsetX !== 0 ||
    project.layout.profileOffsetY !== 0 ||
    project.layout.flatOffsetX !== 0 ||
    project.layout.flatOffsetY !== 0 ||
    project.layout.totalHeightDimOffset !== 0 ||
    project.layout.totalWidthDimOffset !== 0 ||
    Object.keys(project.layout.bendDimOffsets).length > 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* ==================== TOP HEADER ==================== */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-2.5 sm:px-3.5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {pageMode !== 'import' && (
            <button
              type="button"
              onClick={() => setSidebarOpen((open) => !open)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition ${
                sidebarOpen
                  ? 'border-emerald-600/60 bg-emerald-950/50 text-emerald-300 hover:bg-emerald-900/50'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
              title={sidebarOpen ? 'Hide side panel' : 'Show side panel'}
              aria-label={sidebarOpen ? 'Hide side panel' : 'Show side panel'}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
              <span className="md:hidden">Specs</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => navigateToEditor()}
            className="flex shrink-0 items-center gap-2 rounded bg-white px-1.5 py-0.5 sm:px-2"
            title="FEng Folds — Parametric Pressing Editor"
          >
            <img src={fengLogoUrl} alt="FEng Ltd" className="h-4 w-auto sm:h-5" />
          </button>

          {/* Clear 2-mode switcher */}
          <div className="flex shrink-0 items-center rounded-lg border border-slate-700/80 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => navigateToEditor()}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                pageMode === 'editor'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
              title="Design linear pressings parametrically from a table"
            >
              <span className="hidden sm:inline">Parametric</span>
              <span className="sm:hidden">2D</span>
            </button>
            <button
              type="button"
              onClick={() => navigateToImport()}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                pageMode === 'import' || pageMode === 'sheetmetal'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
              title="Import & unfold any 3D sheet metal STEP part or assembly"
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">STEP Import</span>
              <span className="sm:hidden">STEP</span>
            </button>
          </div>

          {pageMode === 'editor' && (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="hidden text-[11px] text-slate-400 md:inline">Preset:</span>
              <select
                value={selectedPresetId}
                onChange={(e) => handleLoadPreset(e.target.value)}
                className="max-w-[125px] truncate rounded-md border border-slate-700 bg-slate-800 px-1.5 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none sm:max-w-none sm:px-2"
              >
                {selectedPresetId === '' && (
                  <option value="" disabled>
                    Custom / Imported
                  </option>
                )}
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Center view switcher (desktop) */}
        {pageMode === 'editor' && (
          <div className="hidden items-center rounded-lg border border-slate-700/80 bg-slate-950 p-0.5 lg:flex">
            {(
              [
                { id: 'split', label: 'Split View', icon: Columns2 },
                { id: 'drawing', label: 'A3 Drawing', icon: FileText },
                { id: 'model', label: '2D / 3D Preview', icon: Box },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = viewMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setViewMode(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                    active
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Export actions (editor mode) */}
        {pageMode === 'editor' && (
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={handleCopyShareLink}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white sm:px-2.5"
            title="Copy shareable link encoding this pressing"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Share2 className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{copiedLink ? 'Copied!' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportSTEP}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white sm:gap-1.5 sm:px-2.5"
            title="Download 3D CAD solid STEP file (.step AP214) for SolidWorks"
          >
            <Box className="h-3.5 w-3.5 text-violet-400" />
            <span className="hidden sm:inline">STEP</span>
          </button>

          <button
            type="button"
            onClick={handleExportDXF}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white sm:gap-1.5 sm:px-2.5"
            title="Download 1:1 flat pattern DXF for laser/CNC cutting"
          >
            <FileCode2 className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden xs:inline sm:inline">DXF</span>
          </button>

          <button
            type="button"
            onClick={handleExportSVG}
            className="hidden items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white sm:inline-flex"
            title="Download vector A3 SVG drawing"
          >
            <Download className="h-3.5 w-3.5 text-sky-400" />
            <span>SVG</span>
          </button>

          <button
            type="button"
            onClick={() => setGmailModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-rose-500/60 hover:text-white sm:gap-1.5 sm:px-2.5"
            title="Draft an email (Gmail or Outlook .eml) with PDF drawing and DXF flat pattern attached"
          >
            <Mail className="h-3.5 w-3.5 text-rose-400" />
            <span className="hidden md:inline">Email</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            disabled={exportingPdf}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-60 sm:px-3"
            title="Download vector A3 PDF fabrication drawing"
          >
            <FileText className="h-3.5 w-3.5" />
            <span className="sm:hidden">{exportingPdf ? '…' : 'PDF'}</span>
            <span className="hidden sm:inline">{exportingPdf ? 'Exporting…' : 'Export PDF (A3)'}</span>
          </button>
          </div>
        )}
      </header>

      {/* STEP Batch Importer vs 3D Sheet Metal Unfolder vs Main Editor Workspace */}
      {pageMode === 'import' ? (
        <StepImporterPage
          onOpenProject={(p) => navigateToEditor(p)}
          onOpenSheetMetal={(sm) => navigateToSheetMetal(sm)}
          onBackToEditor={() => navigateToEditor()}
        />
      ) : pageMode === 'sheetmetal' ? (
        hydratingSheetMetal && !sheetMetalProject ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-slate-950 text-slate-300">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
            <div className="text-sm font-medium text-white">
              Unfolding 3D Sheet Metal Part (OpenCASCADE WASM)…
            </div>
          </div>
        ) : (
          <SheetMetalWorkspace
            project={sheetMetalProject}
            onChange={setSheetMetalProject}
            onBackToImport={navigateToImport}
            sidebarOpen={sidebarOpen}
            onCloseMobile={() => setSidebarOpen(false)}
          />
        )
      ) : (
        <>
          {/* Mobile / tablet compact view switcher bar */}
      <div className="flex shrink-0 items-center justify-center gap-1 border-b border-slate-800 bg-slate-900/90 px-2 py-1.5 lg:hidden">
        {(
          [
            { id: 'split', label: 'Split', icon: Columns2 },
            { id: 'drawing', label: 'A3 Drawing', icon: FileText },
            { id: 'model', label: '2D / 3D', icon: Box },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = viewMode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setViewMode(item.id)}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-xs font-medium transition ${
                active
                  ? 'bg-emerald-600 text-white shadow'
                  : 'bg-slate-950/70 text-slate-400 hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* ==================== MAIN WORKSPACE ==================== */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Mobile backdrop when sidebar drawer is open */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 top-12 z-30 bg-slate-950/70 backdrop-blur-[1px] md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Collapsible Left Input Table Sidebar (drawer on mobile, docked column on desktop) */}
        {sidebarOpen && (
          <div className="fixed inset-y-0 top-12 left-0 z-40 w-[min(350px,88vw)] shadow-2xl md:static md:top-auto md:z-auto md:w-[330px] md:shrink-0 md:shadow-none lg:w-[350px]">
            <TableSidebar
              project={project}
              pressing={pressing}
              onChange={setProject}
              onHoverSection={setHoveredSection}
              onCloseMobile={() => setSidebarOpen(false)}
            />
          </div>
        )}

        {/* Right Preview + Drawing Canvas */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
          {/* Top live 2D/3D preview pane */}
          {viewMode !== 'drawing' && (
            <div
              className={`relative flex flex-col border-b border-slate-800 ${
                viewMode === 'split' ? 'h-[36%] min-h-[210px]' : 'flex-1'
              }`}
            >
              {/* 2D / 3D sub-tabs */}
              <div className="absolute right-3 bottom-2.5 z-20 flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/95 p-0.5 backdrop-blur">
                <button
                  type="button"
                  onClick={() => setPreviewTab('2d')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                    previewTab === '2d'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  2D Profile
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('3d')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                    previewTab === '3d'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  3D Folded
                </button>
              </div>

              {previewTab === '2d' ? (
                <ProfilePreview2D
                  pressing={pressing}
                  part={project.part}
                  hoveredSection={hoveredSection}
                />
              ) : (
                <Preview3D pressing={pressing} part={project.part} />
              )}
            </div>
          )}

          {/* Bottom (or full) Live A3 Drawing Sheet */}
          {viewMode !== 'model' && (
            <div className="relative flex min-h-0 flex-1 flex-col bg-slate-800/70">
              {/* Drawing toolbar */}
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-slate-700/70 bg-slate-900/80 px-2.5 text-[11px] text-slate-300 sm:px-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold text-white">Live A3 Drawing</span>
                  <span className="hidden text-slate-500 xl:inline">·</span>
                  <span className="hidden text-slate-400 xl:inline">
                    Tip: drag views or bend dimension lines on the sheet to fine-tune spacing
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {hasCustomLayout && (
                    <button
                      type="button"
                      onClick={handleResetLayout}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-amber-300 transition hover:border-amber-500/60"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset Layout
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDrawingZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)))}
                    className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
                    title="Zoom out"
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
                    title="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Zoomable & Pannable A3 sheet viewport */}
              <DrawingViewport
                zoom={drawingZoom}
                onZoomChange={setDrawingZoom}
                pan={drawingPan}
                onPanChange={setDrawingPan}
              >
                <DrawingSheetSVG
                  project={project}
                  pressing={pressing}
                  svgRef={drawingSvgRef}
                  interactive={true}
                  onLayoutChange={(nextLayout) =>
                    setProject((prev) => ({ ...prev, layout: nextLayout }))
                  }
                />
              </DrawingViewport>
            </div>
          )}

          {/* Hidden off-screen SVG ref fallback when in model-only mode so PDF export always works */}
          {viewMode === 'model' && (
            <div className="pointer-events-none fixed -left-[9999px] h-[297mm] w-[420mm] opacity-0">
              <DrawingSheetSVG
                project={project}
                pressing={pressing}
                svgRef={drawingSvgRef}
                interactive={false}
              />
            </div>
          )}

          {/* Bottom live telemetry bar */}
          <footer className="flex h-7 shrink-0 items-center justify-between overflow-x-auto border-t border-slate-800 bg-slate-900 px-2.5 text-[11px] whitespace-nowrap text-slate-400 sm:px-3">
            <div className="flex items-center gap-2.5 font-mono sm:gap-3">
              <span>
                Blank:{' '}
                <strong className="text-emerald-400">
                  {pressing.extrusionLength.toFixed(1)} × {pressing.developedHeight.toFixed(1)} mm
                </strong>
              </span>
              <span className="text-slate-700">|</span>
              <span>
                Bends: <strong className="text-slate-200">{pressing.bends.length}</strong>
              </span>
              <span className="hidden text-slate-700 sm:inline">|</span>
              <span className="hidden sm:inline">
                Weight: <strong className="text-slate-200">{pressing.weightKg.toFixed(2)} kg</strong>
              </span>
              <span className="text-slate-700">|</span>
              <span>
                Scale: <strong className="text-slate-200">{scaleInfo.label}</strong>
              </span>
            </div>
            <div className="hidden text-slate-500 lg:block">
              100% browser-only · No SolidWorks or backend required
            </div>
          </footer>
        </main>
      </div>
        </>
      )}

      <GmailDraftModal
        open={gmailModalOpen}
        onClose={() => setGmailModalOpen(false)}
        partTitle={project.titleBlock.title}
        webViewUrl={gmailWebViewUrl}
        defaultSubject={gmailDefaultSubject}
        defaultBody={gmailDefaultBody}
        hasStepOption={true}
        buildAttachments={handleBuildGmailAttachments}
        buildIsoPreview={handleBuildIsoPreview}
      />
    </div>
  );
};

export default App;
