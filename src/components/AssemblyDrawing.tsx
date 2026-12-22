import { Vector3 } from 'three';
import { Item, mark, mm, world } from '../geometry/assembly';
import { DrawingBorder, DrawingTitleBlock } from './DrawingTemplate';
import type { SheetMetalProject } from '../types';

const tint = (p: Item) => (p.kind === 'Profile' ? '#bed4de' : '#f1c987');
export const rowsPerPage = 12;
export const gaPages = (count: number) => Math.ceil(count / rowsPerPage);

type ViewProps = {
  items: Item[];
  axes: Vector3[];
  box: [number, number, number, number];
  label: string;
  iso?: boolean;
  wall?: number;
  page?: number;
};

// A large GA can have hundreds of thousands of facets. Keep the drawing
// annotations vector and reuse the same high-resolution geometry on each page.
type Projection = {
  image: string;
  left: number;
  top: number;
  width: number;
  height: number;
  centres: { x: number; y: number }[];
};
const gaCache = new WeakMap<Item[], Map<string, Projection>>();

function largeProjection(items: Item[], axes: Vector3[], box: ViewProps['box'], iso: boolean) {
  let cache = gaCache.get(items);
  if (!cache) {
    cache = new Map();
    gaCache.set(items, cache);
  }
  const key = box.join(',');
  const saved = cache.get(key);
  if (saved) return saved;
  const [left, top, w, h] = box;
  const [u, v] = axes;
  const p = new Vector3();
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity;
  const centres = items.map(({ part }) => {
    const points = part.mesh.positions;
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i);
      const x = p.dot(u),
        y = -p.dot(v);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    l = Math.min(l, x0);
    r = Math.max(r, x1);
    t = Math.min(t, y0);
    b = Math.max(b, y1);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  });
  const scale = Math.min((w - (iso ? 50 : 28)) / (r - l || 1), (h - 29) / (b - t || 1));
  const X = (x: number) => w / 2 + (x - (l + r) / 2) * scale;
  const Y = (y: number) => h / 2 + (y - (t + b) / 2) * scale;
  const canvas = document.createElement('canvas');
  canvas.width = w * 12;
  canvas.height = h * 12;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(12, 12);
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 0.14;
  for (const { part, kind } of items) {
    ctx.strokeStyle = iso ? (kind === 'Profile' ? '#24658a' : '#ad6612') : '#22384a';
    const edges = part.mesh.edgePositions;
    ctx.beginPath();
    for (let i = 0; i < edges.length; i += 6) {
      p.fromArray(edges, i);
      ctx.moveTo(X(p.dot(u)), Y(-p.dot(v)));
      p.fromArray(edges, i + 3);
      ctx.lineTo(X(p.dot(u)), Y(-p.dot(v)));
    }
    ctx.stroke();
  }
  const result = {
    image: canvas.toDataURL('image/png'),
    left: left + X(l),
    top: top + Y(t),
    width: r - l,
    height: b - t,
    centres: centres.map((c) => ({ x: left + X(c.x), y: top + Y(c.y) })),
  };
  cache.set(key, result);
  return result;
}

function LargeView({ items, axes, box, label, iso, page }: ViewProps) {
  const [left, top, w, h] = box;
  const view = largeProjection(items, axes, box, !!iso);
  const right = 2 * left + w - view.left,
    bottom = 2 * top + h - view.top;
  const first = (page ?? 0) * rowsPerPage;
  const labels = view.centres.slice(first, first + rowsPerPage).map((c, i) => ({ ...c, id: first + i }));
  return (
    <g fontSize={3} fill="#192e40">
      <image href={view.image} x={left} y={top} width={w} height={h} />
      <text x={left + 3} y={top + 5} fontWeight="bold">
        {label}
      </text>
      {!iso && (
        <g textAnchor="middle">
          <path
            stroke="#64748b"
            strokeWidth={0.16}
            fill="none"
            d={`M${view.left} ${bottom + 2}v7m0 -2H${right}m0 2v-7 M${right + 2} ${view.top}h7m-2 0V${bottom}m2 0h-7`}
          />
          <text x={left + w / 2} y={bottom + 11}>
            {mm(view.width)}
          </text>
          <text transform={`translate(${right + 11} ${top + h / 2}) rotate(-90)`}>
            {mm(view.height)}
          </text>
        </g>
      )}
      {iso &&
        [false, true].map((side) => {
          const group = labels.filter((c) => c.x > left + w / 2 === side).sort((a, b) => a.y - b.y);
          return group.map((c, i) => {
            const x = left + (side ? w - 7 : 7),
              y = top + 10 + ((i + 0.5) * (h - 18)) / group.length;
            return (
              <g key={c.id}>
                <line x1={x} y1={y} x2={c.x} y2={c.y} stroke="#192e40" strokeWidth={0.25} />
                <circle cx={c.x} cy={c.y} r={0.85} />
                <circle cx={x} cy={y} r={4.5} fill="white" stroke="#192e40" strokeWidth={0.3} />
                <text x={x} y={y + 0.9} textAnchor="middle" fontSize={2.45}>
                  {mark(c.id)}
                </text>
              </g>
            );
          });
        })}
    </g>
  );
}

