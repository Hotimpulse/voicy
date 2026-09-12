import { describe, expect, it } from 'vitest';
import { parseAccelerator } from './accelerators';

describe('parseAccelerator', () => {
  const supported = [
    'CommandOrControl+Shift+Space',
    'Ctrl+Alt+Up',
    'Ctrl+Down',
    'Ctrl+Left',
    'Ctrl+Right',
    'Ctrl+Backspace',
    'Ctrl+Delete',
    'Ctrl+Enter',
    'Ctrl+Home',
    'Ctrl+End',
    'Ctrl+PageUp',
    'Ctrl+PageDown',
    'Ctrl+Tab',
    'Ctrl+Insert',
    'Ctrl+A',
    'Ctrl+9',
    'Ctrl+F1',
    'Ctrl+F24',
  ];

  it.each(supported)('accepts UI-supported accelerator %s', (accelerator) => {
    expect(parseAccelerator(accelerator)).toBeDefined();
  });

  it.each(['Ctrl+Hyper+Up', 'Ctrl+', 'Ctrl+F25', 'Ctrl++A', ''])(
    'rejects the entire unsupported accelerator %s',
    (accelerator) => {
      expect(parseAccelerator(accelerator)).toBeUndefined();
    }
  );

  it('deduplicates aliases instead of requiring the same key twice', () => {
    expect(parseAccelerator('Ctrl+Control+A')).toEqual([0x11, 0x41]);
  });
});
