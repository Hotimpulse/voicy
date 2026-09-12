import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { JobSnapshot } from '../../shared/types';

const MAX_RETAINED_JOBS = 100;

export class JobManager extends EventEmitter {
  private readonly jobs = new Map<string, JobSnapshot>();
  private readonly controllers = new Map<string, AbortController>();

  getSnapshot(id: string): JobSnapshot | undefined {
    const job = this.jobs.get(id);
    return job ? { ...job } : undefined;
  }

  list(): JobSnapshot[] {
    return [...this.jobs.values()].map((job) => ({ ...job })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async run<T>(
    feature: string,
    operation: string,
    work: (context: {
      id: string;
      signal: AbortSignal;
      update: (status: string, progress?: number) => void;
    }) => Promise<T>
  ): Promise<T> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const controller = new AbortController();
    this.controllers.set(id, controller);
    this.set({ id, feature, operation, state: 'queued', status: 'Queued', createdAt: now, updatedAt: now });
    this.transition(id, 'running', 'Running');
    try {
      const value = await work({
        id,
        signal: controller.signal,
        update: (status, progress) => this.update(id, status, progress),
      });
      if (controller.signal.aborted) throw new Error('Job cancelled');
      this.transition(id, 'completed', 'Complete', 100);
      return value;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Job failed';
      this.transition(
        id,
        controller.signal.aborted ? 'cancelled' : 'error',
        controller.signal.aborted ? 'Cancelled' : message,
        undefined,
        message
      );
      throw error;
    } finally {
      this.controllers.delete(id);
    }
  }

  cancel(id: string): boolean {
    const controller = this.controllers.get(id);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private update(id: string, status: string, progress?: number): void {
    const current = this.jobs.get(id);
    if (!current || isTerminal(current.state)) return;
    this.set({ ...current, status, progress, updatedAt: new Date().toISOString() });
  }

  private transition(id: string, state: JobSnapshot['state'], status: string, progress?: number, error?: string): void {
    const current = this.jobs.get(id);
    if (!current || isTerminal(current.state)) return;
    this.set({ ...current, state, status, progress, error, updatedAt: new Date().toISOString() });
  }

  private set(job: JobSnapshot): void {
    this.jobs.set(job.id, job);
    this.pruneHistory();
    this.emit('change', { ...job });
  }

  private pruneHistory(): void {
    if (this.jobs.size <= MAX_RETAINED_JOBS) return;
    const terminal = [...this.jobs.values()]
      .filter((job) => isTerminal(job.state))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const job of terminal) {
      if (this.jobs.size <= MAX_RETAINED_JOBS) break;
      this.jobs.delete(job.id);
    }
  }
}

function isTerminal(state: JobSnapshot['state']): boolean {
  return state === 'completed' || state === 'error' || state === 'cancelled';
}
