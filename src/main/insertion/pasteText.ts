import { clipboard } from 'electron';
import { ProcessRunner } from '../jobs/processRunner';

const processes = new ProcessRunner();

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

if ($expectedWindow -ne 0 -and [VoicyKeyboard]::GetForegroundWindow().ToInt64() -ne $expectedWindow) {
  exit 42
}

[VoicyKeyboard]::Paste()
`;

export async function pasteTextIntoActiveWindow(text: string): Promise<void> {
  clipboard.writeText(text);
  await sendPaste();
}

interface LiveInsertionSession {
  id: string;
  targetReady: Promise<FocusedTextTarget>;
  targetIsTextControl: boolean;
  targetWindow?: number;
  insertedText: string;
  queue: Promise<void>;
}

interface FocusedTextTarget {
  isTextControl: boolean;
  windowHandle?: number;
}

/**
 * Keeps one editable live insertion per dictation session. Most Whisper
 * updates extend the previous hypothesis, so only the new suffix is pasted.
 * When Whisper revises the tail, only that tail is backspaced and replaced.
 */
export class LiveTextInserter {
  private session?: LiveInsertionSession;

  beginSession(id: string): void {
    const targetReady = detectFocusedTextControl();
    const session: LiveInsertionSession = {
      id,
      targetReady,
      targetIsTextControl: false,
      insertedText: '',
      queue: Promise.resolve(),
    };
    this.session = session;
    void targetReady
      .then((target) => {
        if (this.session === session) {
          session.targetIsTextControl = target.isTextControl;
          session.targetWindow = target.windowHandle;
        }
      })
      .catch(() => undefined);
  }

  update(id: string, text: string): Promise<void> {
    const session = this.session;
    if (!session || session.id !== id) return Promise.resolve();

    return this.enqueue(session, async () => {
      await session.targetReady;
      if (this.session !== session) return;

      if (text) clipboard.writeText(text);
      if (!session.targetIsTextControl || !text || session.insertedText === text) return;

      try {
        await applyTextEdit(session.insertedText, text, session.targetWindow);
        session.insertedText = text;
        clipboard.writeText(text);
      } catch (error) {
        // Do not keep editing if the original target went away. The current
        // transcript remains safely available in the clipboard.
        clipboard.writeText(text);
        session.targetIsTextControl = false;
        session.insertedText = '';
        throw error;
      }
    });
  }

  async finishSession(id: string, text: string): Promise<void> {
    const session = this.session;
    if (!session || session.id !== id) {
      if (text) clipboard.writeText(text);
      return;
    }

    try {
      await this.enqueue(session, async () => {
        await session.targetReady;
        if (this.session !== session) return;

        if (text) clipboard.writeText(text);
        if (!session.targetIsTextControl) return;

        // If no live update reached the target, this inserts the final-only
        // transcript. Otherwise it replaces the streamed hypothesis with the
        // final model's text. The edit is diffed against the text we inserted,
        // so an unchanged final transcript produces no keyboard input.
        const edit = calculateFinalTextEdit(session.insertedText, text);
        if (!edit) return;
        await sendTextEdit(edit.deleteCount, edit.insertText, session.targetWindow);
        session.insertedText = text;
        if (text) clipboard.writeText(text);
      });
    } catch {
      // A failed live replacement must not discard the completed transcript.
      // The final text is still available in the clipboard when non-empty.
      if (text) clipboard.writeText(text);
    } finally {
      if (this.session === session) this.session = undefined;
    }
  }

  cancelSession(id?: string): Promise<void> {
    const session = this.session;
    if (!session || (id && session.id !== id)) return Promise.resolve();

    return this.enqueue(session, async () => {
      await session.targetReady;
      if (this.session !== session) return;
      if (session.targetIsTextControl && session.insertedText) {
        await sendTextEdit(countCodePoints(session.insertedText), '', session.targetWindow).catch(() => undefined);
      }
      session.insertedText = '';
    }).finally(() => {
      if (this.session === session) this.session = undefined;
    });
  }

  dispose(): void {
    void this.cancelSession();
  }

  private enqueue(session: LiveInsertionSession, operation: () => Promise<void>): Promise<void> {
    const next = session.queue.then(operation, operation);
    session.queue = next.catch(() => undefined);
    return next;
  }
}

function sendPaste(expectedWindow?: number): Promise<void> {
  return processes
    .run({
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', withExpectedWindow(PASTE_SCRIPT, expectedWindow)],
      category: 'text insertion',
      timeoutMs: 15_000,
    })
    .then(() => undefined);
}

function sendTextEdit(deleteCount: number, insertText: string, expectedWindow?: number): Promise<void> {
  if (insertText) clipboard.writeText(insertText);
  return processes
    .run({
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        withTextEdit(EDIT_TAIL_SCRIPT, expectedWindow, deleteCount, Boolean(insertText)),
      ],
      category: 'live text update',
      timeoutMs: 15_000,
    })
    .then(() => undefined);
}

export interface LiveTextEdit {
  deleteCount: number;
  insertText: string;
}

export function calculateLiveTextEdit(previousText: string, nextText: string): LiveTextEdit {
  const previous = Array.from(previousText);
  const next = Array.from(nextText);
  let prefixLength = 0;
  while (
    prefixLength < previous.length &&
    prefixLength < next.length &&
    previous[prefixLength] === next[prefixLength]
  ) {
    prefixLength += 1;
  }
  return {
    deleteCount: previous.length - prefixLength,
    insertText: next.slice(prefixLength).join(''),
  };
}

export function calculateFinalTextEdit(insertedText: string, finalText: string): LiveTextEdit | undefined {
  const edit = calculateLiveTextEdit(insertedText, finalText);
  return edit.deleteCount || edit.insertText ? edit : undefined;
}

function applyTextEdit(previousText: string, nextText: string, expectedWindow?: number): Promise<void> {
  const edit = calculateLiveTextEdit(previousText, nextText);
  if (!edit.deleteCount && !edit.insertText) return Promise.resolve();
  return sendTextEdit(edit.deleteCount, edit.insertText, expectedWindow);
}

function countCodePoints(text: string): number {
  return Array.from(text).length;
}

function detectFocusedTextControl(): Promise<FocusedTextTarget> {
  return processes
    .run({
      command: 'powershell.exe',
      args: ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', FOCUSED_TEXT_CONTROL_SCRIPT],
      category: 'text target detection',
      timeoutMs: 5_000,
      maxCaptureBytes: 2_000,
    })
    .then(
      (result) => {
        const [flag, rawWindowHandle] = result.stdout.trim().split('|');
        const windowHandle = Number(rawWindowHandle);
        return {
          isTextControl: flag === '1',
          windowHandle: Number.isSafeInteger(windowHandle) && windowHandle > 0 ? windowHandle : undefined,
        };
      },
      () => ({ isTextControl: false })
    );
}

function withExpectedWindow(script: string, expectedWindow?: number): string {
  return `$expectedWindow = ${expectedWindow ?? 0}\n${script}`;
}

function withTextEdit(script: string, expectedWindow: number | undefined, deleteCount: number, paste: boolean): string {
  return `$expectedWindow = ${expectedWindow ?? 0}\n$deleteCount = ${Math.max(0, Math.floor(deleteCount))}\n$paste = $${paste}\n${script}`;
}

const EDIT_TAIL_SCRIPT = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class VoicyLiveTextKeyboard {
  private const int INPUT_KEYBOARD = 1;
  private const ushort VK_CONTROL = 0x11;
  private const ushort VK_V = 0x56;
  private const ushort VK_BACK = 0x08;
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

  public static void Edit(int deleteCount, bool paste) {
    List<INPUT> inputs = new List<INPUT>();
    for (int index = 0; index < deleteCount; index++) {
      inputs.Add(Key(VK_BACK, false));
      inputs.Add(Key(VK_BACK, true));
    }
    if (paste) {
      inputs.Add(Key(VK_CONTROL, false));
      inputs.Add(Key(VK_V, false));
      inputs.Add(Key(VK_V, true));
      inputs.Add(Key(VK_CONTROL, true));
    }
    if (inputs.Count == 0) return;

    INPUT[] batch = inputs.ToArray();
    uint sent = SendInput((uint)batch.Length, batch, Marshal.SizeOf(typeof(INPUT)));
    if (sent != batch.Length) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    if (paste) {
      // Let the target consume Ctrl+V before Electron restores the complete
      // transcript to the clipboard after this helper exits.
      System.Threading.Thread.Sleep(75);
    }
  }
}
"@

if ($expectedWindow -ne 0 -and [VoicyLiveTextKeyboard]::GetForegroundWindow().ToInt64() -ne $expectedWindow) {
  exit 42
}

[VoicyLiveTextKeyboard]::Edit($deleteCount, $paste)
`;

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
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($null -eq $focused) { [Console]::Out.Write("0"); exit 0 }
$current = $focused.Current
$type = $current.ControlType.ProgrammaticName
$editable = $type -eq "ControlType.Edit" -or $type -eq "ControlType.Document"
$window = [VoicyFocusedWindow]::GetForegroundWindow().ToInt64()
if ($editable -and $current.IsEnabled -and $current.IsKeyboardFocusable) {
  [Console]::Out.Write("1|$window")
} else {
  [Console]::Out.Write("0|$window")
}
`;