function View({ items, axes, box, label, iso, page, wall }: ViewProps) {
  if (items.length > 50 && typeof document !== 'undefined') {
    return <LargeView {...{ items, axes, box, label, iso, page }} />;
  }
  const [left, top, w, h] = box;
  const [u, v] = axes;
  const depth = new Vector3().crossVectors(u, v);
  const project = (a: number[], i: number) => {
    const p = new Vector3().fromArray(a, i);
    return { x: p.dot(u), y: -p.dot(v), z: p.dot(depth) };
  };
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity;
  const models = items.map((item) => {
    const { positions, indices, edgePositions } = item.part.mesh;
    const points = [];
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const p = project(positions, i);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
      points.push(p);
    }
    l = Math.min(l, x0);
    r = Math.max(r, x1);
    t = Math.min(t, y0);
    b = Math.max(b, y1);
    return { item, points, indices, edgePositions, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  });
  const pad = page === undefined ? 14 : 25;
  const scale = Math.min((w - 2 * pad) / (r - l || 1), (h - 29) / (b - t || 1));
  const X = (x: number) => left + w / 2 + (x - (l + r) / 2) * scale;
  const Y = (y: number) => top + h / 2 + (y - (b + t) / 2) * scale;
  const xy = (p: { x: number; y: number }) => mm(X(p.x)) + ',' + mm(Y(p.y));
  const triangles: { d: string; z: number; fill: string }[] = [];
  const paths = models.map(({ points, indices, item, edgePositions }) => {
    if (iso)
      for (let i = 0; i < indices.length; i += 3) {
        const a = points[indices[i]],
          b = points[indices[i + 1]],
          c = points[indices[i + 2]];
        if ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) >= 0) continue;
        triangles.push({
          d: 'M' + xy(a) + 'L' + xy(b) + ' ' + xy(c) + 'Z',
          z: (a.z + b.z + c.z) / 3,
          fill: tint(item),
        });
      }
    const lines = new Set<string>();
    for (let i = 0; i < edgePositions.length; i += 6) {
      const a = xy(project(edgePositions, i)),
        b = xy(project(edgePositions, i + 3));
      if (a !== b) lines.add('M' + (a < b ? a + 'L' + b : b + 'L' + a));
    }
    return [...lines].join('');
  });
  const labels = models
    .map((m, i) => ({ ...m, i }))
    .filter((m) => page !== undefined && Math.floor(m.i / rowsPerPage) === page);
  return (
    <g fontSize={3} fill="#192e40">
      <text x={left + 3} y={top + 5} fontWeight="bold">
        {label}
      </text>
      {triangles
        .sort((a, b) => a.z - b.z)
        .map((p, i) => (
          <path key={i} d={p.d} fill={p.fill} stroke={p.fill} strokeWidth={0.08} />
        ))}
      {paths.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke={iso ? '#385569' : '#182e3f'}
          strokeWidth={iso ? 0.14 : 0.23}
        />
      ))}
      {!iso && (
        <g textAnchor="middle">
          <path
            stroke="#64748b"
            strokeWidth={0.16}
            fill="none"
            d={`M${X(l)} ${Y(b) + 2}v7m0 -2H${X(r)}m0 2v-7 M${X(r) + 2} ${Y(t)}h7m-2 0V${Y(b)}m2 0h-7`}
          />
          <text x={left + w / 2} y={Y(b) + 11}>
            {mm(r - l)}
          </text>
          <text transform={`translate(${X(r) + 11} ${top + h / 2}) rotate(-90)`}>{mm(b - t)}</text>
        </g>
      )}
      {!iso &&
        items.length === 1 &&
        u === items[0].info.axes[0] &&
        items[0].info.cutNormals.map((normal, end) => {
          // A plane only shows its true angle in a view looking along the face.
          if (!normal || Math.abs(normal.dot(depth)) > 1e-5) return null;
          const slope = normal.dot(v) / normal.dot(u);
          if (!Number.isFinite(slope) || Math.abs(slope) < 0.001) return null;
          const theta = Math.atan(Math.abs(slope));
          const sx = end ? -1 : 1;
          const sy = Math.sign(slope) * sx;
          const x = X(end ? r : l);
          const y = Y(sy > 0 ? t : b);
          const radius = Math.min(17, (Y(b) - Y(t)) * 0.56, (X(r) - X(l)) * 0.32);
          const dx = Math.sin(theta),
            dy = Math.cos(theta);
          const outside = (radius + 5) * Math.sin(theta / 2) < 5;
          const tx = outside ? -6 : (radius + 5) * Math.sin(theta / 2);
          const ty = outside ? radius * 0.8 : (radius + 5) * Math.cos(theta / 2);
          const angle = Number(((theta * 180) / Math.PI).toFixed(1));
          return (
            <g key={end} transform={`translate(${x} ${y})`} aria-label="Mitre angle">
              <g transform={`scale(${sx} ${sy})`}>
                <path
                  stroke="#192e40"
                  strokeWidth={0.23}
                  fill="none"
                  d={`M0 0V${radius + 3} M0 ${radius}A${radius} ${radius} 0 0 0 ${radius * dx} ${radius * dy}`}
                />
                <path d={`M0 ${radius}l2 -0.55v0.9Z`} />
                <path
                  transform={`translate(${radius * dx} ${radius * dy}) rotate(${-angle})`}
                  d="M0 0l-2 -0.55v0.9Z"
                />
              </g>
              <text x={sx * tx} y={sy * ty + 1.1} fontWeight={700} fontSize={3.6} textAnchor="middle">
                {angle}°
              </text>
            </g>
          );
        })}
      {wall !== undefined && wall > 0 && (
        <g transform={`translate(${X((l + r) / 2)} ${Y(t)})`} aria-label="Wall thickness">
          {/* Outside arrows touch the two skins midway along the straight top wall. */}
          <line x1={0} x2={0} y1={-6} y2={wall * scale + 7} stroke="#192e40" strokeWidth={0.24} />
          <path d={`M0 0l-0.75 -2.8h1.5Z M0 ${wall * scale}l-0.75 2.8h1.5Z`} />
          <text x={1.8} y={-2.1} fontSize={3.5} fontWeight={700}>
            {mm(wall)} mm
          </text>
        </g>
      )}
      {[false, true].map((right) => {
        const side = labels.filter((m) => X(m.x) > left + w / 2 === right).sort((a, b) => a.y - b.y);
        return side.map((m, j) => {
          const x = left + (right ? w - 7 : 7),
            y = top + 10 + ((j + 0.5) * (h - 18)) / side.length;
          return (
            <g key={m.i}>
              <path d={`M${x} ${y}L${X(m.x)} ${Y(m.y)}`} stroke="#395361" strokeWidth={0.24} />
              <circle cx={X(m.x)} cy={Y(m.y)} r={0.7} />
              <circle cx={x} cy={y} r={4.4} fill="white" stroke="#395361" strokeWidth={0.3} />
              <text x={x} y={y + 1} fontSize={2.7} textAnchor="middle">
                {mark(m.i)}
              </text>
            </g>
          );
        });
      })}
    </g>
  );
}

