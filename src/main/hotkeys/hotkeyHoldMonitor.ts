import { EventEmitter } from 'node:events';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { parseAccelerator } from '../../shared/accelerators';

export class HotkeyHoldMonitor extends EventEmitter {
  private process?: ChildProcessWithoutNullStreams;

  constructor(private readonly accelerator: string) {
    super();
  }

  start(): void {
    const codes = parseAccelerator(this.accelerator);
    if (!codes?.length) {
      this.emit('error', new Error(`Unsupported push-to-talk hotkey: ${this.accelerator}`));
      return;
    }

    const script = buildPollingScript(codes);
    this.process = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
    });
    createInterface({ input: this.process.stdout }).on('line', (line) => {
      if (line === 'down') this.emit('down');
      if (line === 'up') this.emit('up');
    });
    this.process.stderr.resume();
    this.process.on('error', (error) => this.emit('error', error));
    this.process.on('exit', (code) => {
      if (this.process) this.emit('error', new Error(`Push-to-talk monitor exited with code ${code ?? 'unknown'}`));
    });
  }

  stop(): void {
    this.process?.kill();
    this.process = undefined;
  }
}

function buildPollingScript(codes: number[]): string {
  const array = codes.join(',');
  return `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Keys {
  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);
}
"@
$codes = @(${array})
$wasDown = $false
while ($true) {
  $isDown = $true
  foreach ($code in $codes) {
    if (([Keys]::GetAsyncKeyState($code) -band 0x8000) -eq 0) { $isDown = $false; break }
  }
  if ($isDown -and -not $wasDown) { [Console]::Out.WriteLine("down"); [Console]::Out.Flush() }
  if (-not $isDown -and $wasDown) { [Console]::Out.WriteLine("up"); [Console]::Out.Flush() }
  $wasDown = $isDown
  Start-Sleep -Milliseconds 25
}
`;
}
