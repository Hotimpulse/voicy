export interface CharacterReplacementSettings {
  comfyPath: string;
  modelDirectory: string;
  outputDirectory: string;
}
export interface CharacterReplacementRequest {
  sourcePath: string;
  targetPath: string;
  startSeconds: number;
  durationSeconds: number;
  resolution: '480p' | '576p' | '736p';
  seed: number;
  preview: boolean;
  includeHats: boolean;
  useSourceAudio: boolean;
}
export interface CharacterReplacementModel {
  key: string;
  title: string;
  filename: string;
  bytes: number;
  installed: boolean;
  revision: string;
  sourceUrl: string;
}
export interface CharacterReplacementStatus {
  settings: CharacterReplacementSettings;
  connected: boolean;
  ready: boolean;
  diagnostic: string;
  models: CharacterReplacementModel[];
  missingNodes: string[];
  workflowRevision: string;
  setupProgress?: { state: 'running' | 'completed' | 'error'; message: string; percent?: number; updatedAt: number };
  memoryProtection?: CharacterMemoryProtection;
  run?: CharacterReplacementRun;
}
export interface CharacterMemoryProtection {
  state: 'starting' | 'running' | 'error' | 'stopped';
  protected: boolean;
  updatedAt: number;
  availableBytes: number;
  totalBytes: number;
  limitBytes: number;
  reserveBytes: number;
  stopThresholdBytes: number;
  logPath: string;
  error?: string;
  exitCode?: number;
}
export interface CharacterReplacementRun {
  id: string;
  state: 'running' | 'completed' | 'error' | 'cancelled' | 'interrupted';
  startedAt: number;
  updatedAt: number;
  elapsedSeconds: number;
  stage: string;
  percent: number;
  stagePercent?: number;
  stageStartedAt?: number;
  etaSeconds?: number;
  stageEtaSeconds?: number;
  segmentIndex: number;
  segmentCount: number;
  completedSeconds: number;
  totalSeconds: number;
  segments: (CharacterReplacementResult & { durationSeconds: number; startSeconds: number })[];
  result?: CharacterReplacementResult;
  error?: string;
  diagnosticPath?: string;
  pendingPromptId?: string;
  pendingSegmentId?: string;
  sourceEnded?: boolean;
  request?: CharacterReplacementRequest;
}
export interface CharacterReplacementResult {
  outputPath: string;
  metadataPath: string;
  preview: boolean;
  promptId: string;
}

export function validateCharacterReplacement(value: unknown): CharacterReplacementRequest {
  if (!value || typeof value !== 'object') throw new Error('Choose a character picture and a video.');
  const row = value as Record<string, unknown>;
  for (const key of ['sourcePath', 'targetPath'])
    if (typeof row[key] !== 'string' || !row[key].trim() || row[key].includes('\0'))
      throw new Error('Choose a character picture and a video.');
  for (const [key, min, max] of [
    ['startSeconds', 0, 86400],
    ['durationSeconds', 2.5, 3600],
    ['seed', 0, 4294967295],
  ] as const)
    if (typeof row[key] !== 'number' || !Number.isFinite(row[key]) || row[key] < min || row[key] > max)
      throw new Error(`Invalid ${key}.`);
  if (!Number.isInteger(row.seed)) throw new Error('Seed must be a whole number.');
  if (!['480p', '576p', '736p'].includes(String(row.resolution))) throw new Error('Choose a supported resolution.');
  for (const key of ['preview', 'includeHats', 'useSourceAudio'])
    if (typeof row[key] !== 'boolean') throw new Error(`Invalid ${key}.`);
  return row as unknown as CharacterReplacementRequest;
}
