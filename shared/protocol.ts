export const RUN_EVENT = 'compose-preview.run';
export interface PreviewFile {
  path: string;
  relativePath: string;
}
export type FileSearchScope = 'project' | 'all';
export interface FileSearchResult {
  files: PreviewFile[];
  limited: boolean;
}
export interface ImageCapabilities {
  copyPng: boolean;
  revealInFinder: boolean;
  savePng?: boolean;
}
export interface CaptureView {
  id: string;
  previewId: string;
  label: string;
  available: boolean;
  projectRelativePath?: string;
  error?: string;
}
export interface CommandResult {
  phase: string;
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  stderr: string;
}
export interface RunSnapshot {
  id: string;
  version: number;
  directory: string;
  path: string;
  status: 'discovering' | 'rendering' | 'succeeded' | 'failed' | 'cancelled' | 'empty' | 'interrupted';
  message: string;
  module?: string;
  progress: { done: number; total: number };
  captures: CaptureView[];
  commands: CommandResult[];
  error?: string;
}
export interface RunEvent { id: string; version: number }