export function AssemblyDrawing({
  items,
  project,
  page,
  index,
  svgRef,
}: {
  items: Item[];
  project: SheetMetalProject;
  page: number;
  index: number;
  svgRef: React.RefObject<SVGSVGElement | null>;
}) {
  const ga = index < 0;
  const list = ga ? items : [items[index]];
  const [x, y, z] = ga ? world : list[0].info.axes;
  const iso = [
    x.clone().addScaledVector(z, 0.56).normalize(),
    y.clone().addScaledVector(x, -0.28).addScaledVector(z, 0.5).normalize(),
  ];
  const from = page * rowsPerPage;
  const { info } = list[0];
  return (
    <svg
      ref={svgRef}
      viewBox="0 0 420 297"
      className="w-full bg-white"
      fontFamily="Arial, sans-serif"
      fill="#142b3c"
    >
      <rect width={420} height={297} fill="white" />
      <DrawingBorder />
      <text x={16} y={20} fontSize={4.4} fontWeight="bold">
        {ga ? 'GENERAL ARRANGEMENT' : 'WELDMENT PROFILE'} / {project.titleBlock.dwgNo}
      </text>
      <text x={405} y={20} textAnchor="end" fontSize={3}>
        ALL DIMENSIONS IN mm / VIEWS FITTED INDIVIDUALLY
      </text>
      <View
        items={list}
        axes={[x, y]}
        box={[15, 24, ga ? 189 : 252, ga ? 137 : 103]}
        label={ga ? 'FRONT · XY' : 'ELEVATION'}
      />
      <View
        items={list}
        axes={[x, z]}
        box={[15, ga ? 164 : 131, ga ? 189 : 252, ga ? 78 : 108]}
        label={ga ? 'PLAN · XZ' : 'PLAN'}
      />
      <View
        items={list}
        axes={[z, y]}
        box={ga ? [207, 164, 103, 78] : [271, 24, 134, 103]}
        label={ga ? 'SIDE · ZY' : 'END VIEW'}
        wall={ga ? undefined : info.wall}
      />
      <View
        items={list}
        axes={iso}
        box={ga ? [207, 24, 198, 137] : [271, 131, 134, 108]}
        label="ISOMETRIC"
        iso
        page={ga ? page : undefined}
      />
      {ga ? (
        <g fontSize={3}>
          <text x={315} y={170} fontWeight="bold">
            PARTS LIST / {page + 1} OF {gaPages(items.length)}
          </text>
          <text x={315} y={176} fontSize={2.6}>
            MARK
          </text>
          <text x={329} y={176} fontSize={2.6}>
            PART
          </text>
          <text x={380} y={176} fontSize={2.6}>
            L / THK
          </text>
          {items.slice(from, from + rowsPerPage).map((p, i) => (
            <g key={i} transform={`translate(315 ${181 + 5.2 * i})`}>
              <rect x={0} y={-3.3} width={11} height={4.6} fill={tint(p)} />
              <text x={2}>{mark(from + i)}</text>
              <text x={14} fontSize={Math.min(2.8, 79 / Math.max(1, p.name.length))}>
                {p.name.slice(0, 40)}
              </text>
              <text x={65} fontSize={2.65}>
                {p.kind === 'Profile' ? 'L ' + mm(p.info.size[0]) : 'T ' + mm(p.part.thickness)}
              </text>
            </g>
          ))}
          <text x={17} y={255} fontSize={3.5} fontWeight="bold">
            {items.length} COMPONENTS / ONE PER MARK
          </text>
          <text x={17} y={263}>
            Blue = profile, L = overall length. Amber = sheet metal, T = thickness.
          </text>
          <text x={17} y={271}>
            See individual part drawings for materials and details. Dimensions show overall extents.
          </text>
          <text x={17} y={279}>
            Area sums the parts before assembly, excluding box-section inner walls.
          </text>
        </g>
      ) : (
        <g fontSize={3.5}>
          <text x={17} y={251} fontWeight="bold">
            {list[0].name.slice(0, 65)}
          </text>
          <text x={17} y={260}>
            OVERALL LENGTH {mm(info.size[0])} mm / SECTION ENVELOPE{' '}
            {info.size.slice(1).map(mm).join(' × ')} mm
            {info.wall ? '   /   WALL   ' + mm(info.wall) + ' mm' : ''}
          </text>
          <text x={17} y={269}>
            END ANGLES FROM SQUARE LEFT {info.cuts[0]} RIGHT {info.cuts[1]}
          </text>
          <text x={17} y={278} fontSize={3}>
            {info.profileAreaMm2 < list[0].part.surfaceAreaMm2
              ? 'Area excludes box-section inner walls and includes cut ends.'
              : 'Area includes all modelled faces. Check end preparation against STEP.'}
          </text>
        </g>
      )}
      <DrawingTitleBlock
        titleBlock={project.titleBlock}
        material={project.material}
        finish={project.finish}
        scale="NTS"
        surfaceAreaMm2={list.reduce(
          (s, p) => s + (p.kind === 'Profile' ? p.info.profileAreaMm2 : 2 * p.part.flat.flatAreaMm2),
          0,
        )}
        weightKg={list.reduce((s, p) => s + p.part.volumeMm3 * p.density * 1e-9, 0)}
      />
    </svg>
  );
}
