export type Settings = {
  renderAfterFileSelection: boolean;
  showPreviewIds: boolean;
  exportColumns: 'auto' | number;
  exportTheme: 'auto' | 'light' | 'dark';
};

export const DEFAULT_SETTINGS: Settings = {
  renderAfterFileSelection: true, showPreviewIds: true, exportColumns: 'auto', exportTheme: 'auto',
};

export function normalizeSettings(value: unknown): Settings {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const columns = input['export-columns'];
  return {
    renderAfterFileSelection: input['render-after-file-selection'] === 'false' ? false : true,
    showPreviewIds: input['show-preview-ids'] === 'false' ? false : true,
    exportColumns: typeof columns === 'string' && /^[1-8]$/.test(columns) ? Number(columns) : 'auto',
    exportTheme: input['export-theme'] === 'light' || input['export-theme'] === 'dark' ? input['export-theme'] : 'auto',
  };
}

export async function readSettings(read: () => Promise<unknown>): Promise<Settings> {
  try { return normalizeSettings(await read()); }
  catch { return { ...DEFAULT_SETTINGS }; }
}
