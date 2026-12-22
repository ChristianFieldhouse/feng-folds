export interface FabricationFilenameMeta {
  thicknessMm: number;
  material: string;
  qty?: number;
}

/**
 * Formats a clean fabrication filename:
 *   Name (thickness, Material, N OFF).EXT
 * e.g. "Bracket 23 (3mm, 1050 Aluminium, 4 OFF).DXF"
 */
export function buildFabricationFilename(
  title: string,
  ext: 'DXF' | 'STEP',
  meta?: FabricationFilenameMeta
): string {
  const cleanName =
    (title || 'pressing')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'pressing';

  if (!meta) {
    return `${cleanName}.${ext}`;
  }

  const thickNum = Number.isInteger(meta.thicknessMm)
    ? String(meta.thicknessMm)
    : Number(meta.thicknessMm.toFixed(2)).toString();
  const cleanMat = (meta.material || 'Sheet Metal')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const qty = Math.max(1, Math.floor(meta.qty ?? 1));

  return `${cleanName} (${thickNum}mm, ${cleanMat}, ${qty} OFF).${ext}`;
}

export function buildDxfFilename(title: string, meta?: FabricationFilenameMeta): string {
  return buildFabricationFilename(title, 'DXF', meta);
}

export function buildStepFilename(title: string, meta?: FabricationFilenameMeta): string {
  return buildFabricationFilename(title, 'STEP', meta);
}
