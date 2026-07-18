import { clipboard } from "electron";
import { ProcessRunner } from "../jobs/processRunner";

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

[VoicyKeyboard]::Paste()
`;

export async function pasteTextIntoActiveWindow(text: string): Promise<void> {
  clipboard.writeText(text);
  await sendPaste();
}

function sendPaste(): Promise<void> {
  return processes.run({
    command: "powershell.exe",
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", PASTE_SCRIPT],
    category: "text insertion",
    timeoutMs: 15_000
  }).then(() => undefined);
}
