const NAMED_KEY_CODES: Readonly<Record<string, number>> = {
  CTRL: 0x11,
  CONTROL: 0x11,
  COMMANDORCONTROL: 0x11,
  ALT: 0x12,
  SHIFT: 0x10,
  SPACE: 0x20,
  ENTER: 0x0d,
  RETURN: 0x0d,
  TAB: 0x09,
  ESC: 0x1b,
  ESCAPE: 0x1b,
  BACKSPACE: 0x08,
  DELETE: 0x2e,
  INSERT: 0x2d,
  HOME: 0x24,
  END: 0x23,
  PAGEUP: 0x21,
  PAGEDOWN: 0x22,
  UP: 0x26,
  DOWN: 0x28,
  LEFT: 0x25,
  RIGHT: 0x27,
};

export function parseAccelerator(accelerator: string): number[] | undefined {
  const parts = accelerator.split('+').map((part) => part.trim().toUpperCase());
  if (!parts.length || parts.some((part) => !part)) return undefined;

  const codes: number[] = [];
  for (const part of parts) {
    const named = NAMED_KEY_CODES[part];
    if (named !== undefined) codes.push(named);
    else if (/^[A-Z0-9]$/.test(part)) codes.push(part.charCodeAt(0));
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(part)) codes.push(0x70 + Number(part.slice(1)) - 1);
    else return undefined;
  }

  return [...new Set(codes)];
}

export function isSupportedAccelerator(accelerator: string): boolean {
  return Boolean(parseAccelerator(accelerator)?.length);
}
