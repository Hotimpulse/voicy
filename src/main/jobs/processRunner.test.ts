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

  it('captures the complete Unicode JSON report before resolving an exited process', async () => {
    const expected = JSON.stringify({
      title: 'Привет 🎤',
      formats: Array.from({ length: 6000 }, (_, index) => ({ index, title: 'Качество' })),
    });
    const result = await new ProcessRunner().run({
      command: process.execPath,
      args: [
        '-e',
        "process.stdout.write(JSON.stringify({ title: 'Привет 🎤', formats: Array.from({ length: 6000 }, (_, index) => ({ index, title: 'Качество' })) }))",
      ],
      category: 'metadata fixture',
      maxCaptureBytes: 2 * 1024 * 1024,
      timeoutMs: 5000,
    });
    expect(JSON.parse(result.stdout)).toEqual(JSON.parse(expected));
  });
});
