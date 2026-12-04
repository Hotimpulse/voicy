import { app } from 'electron';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelRepositoryVersion } from '../../shared/modelRepositories';

export function modelRepositoryManifest(): string {
  return join(app.getPath('userData'), 'model-repositories.json');
}

export function selectedModelVersion(id: string): ModelRepositoryVersion | undefined {
  let state: { active?: Record<string, ModelRepositoryVersion> };
  try {
    state = JSON.parse(readFileSync(modelRepositoryManifest(), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Model version settings could not be read. Open Models to repair the selection.');
  }
  const selected = state.active?.[id];
  if (!selected) return undefined;
  if (
    !selected.path ||
    !statSync(selected.path, { throwIfNoEntry: false })?.isDirectory() ||
    !selected.files?.length ||
    selected.files.some(
      (file) => statSync(join(selected.path, file.name), { throwIfNoEntry: false })?.size !== file.size
    )
  )
    throw new Error(`The selected ${id} snapshot is incomplete. Repair it or roll back in Models.`);
  return selected;
}
