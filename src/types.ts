export interface SectionRow {
  id: string;
  length: number; // mm along reference face (virtual sharp to virtual sharp)
  angle: number;  // degrees on reference face side (0..360; 0 for last section)
}

export type EarsMode = 'none' | 'top' | 'bottom' | 'both';

export type EndCutMode = 'square' | 'mitre-ext' | 'mitre-int' | 'flat-bevel';

export type BendDimMode = 'nearest' | 'fromTop' | 'fromBottom';

export interface EarConfig {
  outerRadius: number; // default 5 mm (Ø10)
  holeRadius: number;  // default 2.5 mm (Ø5)
  neckWidth: number;   // default 4 mm
  neckLength: number;  // default 4 mm (straight neck from part edge to circle intersection)
}

export interface CornerFillets {
  topLeft?: number;     // mm radius at top-left corner (s=0, left)
  topRight?: number;    // mm radius at top-right corner (s=0, right)
  bottomLeft?: number;  // mm radius at bottom-left corner (s=H, left)
  bottomRight?: number; // mm radius at bottom-right corner (s=H, right)
}

export interface PartParams {
  material: string;
  densityKgPerM3: number; // Aluminium 1060 = 2705
  finish: string;
  thickness: number;      // mm (default 3)
  bendRadius: number;     // inner bend radius mm (default = thickness)
  autoBendRadius: boolean;// lock bendRadius = thickness
  extrusionLength: number;// mm (default 500)
  leftEndCut: EndCutMode; // default 'square'
  rightEndCut: EndCutMode;// default 'square'
  endCutAngle: number;    // degrees from square edge (default 45)
  leftMitreOffset?: number;  // mm shift of left mitre plane (+ = cropped tip, - = stepped back)
  rightMitreOffset?: number; // mm shift of right mitre plane (+ = cropped tip, - = stepped back)
  cornerFillets?: CornerFillets; // optional filleted outer corners (mm)
  ears: EarsMode;
  earConfig: EarConfig;
  kFactor: number;        // default 0.38333
}

export interface RevisionRow {
  zone: string;
  rev: string;
  description: string;
  date: string;
  approved: string;
}

export interface TitleBlockInfo {
  assemblyMarks?: string[];
  title: string;
  dwgNo: string;
  rev: string;
  qty?: number;
  drawnBy: string;
  checkedBy: string;
  approvedBy: string;
  date: string;
  revisions: RevisionRow[];
}

export interface DrawingOptions {
  scaleMode: 'auto' | '1:1' | '1:2' | '1:5' | '1:10';
  breakLongView: boolean;
  showProfileDimensions: boolean;
  bendDimMode: BendDimMode;
  showBendNotes: boolean;
  showWeight: boolean;
}

export interface LayoutOverrides {
  profileOffsetX: number; // mm on A3 sheet
  profileOffsetY: number;
  flatOffsetX: number;
  flatOffsetY: number;
  bendDimOffsets: Record<number, number>; // bendIndex -> extra X offset in sheet mm
  totalHeightDimOffset: number;
  totalWidthDimOffset: number;
}

export interface FlatHole {
  id: string;
  z: number;            // center distance from left end (mm, 0..extrusionLength)
  s: number;            // center developed distance from top edge (mm, 0..developedHeight)
  diameter: number;     // through-hole diameter or slot width (mm)
  slotLength?: number;  // optional overall slot length (mm, > diameter -> obround slot)
  slotAngle?: number;   // optional slot axis angle in degrees (0 = along Z, 90 = along s)
  cskDiameter?: number; // optional countersink outer diameter (mm)
  cskAngle?: number;    // optional countersink included angle (deg)
}

export interface FlatNotch {
  id: string;
  side: 'left' | 'right';
  depth: number;        // inward cut depth along Z (mm)
  sStart: number;       // developed start s from top (mm)
  sEnd: number;         // developed end s from top (mm)
  filletRadius?: number;// optional inner corner fillet radius (mm)
}

