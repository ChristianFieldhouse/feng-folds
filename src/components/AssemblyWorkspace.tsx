import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { analyseMember, assemblyMarks, Item, Kind, mark, mm } from '../geometry/assembly';
import { MATERIAL_PRESETS } from '../presets';
import type { SheetMetalProject } from '../types';
import { exportAssemblyPDF, exportDrawingToPDF, exportSheetMetalFlatToDXF } from '../utils/exportUtils';
import { AssemblyDrawing, gaPages, rowsPerPage } from './AssemblyDrawing';
import { SheetMetalDrawingSVG } from './SheetMetalDrawingSVG';

export function AssemblyWorkspace({
  projects,
  file,
  close,
}: {
  projects: SheetMetalProject[];
  file: string;
  close: () => void;
}) {
  const [items, setItems] = useState<Item[]>(() =>
    projects.map(({ part, material, densityKgPerM3 }) => {
      const info = analyseMember(part);
      return {
        part,
        info,
        material,
        density: densityKgPerM3,
        kind: info.kind,
        name: part.rawName.trim() || part.title,
      };
    }),
  );
  const [sheet, setSheet] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const svg = useRef<SVGSVGElement>(null);
  const pages = gaPages(items.length);
  const marks = useMemo(()=>assemblyMarks(items),[items]);
  const index = sheet - pages;
  const ga = index < 0;
  const group = ga ? sheet : Math.floor(index / rowsPerPage);
  const item = items[Math.max(0, index)];
  const source = projects[Math.max(0, index)];
  const title = file.replace(/\.(step|stp)$/i, '');
  const number = ga ? (pages > 1 ? 'GA-' + (sheet + 1) : 'GA') : mark(index);
  const project = {
    ...source,
    material: ga ? 'See parts' : item.material,
    densityKgPerM3: item.density,
    titleBlock: {
      ...source.titleBlock,
      title: (ga ? title : item.name).slice(0, 36),
      dwgNo: number,
      qty: ga ? 1 : marks[index].length,
      assemblyMarks: ga ? undefined : marks[index],
    },
  };
  const profileCount = items.filter((p) => p.kind === 'Profile').length;
  const invalid = items.filter(
    (p) =>
      p.kind === 'Sheet metal' &&
      (p.part.verification.status === 'fail' || !(p.part.flat.flatAreaMm2 > 0)),
  );
  function update(i: number, patch: Partial<Item>) {
    setItems((old) => old.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  }
  async function download(all: boolean) {
    setBusy(true);
    setError('');
    try {
      if (all)
        await exportAssemblyPDF(
          items.length + pages,
          (i) => {
            flushSync(() => setSheet(i));
            return svg.current!;
          },
          title + '_drawing_set',
        );
      else await exportDrawingToPDF(svg.current!, title + '_' + number);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the PDF.');
    } finally {
      setSheet(sheet);
      setBusy(false);
    }
  }
  const button = 'rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-50';
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-slate-950 p-4 text-sm text-slate-100">
      <fieldset disabled={busy} className="mx-auto min-w-0 max-w-[1650px]">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button className={button} onClick={close}>
            ← Importer
          </button>
          <div className="mr-auto">
            <h2 className="font-semibold">{file}</h2>
            <p className="text-xs text-slate-400">
              {items.length - profileCount} sheet metal · {profileCount} profiles ·{' '}
              {pages + items.length} A3 sheets
            </p>
          </div>
          {!ga && item.kind === 'Sheet metal' && (
            <button
              className={button}
              disabled={invalid.includes(item)}
              onClick={() => exportSheetMetalFlatToDXF(item.part, title + '_' + number)}
            >
              Flat DXF
            </button>
          )}
          <button
            className={button}
            disabled={!ga && invalid.includes(item)}
            onClick={() => download(false)}
          >
            Current PDF
          </button>
          <button
            className="rounded-md bg-emerald-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50"
            disabled={invalid.length > 0}
            onClick={() => download(true)}
          >
            {busy ? 'Preparing…' : 'Download drawing set'}
          </button>
        </div>
        {error && (
          <p role="alert" className="mb-2 text-red-300">
            {error}
          </p>
        )}
        {invalid.length > 0 && (
          <p className="mb-2 text-amber-300">
            Check failed flat patterns before exporting the set. Review the body type or correct the
            source model.
          </p>
        )}
        <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="space-y-2 rounded-lg bg-slate-900 p-3 lg:max-h-[78vh] lg:overflow-y-auto">
            <p className="mb-3 text-xs text-slate-400">
              Review each suggested type and material before exporting. One drawing per solid, including
              repeats.
            </p>
            {pages > 1 && (
              <select
                aria-label="Drawing group"
                value={group}
                onChange={(e) => setSheet(Number(e.target.value))}
                className="w-full rounded-md bg-slate-800 p-2 text-white"
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i}>
                    GA-{i + 1} · {mark(i * rowsPerPage)} –{' '}
                    {mark(Math.min(items.length, (i + 1) * rowsPerPage) - 1)}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => setSheet(group)}
              className={
                'w-full rounded-md p-3 text-left font-semibold ' +
                (ga ? 'bg-emerald-900 text-emerald-100' : 'bg-slate-800')
              }
            >
              General arrangement {pages > 1 ? group + 1 : ''}
            </button>
            {items.map(
              (p, i) =>
                Math.floor(i / rowsPerPage) === group && (
                  <div
                    key={i}
                    className={
                      'rounded-md border p-2 ' +
                      (i === index ? 'border-emerald-400 bg-slate-800' : 'border-slate-700')
                    }
                  >
                    <button
                      className="flex w-full gap-2 text-left"
                      title={p.name}
                      onClick={() => setSheet(pages + i)}
                    >
                      <span className="text-emerald-300">{mark(i)}</span>
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto shrink-0 text-xs">Qty {marks[i].length}</span>
                    </button>
                    <div className="my-1.5 flex items-center justify-between text-xs text-slate-400">
                      <select
                        aria-label={mark(i) + ' part type'}
                        value={p.kind}
                        className="rounded bg-slate-950 p-1 text-white"
                        onChange={(e) => {
                          update(i, { kind: e.target.value as Kind });
                          setSheet(i + pages);
                        }}
                      >
                        <option>Sheet metal</option>
                        <option>Profile</option>
                      </select>
                      {p.kind === 'Profile'
                        ? 'L ' + mm(p.info.size[0]) + ' mm'
                        : mm(p.part.thickness) + ' mm thick'}
                    </div>
                    <p className="text-xs text-slate-400">{p.material}</p>
                    {i === index && (
                      <div className="space-y-1.5 text-xs text-slate-300">
                        <span>{p.kind === p.info.kind ? p.info.reason : 'Manual selection'}</span>
                        <input
                          aria-label="Part name"
                          className="w-full rounded bg-slate-950 p-1.5"
                          value={p.name}
                          onChange={(e) => update(i, { name: e.target.value })}
                        />
                        <select
                          aria-label="Material"
                          className="w-full rounded bg-slate-950 p-1.5"
                          value={p.material}
                          onChange={(e) => {
                            const m = MATERIAL_PRESETS.find((m) => m.name === e.target.value)!;
                            update(i, { material: m.name, density: m.density });
                          }}
                        >
                          {MATERIAL_PRESETS.map((m) => (
                            <option key={m.name}>{m.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {p.kind === 'Sheet metal' && p.part.verification.status !== 'pass' && (
                      <p className="text-xs text-amber-300">{p.part.verification.summary}</p>
                    )}
                  </div>
                ),
            )}
          </div>
          <div className="min-w-0">
            {ga || item.kind === 'Profile' ? (
              <AssemblyDrawing items={items} project={project} index={index} page={sheet} svgRef={svg} />
            ) : (
              <SheetMetalDrawingSVG project={project} svgRef={svg} />
            )}
            <div className="mt-2 flex items-center justify-between">
              <button className={button} disabled={sheet === 0} onClick={() => setSheet(sheet - 1)}>
                Previous
              </button>
              <span>
                {number} · Sheet {sheet + 1} of {pages + items.length}
              </span>
              <button
                className={button}
                disabled={sheet === pages + items.length - 1}
                onClick={() => setSheet(sheet + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </fieldset>
    </div>
  );
}
