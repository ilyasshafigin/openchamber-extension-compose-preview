import { expect, test } from 'bun:test';
import { parseManifestJson } from '@openchamber/sdk/schemas';
import manifest from '../package.json';
import { DEFAULT_SETTINGS, normalizeSettings, readSettings } from '../shared/settings';

test('native string settings normalize valid choices and default malformed values', () => {
  expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  expect(normalizeSettings({ 'render-after-file-selection': 'false', 'show-preview-ids': 'false', 'export-columns': '3', 'export-theme': 'dark' }))
    .toEqual({ renderAfterFileSelection: false, showPreviewIds: false, exportColumns: 3, exportTheme: 'dark' });
  expect(normalizeSettings({ 'render-after-file-selection': 'true', 'show-preview-ids': 'true', 'export-columns': '8', 'export-theme': 'light' }))
    .toEqual({ renderAfterFileSelection: true, showPreviewIds: true, exportColumns: 8, exportTheme: 'light' });
  for (const invalid of [0, 3, '0', '9', '01', '1.0', null]) {
    expect(normalizeSettings({ 'export-columns': invalid }).exportColumns).toBe('auto');
  }
  expect(normalizeSettings({ 'render-after-file-selection': false, 'show-preview-ids': 'False', 'export-theme': 'DARK' })).toEqual(DEFAULT_SETTINGS);
});

test('failed native reads use defaults', async () => {
  expect(await readSettings(async () => { throw new Error('unavailable'); })).toEqual(DEFAULT_SETTINGS);
  expect(await readSettings(async () => ({ 'show-preview-ids': 'false' }))).toEqual({ ...DEFAULT_SETTINGS, showPreviewIds: false });
});

test('manifest native settings and defaults match the parser', () => {
  const document = JSON.stringify(manifest);
  expect(parseManifestJson(document, { hostVersion: '2.11.1' }).ok).toBe(true);
  expect(parseManifestJson(document, { hostVersion: '2.11.0' })).toMatchObject({ ok: false, code: 'host-too-old' });
  const sections = manifest.openchamber.contributes.settings;
  expect(sections.map(section => section.title)).toEqual(['Panel', 'PNG export']);
  type Field = { id: string; default: string | boolean; options?: Array<{ value: string }> };
  const fields = sections.flatMap<Field>(section => section.fields);
  expect(fields.map(field => field.id)).toEqual(['render-after-file-selection', 'show-preview-ids', 'export-columns', 'export-theme']);
  expect(normalizeSettings(Object.fromEntries(fields.map(field => [field.id, String(field.default)])))).toEqual(DEFAULT_SETTINGS);
  const columns = fields.find(field => field.id === 'export-columns')!;
  expect(columns.options?.map(option => option.value)).toEqual(['auto', '1', '2', '3', '4', '5', '6', '7', '8']);
  const theme = fields.find(field => field.id === 'export-theme')!;
  expect(theme.options?.map(option => option.value)).toEqual(['auto', 'light', 'dark']);
});
