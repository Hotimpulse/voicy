import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../shared/defaultConfig';
import { validateVoiceConfig } from './chatTtsController';

describe('Chat TTS voice validation', () => {
  it('allows Qwen CustomVoice without an uploaded reference', () => {
    expect(
      validateVoiceConfig({
        ...defaultConfig.chatTts,
        engine: 'qwen-custom',
        referenceAudioPath: '',
        referenceText: '',
      })
    ).toBeUndefined();
  });

  it('rejects unavailable Qwen speakers before starting a worker', () => {
    expect(
      validateVoiceConfig({
        ...defaultConfig.chatTts,
        engine: 'qwen-custom',
        qwenSpeaker: 'Unknown',
      })
    ).toBe('Choose a supported Qwen speaker');
  });

  it('keeps reference audio required for F5-TTS', () => {
    expect(validateVoiceConfig(defaultConfig.chatTts)).toBe('Choose an F5-TTS reference audio file');
  });
});
