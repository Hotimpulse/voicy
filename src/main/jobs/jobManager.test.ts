import { describe, expect, it } from 'vitest';
import type { JobSnapshot } from '../../shared/types';
import { JobManager } from './jobManager';

describe('JobManager', () => {
  it('emits exactly one terminal transition', async () => {
    const manager = new JobManager();
    const changes: JobSnapshot[] = [];
    manager.on('change', (job: JobSnapshot) => changes.push(job));
    await expect(
      manager.run('test', 'success', async ({ update }) => {
        update('Halfway', 50);
        return 42;
      })
    ).resolves.toBe(42);
    expect(changes.filter((job) => ['completed', 'error', 'cancelled'].includes(job.state))).toHaveLength(1);
    expect(manager.list()[0]).toMatchObject({ state: 'completed', progress: 100 });
  });

  it('aborts and records cancellation', async () => {
    const manager = new JobManager();
    let id = '';
    manager.on('change', (job: JobSnapshot) => {
      id ||= job.id;
    });
    const work = manager.run(
      'test',
      'cancel',
      ({ signal }) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );
    expect(manager.cancel(id)).toBe(true);
    await expect(work).rejects.toThrow('aborted');
    expect(manager.getSnapshot(id)?.state).toBe('cancelled');
  });
});
