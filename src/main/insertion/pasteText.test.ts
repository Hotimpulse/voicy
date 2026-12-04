import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinalTextInserter } from './pasteText';

const fixture = vi.hoisted(() => ({ writeText: vi.fn(), run: vi.fn() }));
vi.mock('electron', () => ({ clipboard: { writeText: fixture.writeText } }));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  fixture.run.mockResolvedValue({ stdout: '1|101|7,101', stderr: '', exitCode: 0 });
});

describe('final transcript delivery', () => {
  it('never inspects or changes the target during recording and claims final delivery exactly once', async () => {
    const output = new FinalTextInserter();
    output.beginSession('one');
    expect(fixture.run).not.toHaveBeenCalled();
    expect(fixture.writeText).not.toHaveBeenCalled();
    await Promise.all([output.finishSession('one', 'All words.'), output.finishSession('one', 'All words.')]);
    await output.finishSession('one', 'All words.');
    expect(fixture.writeText.mock.calls).toEqual([['All words.']]);
    expect(fixture.run.mock.calls.map(([options]) => options.category)).toEqual([
      'text target detection',
      'text insertion',
    ]);
    const paste = fixture.run.mock.calls[1][0];
    expect(paste.args.at(-1)).toContain('$expectedWindow = 101');
    expect(paste.args.at(-1)).toContain("$expectedElement = '7,101'");
    expect(paste.args.at(-1)).toContain('GetRuntimeId()');
    expect(paste.args.at(-1)).toContain('Test-Editable $focused');
    expect(paste.args.at(-1)).not.toContain('VK_BACK');
  });

  it('cannot write a missing or cancelled session to the clipboard', async () => {
    const output = new FinalTextInserter();
    await output.finishSession('missing', 'Stale');
    output.beginSession('one');
    output.cancelSession('one');
    await output.finishSession('one', 'Cancelled');
    expect(fixture.writeText).not.toHaveBeenCalled();
    expect(fixture.run).not.toHaveBeenCalled();
  });

  it('keeps a single complete clipboard copy if accessibility detection fails or paste is rejected', async () => {
    const output = new FinalTextInserter();
    fixture.run.mockRejectedValueOnce(new Error('UIA unavailable'));
    output.beginSession('one');
    await output.finishSession('one', 'Clipboard only.');
    expect(fixture.writeText.mock.calls).toEqual([['Clipboard only.']]);
    fixture.run.mockResolvedValueOnce({ stdout: '1|101|7,101' }).mockRejectedValueOnce(new Error('focus changed'));
    output.beginSession('two');
    await output.finishSession('two', 'Second full transcript.');
    expect(fixture.writeText.mock.calls).toEqual([['Clipboard only.'], ['Second full transcript.']]);
  });

  it.runIf(process.platform === 'win32')(
    'executes native focus detection and compiles the paste helper without sending input',
    async () => {
      const output = new FinalTextInserter();
      output.beginSession('native-check');
      await output.finishSession('native-check', 'Fixture words.');
      const { ProcessRunner } = await vi.importActual<typeof import('../jobs/processRunner')>('../jobs/processRunner');
      const runner = new ProcessRunner();
      const detection = fixture.run.mock.calls[0][0].args.at(-1) as string;
      const paste = fixture.run.mock.calls[1][0].args.at(-1) as string;
      const detected = await runner.run({
        command: 'powershell.exe',
        args: ['-NoProfile', '-STA', '-Command', detection],
        category: 'native detection verification',
        timeoutMs: 10000,
      });
      expect(detected.stdout.trim()).toMatch(/^(0|1\|\d+\|-?\d+(,-?\d+)*)$/);
      // Parse the entire script and compile its C# declaration. Never invoke the Paste method here.
      const encoded = Buffer.from(paste, 'utf8').toString('base64');
      const compiled = await runner.run({
        command: 'powershell.exe',
        args: [
          '-NoProfile',
          '-STA',
          '-Command',
          `$ErrorActionPreference = 'Stop'\n$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))\n` +
            '$tokens = $null; $errors = $null\n' +
            '[void][System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)\n' +
            "if ($errors.Count) { throw ($errors -join '; ') }\n" +
            paste.slice(0, paste.indexOf('Add-Type -AssemblyName UIAutomationClient')) +
            '\n[Console]::Out.Write("compiled")',
        ],
        category: 'native paste compilation',
        timeoutMs: 10000,
      });
      expect(compiled.stdout.trim()).toBe('compiled');
      await expect(
        runner.run({
          command: 'powershell.exe',
          args: ['-NoProfile', '-STA', '-Command', paste.replace('$expectedWindow = 101', '$expectedWindow = -1')],
          category: 'native focus-change rejection',
          timeoutMs: 10000,
        })
      ).rejects.toMatchObject({ exitCode: 42 });
    },
    // Three bounded PowerShell processes can exceed Vitest's 5s default on a cold Windows runner.
    35_000
  );
});