export interface PressingProject {
  sections: SectionRow[];
  part: PartParams;
  holes?: FlatHole[];
  notches?: FlatNotch[];
  titleBlock: TitleBlockInfo;
  drawing: DrawingOptions;
  layout: LayoutOverrides;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface ComputedBend {
  index: number;           // 0-based bend index (between section index and index+1)
  inputAngle: number;      // original angle in table (e.g., 95, 265, 315)
  direction: 'UP' | 'DOWN';
  bendAngle: number;       // deflection angle in degrees (0..180), e.g., 85, 85, 135
  insideRadius: number;    // R
  setback: number;         // tangent setback along reference face
  bendAllowance: number;   // BA along neutral axis
  flatCenterFromTop: number;
  flatCenterFromBottom: number;
  flatZoneStart: number;   // distance from top edge to bend tangent start
  flatZoneEnd: number;     // distance from top edge to bend tangent end
  vertex: Point2D;         // virtual sharp on reference face
  arcCenter: Point2D;
  refArcStart: Point2D;
  refArcEnd: Point2D;
  refArcRadius: number;
  oppArcStart: Point2D;
  oppArcEnd: Point2D;
  oppArcRadius: number;
  ccw: boolean;            // true for UP bend (CCW), false for DOWN bend (CW)
  callout: string;         // e.g. "UP 85° R 3"
}

export interface ComputedSegment {
  index: number;
  length: number;          // virtual-sharp length from table
  flatLength: number;      // straight flat length between tangent points
  dir: Point2D;            // unit direction vector
  thicknessNormal: Point2D;// unit normal pointing into sheet thickness
  refStart: Point2D;       // virtual sharp start
  refEnd: Point2D;         // virtual sharp end
  refStraightStart: Point2D;
  refStraightEnd: Point2D;
  oppStraightStart: Point2D;
  oppStraightEnd: Point2D;
}

export interface EarPlacement {
  side: 'left' | 'right';
  edge: 'top' | 'bottom';
  centerX: number; // in flat-pattern coords (X: 0..extrusionLength, Y: 0..developedHeight, Y down)
  centerY: number;
  outerRadius: number;
  holeRadius: number;
  neckTopY: number;
  neckBottomY: number;
  neckOuterX: number; // where neck meets outer circle
  edgeX: number;      // 0 or extrusionLength
}

export interface FlatEdgePoint {
  s: number; // developed distance from top edge (0..developedHeight)
  z: number; // X position on flat blank (0..extrusionLength)
}

export interface ComputedPressing {
  segments: ComputedSegment[];
  bends: ComputedBend[];
  developedHeight: number; // total flat pattern height (mm)
  extrusionLength: number; // total flat pattern width (mm)
  flatLeftEdge: FlatEdgePoint[];  // sampled left contour from s=0 to s=developedHeight
  flatRightEdge: FlatEdgePoint[]; // sampled right contour from s=0 to s=developedHeight
  leftMaxInset: number;           // max z inset from left (0 for square)
  rightMaxInset: number;          // max inset from right (0 for square)
  profilePolygon: Point2D[]; // closed 2D profile polygon (Y-up math coords)
  profilePolygonS: number[]; // developed arc-length s for each vertex of profilePolygon
  profileRefChain: Point2D[]; // paired reference-face stations along s (0..H)
  profileOppChain: Point2D[]; // paired opposite-face stations along s (0..H)
  profileChainS: number[];    // developed arc-length s for each paired station
  profileRefPolyline: Point2D[]; // reference face virtual-sharp vertices
  profileBounds: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
  ears: EarPlacement[];
  holes: FlatHole[];
  notches: FlatNotch[];
  flatAreaMm2: number;
  weightKg: number;
  warnings: string[];
}

// ==================== GENERAL 3D SHEET METAL (OCCT WASM) ====================

export interface FlatCurve2D {
  kind: 'line' | 'arc' | 'circle' | 'polyline';
  // Line endpoints
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  // Arc / Circle
  cx?: number;
  cy?: number;
  r?: number;
  startAngle?: number; // radians
  endAngle?: number;   // radians
  ccw?: boolean;
  // Polyline (B-splines, ellipses, unrolled bend cutouts)
  points?: Point2D[];
  closed?: boolean;
}

export interface SheetMetalBend {
  id: string;
  index: number;          // 1-based bend number (B1, B2, ...)
  parentFlangeId: number;
  childFlangeId: number;
  direction: 'UP' | 'DOWN';
  angleDeg: number;       // deflection angle in degrees (0..180)
  insideRadius: number;   // inner bend radius R (mm)
  bendAllowance: number;  // BA along neutral axis (mm)
  bendLength: number;     // total material length along bend axis (mm)
  /** Trimmed centerline segments in 2D flat pattern coordinates (mm, Y-up) */
  centerLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  /** 3D bend axis & origin */
  axis3D: {
    origin: [number, number, number];
    dir: [number, number, number];
  };
  callout: string;        // e.g. "UP 90° R6"
}

export interface Countersink {
  flange: number;
  x: number;
  y: number;
  bore: number;
  mouth: number;
  angle: number;
  farSide: boolean;
}

export interface SheetMetalFlatPattern {
  countersinks?: Countersink[];
  cutCurves: FlatCurve2D[];
  bends: SheetMetalBend[];
  width: number;          // overall X blank size (mm)
  height: number;         // overall Y blank size (mm)
  flatAreaMm2: number;
}

export interface SheetMetalMesh {
  surfaceFaces?: Array<{
    area: number;
    centre: [number, number, number];
    concaveAxis?: [number, number, number];
  }>;
  planarNormals?: Array<[number, number, number] | null>;
  positions: number[];     // flat [x,y,z, ...]
  normals: number[];       // flat [nx,ny,nz, ...]
  indices: number[];       // triangle indices
  edgePositions: number[]; // feature edges [x1,y1,z1, x2,y2,z2, ...]
  /** Per-triangle face index in the OCCT face list */
  faceIds: number[];
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
  };
}

export interface SheetMetalFlangeInfo {
  id: number;
  areaMm2: number;
  center3D: [number, number, number];
  normal3D: [number, number, number];
}

export interface SheetMetalPart {
  id: string;
  rawName: string;
  title: string;
  dwgNo: string;
  faceCount: number;
  thickness: number;
  kFactor: number;
  volumeMm3: number;
  surfaceAreaMm2: number;
  flangeCount: number;
  bendCount: number;
  rootFlangeId: number;
  flanges: SheetMetalFlangeInfo[];
  flat: SheetMetalFlatPattern;
  mesh: SheetMetalMesh;
  warnings: string[];
  verification: {
    status: 'pass' | 'warn' | 'fail';
    areaErrorPct: number;
    summary: string;
  };
}

export interface SheetMetalProject {
  part: SheetMetalPart;
  material: string;
  densityKgPerM3: number;
  finish: string;
  kFactor: number;
  titleBlock: TitleBlockInfo;
  /** Original STEP text retained in memory so changing K-factor or root flange re-unfolds live */
  stepText?: string;
  solidIndex?: number;
}
