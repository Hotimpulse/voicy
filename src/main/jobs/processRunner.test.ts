import { describe, expect, it } from 'vitest';
import { ProcessError, ProcessRunner } from './processRunner';

describe('ProcessRunner', () => {
  it('drains and captures stdout and stderr', async () => {
    const result = await new ProcessRunner().run({
      command: process.execPath,
      args: ['-e', "process.stdout.write('ok'); process.stderr.write('note')"],
      category: 'fixture',
      timeoutMs: 5_000,
    });
    expect(result.stdout).toBe('ok');
    expect(result.stderr).toBe('note');
  });

  it('times out a hanging process with a structured error', async () => {
    const promise = new ProcessRunner().run({
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      category: 'hanging fixture',
      timeoutMs: 50,
      killGraceMs: 25,
    });
    await expect(promise).rejects.toMatchObject({ name: 'ProcessError', category: 'hanging fixture' });
  });
});
