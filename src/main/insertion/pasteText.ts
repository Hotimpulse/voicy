import { clipboard } from 'electron';
import { ProcessRunner } from '../jobs/processRunner';

const processes = new ProcessRunner();

const EDITABLE_CONTROL_SCRIPT = `
function Test-Editable($element) {
  if ($null -eq $element) { return $false }
  $current = $element.Current
  if (!$current.IsEnabled -or !$current.IsKeyboardFocusable) { return $false }
  $value = $null
  if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$value)) {
    return !$value.Current.IsReadOnly
  }
  $text = $null
  if ($element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$text)) {
    $readOnly = $text.DocumentRange.GetAttributeValue([System.Windows.Automation.TextPattern]::IsReadOnlyAttribute)
    return ($readOnly -is [bool] -and !$readOnly)
  }
  return $false
}
`;

const PASTE_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class VoicyKeyboard {
  private const int INPUT_KEYBOARD = 1;
  private const ushort VK_CONTROL = 0x11;
  private const ushort VK_V = 0x56;
  private const uint KEYEVENTF_KEYUP = 0x0002;

  [StructLayout(LayoutKind.Sequential)]
  private struct INPUT {
    public int type;
    public INPUTUNION inputUnion;
  }

  [StructLayout(LayoutKind.Explicit)]
  private struct INPUTUNION {
    [FieldOffset(0)]
    public MOUSEINPUT mi;

    [FieldOffset(0)]
    public KEYBDINPUT ki;

    [FieldOffset(0)]
    public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct HARDWAREINPUT {
    public uint uMsg;
    public ushort wParamL;
    public ushort wParamH;
  }

  [DllImport("user32.dll", SetLastError = true)]
  private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  private static INPUT Key(ushort vk, bool keyUp) {
    return new INPUT {
      type = INPUT_KEYBOARD,
      inputUnion = new INPUTUNION {
        ki = new KEYBDINPUT {
          wVk = vk,
          wScan = 0,
          dwFlags = keyUp ? KEYEVENTF_KEYUP : 0,
          time = 0,
          dwExtraInfo = IntPtr.Zero
        }
      }
    };
  }

  public static void Paste() {
    INPUT[] inputs = new INPUT[] {
      Key(VK_CONTROL, false),
      Key(VK_V, false),
      Key(VK_V, true),
      Key(VK_CONTROL, true)
    };

    uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent != inputs.Length) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
  }
}
"@

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
${EDITABLE_CONTROL_SCRIPT}
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
if ([VoicyKeyboard]::GetForegroundWindow().ToInt64() -ne $expectedWindow -or
    !(Test-Editable $focused) -or
    (($focused.GetRuntimeId() -join ',') -ne $expectedElement)) { exit 42 }

[VoicyKeyboard]::Paste()
`;

interface TextTarget {
  window: number;
  element: string;
}

/** Owns a single final delivery; cancellation invalidates pending detection and paste. */
export class FinalTextInserter {
  private session?: { id: string; claimed: boolean; controller: AbortController };

  beginSession(id: string): void {
    this.cancelSession();
    this.session = { id, claimed: false, controller: new AbortController() };
  }

  async finishSession(id: string, text: string): Promise<void> {
    const session = this.session;
    if (!session || session.id !== id || session.claimed) return;
    session.claimed = true;
    try {
      if (!text) return;
      // Inspect at delivery time: the user can choose a different field while recording.
      const target = await this.detectTarget(session.controller.signal);
      if (this.session !== session || session.controller.signal.aborted) return;
      clipboard.writeText(text);
      if (!target) return;
      await processes
        .run({
          command: 'powershell.exe',
          args: [
            '-NoProfile',
            '-STA',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `$expectedWindow = ${target.window}\n$expectedElement = '${target.element}'\n${PASTE_SCRIPT}`,
          ],
          category: 'text insertion',
          signal: session.controller.signal,
          timeoutMs: 15_000,
        })
        .catch(() => undefined); // Clipboard remains available if the field disappeared or paste was blocked.
    } finally {
      if (this.session === session) this.session = undefined;
    }
  }

  cancelSession(id?: string): void {
    if (id && this.session?.id !== id) return;
    this.session?.controller.abort();
    this.session = undefined;
  }

  dispose(): void {
    this.cancelSession();
  }

  private async detectTarget(signal: AbortSignal): Promise<TextTarget | undefined> {
    try {
      const result = await processes.run({
        command: 'powershell.exe',
        args: ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', FOCUSED_TEXT_CONTROL_SCRIPT],
        category: 'text target detection',
        signal,
        timeoutMs: 5_000,
        maxCaptureBytes: 2_000,
      });
      const [flag, rawWindow, element] = result.stdout.trim().split('|');
      const window = Number(rawWindow);
      if (flag === '1' && Number.isSafeInteger(window) && window > 0 && /^-?\d+(,-?\d+)*$/.test(element)) {
        return { window, element };
      }
    } catch {
      /* Unsupported accessibility providers use clipboard-only delivery. */
    }
    return undefined;
  }
}

const FOCUSED_TEXT_CONTROL_SCRIPT = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class VoicyFocusedWindow {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
}
"@
${EDITABLE_CONTROL_SCRIPT}
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
if (Test-Editable $focused) {
  $window = [VoicyFocusedWindow]::GetForegroundWindow().ToInt64()
  $element = $focused.GetRuntimeId() -join ','
  [Console]::Out.Write("1|$window|$element")
} else { [Console]::Out.Write("0") }
`;
