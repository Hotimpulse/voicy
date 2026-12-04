export type ModelRepositoryState = 'unchecked' | 'current' | 'update-available' | 'unknown' | 'not-installed' | 'error';
export interface ModelRepositoryVersion {
  revision?: string;
  path: string;
  fingerprint?: string;
  files?: { name: string; size: number; hash: string; sha1?: string }[];
  managed?: boolean;
}
export interface ModelRepository {
  id: string;
  title: string;
  domain: string;
  repository: string;
  sourceUrl: string;
  provider: 'huggingface' | 'github';
  state: ModelRepositoryState;
  installed: boolean;
  current?: ModelRepositoryVersion;
  latestRevision?: string;
  latestModified?: string;
  checkedAt?: string;
  totalBytes?: number;
  changedFiles?: number;
  error?: string;
  note?: string;
  canUpdate: boolean;
  canRollback: boolean;
  rollbackRevision?: string;
}
export interface ModelRepositoryLibrary {
  root: string;
  models: ModelRepository[];
}
