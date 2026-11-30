import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export interface PreviewRecord {
  id: string;
  module: string;
  projectDirectory: string;
  sourceFile: string;
  [key: string]: unknown;
}
export function parseRows(stdout: string): PreviewRecord[] {
  const data = JSON.parse(stdout);
  if (!data || !Array.isArray(data.previews)) throw new Error('The CLI did not return a supported preview list');
  return data.previews;
}
export function sourcePath(row: PreviewRecord): string {
  if (typeof row.sourceFile !== 'string' || !row.sourceFile.trim() || !row.sourceFile.endsWith('.kt') || !isAbsolute(row.projectDirectory ?? '')) {
    throw new Error('Unsupported mapping: reliable sourceFile/projectDirectory is missing');
  }
  try { return realpathSync(resolve(row.projectDirectory, row.sourceFile)); }
  catch { throw new Error('Unsupported mapping: sourceFile is unavailable'); }
}
export function selectPreviews(rows: PreviewRecord[], path: string): PreviewRecord[] {
  // Unknown sources cannot safely be excluded from the selected file.
  const selected = rows.filter((row) => sourcePath(row) === path);
  if (new Set(selected.map((row) => row.module)).size > 1) throw new Error('File found in multiple modules; mapping is ambiguous');
  for (const row of selected) {
    if (typeof row.module !== 'string' || !/^:?[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*$/.test(row.module)) throw new Error('Could not determine the preview module');
    if (typeof row.id !== 'string' || !row.id.trim() || /[\r\n\0]/.test(row.id)) throw new Error('Unsupported preview ID');
  }
  const ids = new Set(selected.map((row) => row.id));
  if (rows.some((row) => row.module === selected[0]?.module && ids.has(row.id) && sourcePath(row) !== path)) {
    throw new Error('Preview ID is ambiguous across source files');
  }
  return selected;
}
