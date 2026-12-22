import React, { useState } from 'react';
import {
  BendDimMode,
  ComputedPressing,
  DrawingOptions,
  EarsMode,
  EndCutMode,
  PartParams,
  PressingProject,
  SectionRow,
  TitleBlockInfo,
} from '../types';
import { MATERIAL_PRESETS, RAL_COLORS } from '../presets';
import { SECTION_COLORS } from './ProfilePreview2D';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Plus,
  Trash2,
  X,
} from 'lucide-react';

interface TableSidebarProps {
  project: PressingProject;
  pressing: ComputedPressing;
  onChange: (next: PressingProject) => void;
  onHoverSection: (idx: number | null) => void;
  onCloseMobile?: () => void;
}

export const TableSidebar: React.FC<TableSidebarProps> = ({
  project,
  pressing,
  onChange,
  onHoverSection,
  onCloseMobile,
}) => {
  const [showTitleBlock, setShowTitleBlock] = useState(false);
  const [showDrawingOpts, setShowDrawingOpts] = useState(true);
  const [showCutouts, setShowCutouts] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const updateSections = (nextSections: SectionRow[]) => {
    onChange({ ...project, sections: nextSections });
  };

  const updatePart = (patch: Partial<PartParams>) => {
    const nextPart = { ...project.part, ...patch };
    if (nextPart.autoBendRadius) {
      nextPart.bendRadius = nextPart.thickness;
    }
    onChange({ ...project, part: nextPart });
  };

  const updateTitleBlock = (patch: Partial<TitleBlockInfo>) => {
    onChange({ ...project, titleBlock: { ...project.titleBlock, ...patch } });
  };

  const updateDrawing = (patch: Partial<DrawingOptions>) => {
    onChange({ ...project, drawing: { ...project.drawing, ...patch } });
  };

  const handleRowChange = (idx: number, field: 'length' | 'angle', rawVal: string) => {
    const num = rawVal === '' ? 0 : parseFloat(rawVal);
    const next = project.sections.map((s, i) =>
      i === idx ? { ...s, [field]: Number.isFinite(num) ? num : 0 } : s
    );
    updateSections(next);
  };

  const handleAddRow = () => {
    const next = [...project.sections];
    // If previous last row had angle 0, default it to 90 so the new bend renders immediately
    if (next.length > 0 && next[next.length - 1].angle === 0) {
      next[next.length - 1] = { ...next[next.length - 1], angle: 90 };
    }
    next.push({
      id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      length: 30,
      angle: 0,
    });
    updateSections(next);
  };

  const handleDeleteRow = (idx: number) => {
    if (project.sections.length <= 1) return;
    const next = project.sections.filter((_, i) => i !== idx);
    next[next.length - 1] = { ...next[next.length - 1], angle: 0 };
    updateSections(next);
  };

  const handlePasteTable = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const parsed: SectionRow[] = [];
      for (const line of lines) {
        const cols = line.split(/[\t,;]+/).map((c) => c.trim());
        // Accept either "Length | Angle" (2 cols) or "Section | Length | Angle" (3 cols)
        let lenStr = cols[0];
        let angStr = cols[1] ?? '0';
        if (cols.length >= 3 && !Number.isNaN(parseFloat(cols[0])) && !Number.isNaN(parseFloat(cols[1]))) {
          lenStr = cols[1];
          angStr = cols[2];
        }
        const len = parseFloat(lenStr);
        const ang = parseFloat(angStr);
        if (Number.isFinite(len) && len > 0) {
          parsed.push({
            id: `p-${Date.now()}-${parsed.length}`,
            length: len,
            angle: Number.isFinite(ang) ? ang : 0,
          });
        }
      }
      if (parsed.length > 0) {
        parsed[parsed.length - 1].angle = 0;
        updateSections(parsed);
        setPasteNotice(`Imported ${parsed.length} sections from clipboard`);
        setTimeout(() => setPasteNotice(null), 2500);
      } else {
        setPasteNotice('No numeric rows found (copy Length & Angle columns from Excel/Sheets)');
        setTimeout(() => setPasteNotice(null), 3000);
      }
    } catch {
      setPasteNotice('Clipboard access blocked — paste directly or type into cells');
      setTimeout(() => setPasteNotice(null), 3000);
    }
  };

  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto border-r border-slate-800 bg-slate-900/95 text-slate-200">
      {/* Mobile drawer header */}
      {onCloseMobile && (
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2.5 md:hidden">
          <span className="text-xs font-semibold tracking-wider text-white uppercase">
            Table &amp; Specifications
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
            Done
          </button>
        </div>
      )}
      {/* ==================== SECTIONS TABLE ==================== */}
      <div className="border-b border-slate-800 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
              Sections Table
            </h2>
            <p className="text-[11px] text-slate-400">
              Angle &lt;180° = UP · &gt;180° = DOWN · Last = 0°
            </p>
          </div>
          <button
            type="button"
            onClick={handlePasteTable}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
            title="Paste Length & Angle rows from Excel or Google Sheets"
          >
            <ClipboardPaste className="h-3 w-3" />
            Paste
          </button>
        </div>

        {pasteNotice && (
          <div className="mb-2 rounded border border-emerald-700/60 bg-emerald-950/60 px-2 py-1 text-[11px] text-emerald-300">
            {pasteNotice}
          </div>
        )}

        <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900 text-[11px] font-medium text-slate-400">
                <th className="w-11 py-1.5 pl-2.5 text-left">#</th>
                <th className="py-1.5 text-left">Length (mm)</th>
                <th className="py-1.5 text-left">Angle (°)</th>
                <th className="w-16 py-1.5 text-center">Fold</th>
                <th className="w-7 py-1.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {project.sections.map((row, idx) => {
                const isLast = idx === project.sections.length - 1;
                const col = SECTION_COLORS[idx % SECTION_COLORS.length];
                const bend = pressing.bends[idx];
                return (
                  <tr
                    key={row.id}
                    className="transition hover:bg-slate-800/40"
                    onMouseEnter={() => onHoverSection(idx)}
                    onMouseLeave={() => onHoverSection(null)}
                  >
                    <td className="py-1 pl-2.5 font-mono text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: col }}
                        />
                        {idx + 1}
                      </span>
                    </td>
                    <td className="py-1 pr-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={row.length || ''}
                        onChange={(e) => handleRowChange(idx, 'length', e.target.value)}
                        className="w-full rounded border border-slate-700/80 bg-slate-900 px-2 py-1 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </td>
                    <td className="py-1 pr-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        max="359.9"
                        disabled={isLast}
                        value={isLast ? 0 : row.angle || ''}
                        onChange={(e) => handleRowChange(idx, 'angle', e.target.value)}
                        className={`w-full rounded border px-2 py-1 font-mono text-xs focus:outline-none ${
                          isLast
                            ? 'cursor-not-allowed border-slate-800 bg-slate-900/40 text-slate-500'
                            : 'border-slate-700/80 bg-slate-900 text-white focus:border-emerald-500'
                        }`}
                      />
                    </td>
                    <td className="py-1 text-center font-mono text-[10px]">
                      {isLast ? (
                        <span className="text-slate-600">END</span>
                      ) : bend ? (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                            bend.direction === 'UP'
                              ? 'bg-sky-950/90 text-sky-300'
                              : 'bg-amber-950/90 text-amber-300'
                          }`}
                        >
                          {bend.direction === 'UP' ? '↑ ' : '↓ '}
                          {Math.round(bend.bendAngle * 10) / 10}°
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1 pr-1.5 text-right">
                      <button
                        type="button"
                        disabled={project.sections.length <= 1}
                        onClick={() => handleDeleteRow(idx)}
                        className="rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400 disabled:opacity-30"
                        title="Remove section"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <button
          type="button"
          onClick={handleAddRow}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-slate-700 py-1.5 text-xs font-medium text-slate-300 transition hover:border-emerald-500/70 hover:bg-emerald-950/30 hover:text-emerald-300"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Section
        </button>

        {/* Warnings */}
        {pressing.warnings.length > 0 && (
          <div className="mt-2.5 space-y-1 rounded-md border border-amber-700/60 bg-amber-950/40 p-2 text-[11px] text-amber-300">
            {pressing.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ==================== PART PARAMETERS ==================== */}
      <div className="border-b border-slate-800 p-3.5">
        <h2 className="mb-2.5 text-xs font-semibold tracking-wider text-slate-100 uppercase">
          Material & Pressing Specs
        </h2>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <label className="col-span-2 flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Material</span>
            <select
              value={
                MATERIAL_PRESETS.some((m) => m.name === project.part.material)
                  ? project.part.material
                  : '__custom__'
              }
              onChange={(e) => {
                const found = MATERIAL_PRESETS.find((m) => m.name === e.target.value);
                if (found) {
                  updatePart({
                    material: found.name,
                    densityKgPerM3: found.density,
                    kFactor: found.kFactor,
                  });
                }
              }}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            >
              {MATERIAL_PRESETS.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="col-span-2 flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Finish (Powder Coat / Mill)</span>
            <div className="flex gap-1.5">
              <input
                type="text"
                list="ral-finish-list"
                value={project.part.finish}
                onChange={(e) => updatePart({ finish: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <datalist id="ral-finish-list">
                {Object.keys(RAL_COLORS).map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </div>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Thickness (mm)</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="20"
              value={project.part.thickness}
              onChange={(e) => updatePart({ thickness: parseFloat(e.target.value) || 3 })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Length (mm)</span>
            <input
              type="number"
              step="10"
              min="20"
              max="6000"
              value={project.part.extrusionLength}
              onChange={(e) => updatePart({ extrusionLength: parseFloat(e.target.value) || 500 })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </label>

          {/* End Cuts (90° Square vs 45° Mitred Ends) */}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Left End Cut</span>
            <select
              value={project.part.leftEndCut ?? 'square'}
              onChange={(e) => updatePart({ leftEndCut: e.target.value as EndCutMode })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="square">90° Square</option>
              <option value="mitre-ext">45° Mitre (Ext corner)</option>
              <option value="mitre-int">45° Mitre (Int corner)</option>
              <option value="flat-bevel">45° Flat sheet cut</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Right End Cut</span>
            <select
              value={project.part.rightEndCut ?? 'square'}
              onChange={(e) => updatePart({ rightEndCut: e.target.value as EndCutMode })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="square">90° Square</option>
              <option value="mitre-ext">45° Mitre (Ext corner)</option>
              <option value="mitre-int">45° Mitre (Int corner)</option>
              <option value="flat-bevel">45° Flat sheet cut</option>
            </select>
          </label>

          {((project.part.leftEndCut ?? 'square') !== 'square' ||
            (project.part.rightEndCut ?? 'square') !== 'square') && (
            <div className="col-span-2 space-y-1.5 rounded border border-emerald-800/60 bg-emerald-950/30 px-2.5 py-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-emerald-200">End Cut Angle (°)</span>
                <input
                  type="number"
                  step="0.5"
                  min="5"
                  max="75"
                  value={project.part.endCutAngle ?? 45}
                  onChange={(e) => updatePart({ endCutAngle: parseFloat(e.target.value) || 45 })}
                  className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                <span title="Shifts mitre plane (+ crops tip square at L, - steps mitre back)">
                  Mitre Offset (mm)
                </span>
                <div className="flex items-center gap-1.5">
                  {(project.part.leftEndCut ?? 'square') !== 'square' && (
                    <label className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400">L</span>
                      <input
                        type="number"
                        step="0.5"
                        value={project.part.leftMitreOffset ?? 0}
                        onChange={(e) =>
                          updatePart({ leftMitreOffset: parseFloat(e.target.value) || 0 })
                        }
                        className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  )}
                  {(project.part.rightEndCut ?? 'square') !== 'square' && (
                    <label className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400">R</span>
                      <input
                        type="number"
                        step="0.5"
                        value={project.part.rightMitreOffset ?? 0}
                        onChange={(e) =>
                          updatePart({ rightMitreOffset: parseFloat(e.target.value) || 0 })
                        }
                        className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Hanging Ears</span>
            <select
              value={project.part.ears}
              onChange={(e) => updatePart({ ears: e.target.value as EarsMode })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="top">Yes (Top edge)</option>
              <option value="bottom">Yes (Bottom edge)</option>
              <option value="both">Both edges</option>
              <option value="none">No ears</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">K Factor</span>
            <input
              type="number"
              step="0.001"
              min="0.1"
              max="0.9"
              value={project.part.kFactor}
              onChange={(e) => updatePart({ kFactor: parseFloat(e.target.value) || 0.38333 })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <div className="col-span-2 flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5">
            <label className="flex items-center gap-2 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={project.part.autoBendRadius}
                onChange={(e) => updatePart({ autoBendRadius: e.target.checked })}
                className="accent-emerald-500"
              />
              Bend Radius = Thickness (1T)
            </label>
            {!project.part.autoBendRadius && (
              <div className="flex items-center gap-1">
                <span className="text-[11px] text-slate-400">R</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={project.part.bendRadius}
                  onChange={(e) => updatePart({ bendRadius: parseFloat(e.target.value) || 3 })}
                  className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-white"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== HOLES, SLOTS, NOTCHES & FILLETS ==================== */}
      <div className="border-b border-slate-800 p-3.5">
        <button
          type="button"
          onClick={() => setShowCutouts(!showCutouts)}
          className="flex w-full items-center justify-between text-xs font-semibold tracking-wider text-slate-100 uppercase"
        >
          <span className="flex items-center gap-2">
            Cutouts &amp; Fillets
            {((project.holes?.length ?? 0) > 0 ||
              (project.notches?.length ?? 0) > 0 ||
              Object.values(project.part.cornerFillets ?? {}).some((v) => (v ?? 0) > 0)) && (
              <span className="rounded bg-emerald-950 px-1.5 py-0.5 font-mono text-[10px] font-normal text-emerald-400">
                {project.holes?.length ?? 0}H · {project.notches?.length ?? 0}N
              </span>
            )}
          </span>
          {showCutouts ||
          (project.holes?.length ?? 0) > 0 ||
          (project.notches?.length ?? 0) > 0 ||
          Object.values(project.part.cornerFillets ?? {}).some((v) => (v ?? 0) > 0) ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {(showCutouts ||
          (project.holes?.length ?? 0) > 0 ||
          (project.notches?.length ?? 0) > 0 ||
          Object.values(project.part.cornerFillets ?? {}).some((v) => (v ?? 0) > 0)) && (
          <div className="mt-2.5 space-y-2.5 text-xs">
            {/* Quick Add Buttons */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowCutouts(true);
                  const holes = project.holes ?? [];
                  const last = holes[holes.length - 1];
                  const nextZ = last
                    ? Math.min(project.part.extrusionLength - 20, Math.round((last.z + 100) * 10) / 10)
                    : Math.min(50, Math.round(project.part.extrusionLength / 4));
                  const nextS = last
                    ? last.s
                    : Math.round((pressing.developedHeight / 2) * 10) / 10;
                  onChange({
                    ...project,
                    holes: [
                      ...holes,
                      {
                        id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                        z: Math.max(5, nextZ),
                        s: Math.max(5, nextS),
                        diameter: last?.diameter ?? 5.5,
                        ...(last?.cskDiameter
                          ? { cskDiameter: last.cskDiameter, cskAngle: last.cskAngle ?? 90 }
                          : {}),
                      },
                    ],
                  });
                }}
                className="flex items-center justify-center gap-1 rounded border border-dashed border-slate-700 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/70 hover:bg-emerald-950/30 hover:text-emerald-300"
              >
                <Plus className="h-3 w-3" />
                Hole
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCutouts(true);
                  const holes = project.holes ?? [];
                  const last = holes[holes.length - 1];
                  const nextZ = last
                    ? Math.min(project.part.extrusionLength - 25, Math.round((last.z + 100) * 10) / 10)
                    : Math.min(60, Math.round(project.part.extrusionLength / 4));
                  const nextS = last
                    ? last.s
                    : Math.round((pressing.developedHeight / 2) * 10) / 10;
                  onChange({
                    ...project,
                    holes: [
                      ...holes,
                      {
                        id: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                        z: Math.max(15, nextZ),
                        s: Math.max(10, nextS),
                        diameter: 6,
                        slotLength: 18,
                        slotAngle: 0,
                      },
                    ],
                  });
                }}
                className="flex items-center justify-center gap-1 rounded border border-dashed border-slate-700 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/70 hover:bg-sky-950/30 hover:text-sky-300"
              >
                <Plus className="h-3 w-3" />
                Slot
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCutouts(true);
                  const notches = project.notches ?? [];
                  const sEnd = Math.round(pressing.developedHeight * 10) / 10;
                  const sStart = Math.max(0, Math.round((sEnd - 30) * 10) / 10);
                  onChange({
                    ...project,
                    notches: [
                      ...notches,
                      {
                        id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                        side: 'left',
                        depth: 50,
                        sStart,
                        sEnd,
                        filletRadius: 0,
                      },
                    ],
                  });
                }}
                className="flex items-center justify-center gap-1 rounded border border-dashed border-slate-700 py-1 text-[11px] font-medium text-slate-300 transition hover:border-amber-500/70 hover:bg-amber-950/30 hover:text-amber-300"
              >
                <Plus className="h-3 w-3" />
                Notch
              </button>
            </div>

            {/* Corner Fillets (Outer Blank Corners) */}
            <div className="space-y-1 rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Corner Fillets (R mm)
                </span>
                <label className="flex items-center gap-1 font-mono text-[10px] text-slate-400">
                  All
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="0"
                    onChange={(e) => {
                      const r = Math.max(0, parseFloat(e.target.value) || 0);
                      updatePart({
                        cornerFillets:
                          r > 0
                            ? { topLeft: r, topRight: r, bottomLeft: r, bottomRight: r }
                            : undefined,
                      });
                    }}
                    className="w-12 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-white"
                  />
                </label>
              </div>
              <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                {([
                  ['topLeft', 'TL'],
                  ['topRight', 'TR'],
                  ['bottomLeft', 'BL'],
                  ['bottomRight', 'BR'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex flex-col text-[9.5px] text-slate-500">
                    {label}
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={project.part.cornerFillets?.[key] ?? 0}
                      onChange={(e) => {
                        const r = Math.max(0, parseFloat(e.target.value) || 0);
                        updatePart({
                          cornerFillets: {
                            ...(project.part.cornerFillets ?? {}),
                            [key]: r,
                          },
                        });
                      }}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Notches Editor List */}
            {project.notches && project.notches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  End Notches (mm)
                </div>
                {project.notches.map((n) => (
                  <div
                    key={n.id}
                    className="space-y-1 rounded border border-slate-800 bg-slate-950/70 p-1.5 font-mono text-[10.5px]"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <select
                        value={n.side}
                        onChange={(e) =>
                          onChange({
                            ...project,
                            notches: (project.notches ?? []).map((x) =>
                              x.id === n.id
                                ? { ...x, side: e.target.value as 'left' | 'right' }
                                : x
                            ),
                          })
                        }
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10.5px] text-amber-300"
                      >
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                      <label className="flex items-center gap-1 text-slate-400">
                        Depth
                        <input
                          type="number"
                          step="any"
                          value={n.depth}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              notches: (project.notches ?? []).map((x) =>
                                x.id === n.id
                                  ? { ...x, depth: parseFloat(e.target.value) || 0 }
                                  : x
                              ),
                            })
                          }
                          className="w-14 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-white"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...project,
                            notches: (project.notches ?? []).filter((x) => x.id !== n.id),
                          })
                        }
                        className="rounded p-0.5 text-slate-500 hover:text-rose-400"
                        title="Remove notch"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2 text-slate-400">
                      <label className="flex flex-1 items-center gap-1">
                        S1
                        <input
                          type="number"
                          step="any"
                          value={n.sStart}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              notches: (project.notches ?? []).map((x) =>
                                x.id === n.id
                                  ? { ...x, sStart: parseFloat(e.target.value) || 0 }
                                  : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-white"
                        />
                      </label>
                      <label className="flex flex-1 items-center gap-1">
                        S2
                        <input
                          type="number"
                          step="any"
                          value={n.sEnd}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              notches: (project.notches ?? []).map((x) =>
                                x.id === n.id
                                  ? { ...x, sEnd: parseFloat(e.target.value) || 0 }
                                  : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-white"
                        />
                      </label>
                      <label className="flex w-14 items-center gap-1" title="Inner corner fillet radius (mm)">
                        R
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={n.filletRadius ?? 0}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              notches: (project.notches ?? []).map((x) =>
                                x.id === n.id
                                  ? { ...x, filletRadius: Math.max(0, parseFloat(e.target.value) || 0) }
                                  : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-white"
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Holes Editor List */}
            {project.holes && project.holes.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Holes &amp; Slots (Z from left · S from top)
                </div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                  {project.holes.map((h, idx) => {
                    const isSlot = Boolean(h.slotLength && h.slotLength > h.diameter + 0.1);
                    return (
                    <div
                      key={h.id}
                      className="space-y-1 rounded border border-slate-800 bg-slate-950/70 p-1.5 font-mono text-[10.5px]"
                    >
                      <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-1">
                      <label className="flex flex-col text-[9.5px] text-slate-500">
                        Z (mm)
                        <input
                          type="number"
                          step="any"
                          value={h.z}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              holes: (project.holes ?? []).map((x) =>
                                x.id === h.id ? { ...x, z: parseFloat(e.target.value) || 0 } : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                        />
                      </label>
                      <label className="flex flex-col text-[9.5px] text-slate-500">
                        S (mm)
                        <input
                          type="number"
                          step="any"
                          value={h.s}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              holes: (project.holes ?? []).map((x) =>
                                x.id === h.id ? { ...x, s: parseFloat(e.target.value) || 0 } : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                        />
                      </label>
                      <label className="flex flex-col text-[9.5px] text-slate-500">
                        {isSlot ? 'W (mm)' : 'Ø (mm)'}
                        <input
                          type="number"
                          step="0.5"
                          value={h.diameter}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              holes: (project.holes ?? []).map((x) =>
                                x.id === h.id
                                  ? { ...x, diameter: parseFloat(e.target.value) || 5 }
                                  : x
                              ),
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...project,
                            holes: (project.holes ?? []).filter((x) => x.id !== h.id),
                          })
                        }
                        className="mt-3 rounded p-1 text-slate-500 hover:text-rose-400"
                        title={`Remove ${isSlot ? 'slot' : 'hole'} #${idx + 1}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                      </div>
                      {isSlot && (
                        <div className="grid grid-cols-2 gap-1.5 border-t border-slate-800/70 pt-1">
                          <label className="flex items-center gap-1 text-[9.5px] text-sky-300">
                            Len
                            <input
                              type="number"
                              step="1"
                              min={h.diameter + 0.5}
                              value={h.slotLength ?? 18}
                              onChange={(e) =>
                                onChange({
                                  ...project,
                                  holes: (project.holes ?? []).map((x) =>
                                    x.id === h.id
                                      ? { ...x, slotLength: parseFloat(e.target.value) || h.diameter + 2 }
                                      : x
                                  ),
                                })
                              }
                              className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                            />
                          </label>
                          <label className="flex items-center gap-1 text-[9.5px] text-sky-300">
                            Ang°
                            <input
                              type="number"
                              step="15"
                              value={h.slotAngle ?? 0}
                              onChange={(e) =>
                                onChange({
                                  ...project,
                                  holes: (project.holes ?? []).map((x) =>
                                    x.id === h.id
                                      ? { ...x, slotAngle: parseFloat(e.target.value) || 0 }
                                      : x
                                  ),
                                })
                              }
                              className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10.5px] text-white"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== DRAWING OPTIONS ==================== */}
      <div className="border-b border-slate-800 p-3.5">
        <button
          type="button"
          onClick={() => setShowDrawingOpts(!showDrawingOpts)}
          className="flex w-full items-center justify-between text-xs font-semibold tracking-wider text-slate-100 uppercase"
        >
          <span>Drawing Layout</span>
          {showDrawingOpts ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
        </button>

        {showDrawingOpts && (
          <div className="mt-2.5 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Sheet Scale</span>
                <select
                  value={project.drawing.scaleMode}
                  onChange={(e) =>
                    updateDrawing({
                      scaleMode: e.target.value as DrawingOptions['scaleMode'],
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                >
                  <option value="auto">Auto-fit</option>
                  <option value="1:1">1:1</option>
                  <option value="1:2">1:2</option>
                  <option value="1:5">1:5</option>
                  <option value="1:10">1:10</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Bend Dim Datum</span>
                <select
                  value={project.drawing.bendDimMode}
                  onChange={(e) =>
                    updateDrawing({ bendDimMode: e.target.value as BendDimMode })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                >
                  <option value="nearest">Nearest edge</option>
                  <option value="fromTop">From top edge</option>
                  <option value="fromBottom">From bottom edge</option>
                </select>
              </label>
            </div>

            <div className="space-y-1.5 pt-0.5 text-[11px] text-slate-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={project.drawing.breakLongView}
                  onChange={(e) => updateDrawing({ breakLongView: e.target.checked })}
                  className="accent-emerald-500"
                />
                Broken view for long pressings
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={project.drawing.showBendNotes}
                  onChange={(e) => updateDrawing({ showBendNotes: e.target.checked })}
                  className="accent-emerald-500"
                />
                Show bend callouts (UP/DOWN ° R)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={project.drawing.showProfileDimensions}
                  onChange={(e) => updateDrawing({ showProfileDimensions: e.target.checked })}
                  className="accent-emerald-500"
                />
                Show lengths &amp; angles on profile view
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={project.drawing.showWeight}
                  onChange={(e) => updateDrawing({ showWeight: e.target.checked })}
                  className="accent-emerald-500"
                />
                Print calculated weight in title block
              </label>
            </div>
          </div>
        )}
      </div>

      {/* ==================== TITLE BLOCK ==================== */}
      <div className="p-3.5">
        <button
          type="button"
          onClick={() => setShowTitleBlock(!showTitleBlock)}
          className="flex w-full items-center justify-between text-xs font-semibold tracking-wider text-slate-100 uppercase"
        >
          <span>Title Block &amp; Revision</span>
          {showTitleBlock ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
        </button>

        {showTitleBlock && (
          <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
            <label className="col-span-2 flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Drawing Title</span>
              <input
                type="text"
                value={project.titleBlock.title}
                onChange={(e) => updateTitleBlock({ title: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">DWG No.</span>
              <input
                type="text"
                value={project.titleBlock.dwgNo}
                onChange={(e) => updateTitleBlock({ dwgNo: e.target.value })}
                placeholder="e.g. FENG-104"
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Qty</span>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={Math.max(1, Math.floor(project.titleBlock.qty ?? 1))}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    updateTitleBlock({
                      qty: Number.isFinite(parsed) && parsed >= 1 ? parsed : 1,
                    });
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Rev</span>
                <input
                  type="text"
                  value={project.titleBlock.rev}
                  onChange={(e) => updateTitleBlock({ rev: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Drawn (DN)</span>
              <input
                type="text"
                value={project.titleBlock.drawnBy}
                onChange={(e) => updateTitleBlock({ drawnBy: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Checked (CK)</span>
              <input
                type="text"
                value={project.titleBlock.checkedBy}
                onChange={(e) => updateTitleBlock({ checkedBy: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Approved (AP)</span>
              <input
                type="text"
                value={project.titleBlock.approvedBy}
                onChange={(e) => updateTitleBlock({ approvedBy: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Date</span>
              <input
                type="text"
                value={project.titleBlock.date}
                onChange={(e) => {
                  const date = e.target.value;
                  const revs = project.titleBlock.revisions.map((r, i) =>
                    i === 0 ? { ...r, date } : r
                  );
                  updateTitleBlock({ date, revisions: revs });
                }}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
            </label>
          </div>
        )}
      </div>
    </aside>
  );
};
