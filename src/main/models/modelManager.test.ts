import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelManager } from './modelManager';

const fixture = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.userData } }));
beforeEach(async () => {
  fixture.userData = await mkdtemp(join(tmpdir(), 'voicy-managed-whisper-'));
});
afterEach(async () => {
  await rm(fixture.userData, { recursive: true, force: true });
});

describe('Whisper managed revision consumption', () => {
  it('uses the verified selected file and returns to a retained previous file', async () => {
    const manager = new ModelManager();
    for (const [revision, content] of [
      ['old', 'old weights'],
      ['new', 'new weights'],
    ]) {
      const path = join(fixture.userData, revision);
      await mkdir(path);
      await writeFile(join(path, 'ggml-base.bin'), content);
    }
    for (const revision of ['new', 'old']) {
      const content = `${revision} weights`;
      const path = join(fixture.userData, revision);
      const sha1 = createHash('sha1').update(content).digest('hex');
      await writeFile(
        join(fixture.userData, 'model-repositories.json'),
        JSON.stringify({
          active: {
            'whisper-base': {
              path,
              revision,
              files: [{ name: 'ggml-base.bin', size: content.length, hash: 'verified', sha1 }],
            },
          },
        })
      );
      const status = await manager.getStatus('base');
      expect(status.path).toBe(join(path, 'ggml-base.bin'));
      expect(status.downloaded).toBe(true);
      expect(status.sha1).toBe(sha1);
    }
  });
  it('reports a damaged selection rather than loading an unrelated default', async () => {
    await writeFile(
      join(fixture.userData, 'model-repositories.json'),
      JSON.stringify({
        active: {
          'whisper-base': {
            path: join(fixture.userData, 'absent'),
            revision: 'new',
            files: [{ name: 'ggml-base.bin', size: 15 }],
          },
        },
      })
    );
    await expect(new ModelManager().getStatus('base')).rejects.toThrow('incomplete');
  });
});
