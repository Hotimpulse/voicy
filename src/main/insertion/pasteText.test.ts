import { describe, expect, it } from 'vitest';
import { calculateFinalTextEdit, calculateLiveTextEdit } from './pasteText';

describe('live text insertion edits', () => {
  it('appends only the new suffix for a growing transcript', () => {
    expect(calculateLiveTextEdit('Hello world', 'Hello world again')).toEqual({
      deleteCount: 0,
      insertText: ' again',
    });
  });

  it('replaces only the revised tail', () => {
    expect(calculateLiveTextEdit('Turn on the light', 'Turn on the lights')).toEqual({
      deleteCount: 0,
      insertText: 's',
    });
    expect(calculateLiveTextEdit('I can sea it', 'I can see it')).toEqual({
      deleteCount: 4,
      insertText: 'e it',
    });
  });

  it('removes the inserted live text when a session is cancelled', () => {
    expect(calculateLiveTextEdit('temporary words', '')).toEqual({
      deleteCount: 15,
      insertText: '',
    });
  });

  it('counts Unicode code points instead of splitting a surrogate pair', () => {
    expect(calculateLiveTextEdit('say 🌍', 'say 🌎')).toEqual({
      deleteCount: 1,
      insertText: '🌎',
    });
  });
});

describe('final text insertion', () => {
  it('replaces the streamed hypothesis with the final transcript', () => {
    expect(calculateFinalTextEdit('Hello world', 'Hello, world.')).toEqual({
      deleteCount: 6,
      insertText: ', world.',
    });
  });

  it('does not edit the target when the final transcript is unchanged', () => {
    expect(calculateFinalTextEdit('Hello world', 'Hello world')).toBeUndefined();
  });

  it('inserts the final text when no live update reached the target', () => {
    expect(calculateFinalTextEdit('', 'Hello world')).toEqual({
      deleteCount: 0,
      insertText: 'Hello world',
    });
  });
});
