import { describe, expect, it } from 'vitest';
import type { RoughCutOptions, RoughCutScriptItem } from '../../shared/types';
import {
  buildRoughCutFilter,
  buildAudioRoughCutFilter,
  buildVerbatimTranscriptItems,
  buildTranscriptRecoveryItems,
  buildWatchableRenderRanges,
  chunkRoughCutSegments,
  hasSuspiciouslySparseBiteCoverage,
  isSuspiciousAssemblyCollapse,
  getScriptRejectionReason,
  mapOrderedScriptItems,
  normalizeTranscriptWords,
  normalizeRoughCutChunkMinutes,
  offsetTranscriptionChunk,
  suppressDuplicateScriptItems,
} from './videoRoughCutGenerator';

const options: RoughCutOptions = {
  outputDirectory: '',
  chunkMinutes: 5,
  minPauseSeconds: 0.65,
  keepPaddingSeconds: 0.2,
  minClipSeconds: 0.9,
  silenceThresholdDb: -35,
  targetKeepPercent: 22,
};

function scriptItem(id: number, startMs: number, endMs: number): RoughCutScriptItem {
  return {
    id,
    startMs,
    endMs,
    text: `Soundbite ${id} contains a complete spoken thought.`,
    selected: true,
    score: 80,
    reason: 'fixture',
  };
}

describe('rough-cut render preparation', () => {
  it('applies the configured speech handle instead of capping it at 80 ms', () => {
    expect(buildWatchableRenderRanges([scriptItem(1, 1_000, 2_000)], options, 5_000)).toEqual([
      { startMs: 800, endMs: 2_200 },
    ]);
  });

  it('preserves intentional story order and only merges adjacent source ranges', () => {
    const ranges = buildWatchableRenderRanges(
      [scriptItem(1, 4_000, 5_000), scriptItem(2, 1_000, 2_000), scriptItem(3, 2_100, 3_000)],
      { ...options, keepPaddingSeconds: 0 },
      6_000
    );
    expect(ranges).toEqual([
      { startMs: 4_000, endMs: 5_000 },
      { startMs: 1_000, endMs: 3_000 },
    ]);
  });

  it('uses the configured join tolerance when nearby selected words are stitched', () => {
    expect(
      buildWatchableRenderRanges(
        [scriptItem(1, 1_000, 1_500), scriptItem(2, 1_950, 2_400)],
        { ...options, keepPaddingSeconds: 0, minPauseSeconds: 0.5, minClipSeconds: 0 },
        3_000
      )
    ).toEqual([{ startMs: 1_000, endMs: 2_400 }]);
  });

  it('builds a single audio/video concat graph with click-safe audio edges', () => {
    const filter = buildRoughCutFilter(
      [
        { startMs: 500, endMs: 1_500 },
        { startMs: 2_000, endMs: 3_250 },
      ],
      true
    );
    expect(filter).toContain('[0:v:0]trim=start=0.5:end=1.5,setpts=PTS-STARTPTS[v0]');
    expect(filter).toContain('[0:a:0]atrim=start=2:end=3.25');
    expect(filter).toContain('afade=t=out:st=1.242:d=0.008[a1]');
    expect(filter).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vout][aout]');
  });

  it('supports videos without an audio stream', () => {
    expect(buildRoughCutFilter([{ startMs: 0, endMs: 1_000 }], false)).toContain('[v0]concat=n=1:v=1:a=0[vout]');
  });

  it('builds an audio-only concat graph for MP3 and WAV source files', () => {
    const filter = buildAudioRoughCutFilter([{ startMs: 1_000, endMs: 2_000 }]);
    expect(filter).toContain('[0:a:0]atrim=start=1:end=2');
    expect(filter).toContain('concat=n=1:v=0:a=1[aout]');
  });
});

describe('overlapping Whisper chunks', () => {
  it('does not limit rough-cut chunk length to five minutes', () => {
    expect(normalizeRoughCutChunkMinutes(50)).toBe(50);
  });

  it('places each chunk on the source timeline instead of keeping every chunk in the first five minutes', () => {
    const first = offsetTranscriptionChunk(
      {
        cues: [{ startMs: 0, endMs: 500, text: 'first chunk' }],
        words: [{ index: 1, word: 'first', startMs: 0, endMs: 250 }],
      },
      0
    );
    const later = offsetTranscriptionChunk(
      {
        cues: [{ startMs: 0, endMs: 500, text: 'later chunk' }],
        words: [{ index: 1, word: 'later', startMs: 0, endMs: 250 }],
      },
      45 * 60_000
    );

    expect([...first.words, ...later.words].map((word) => word.startMs)).toEqual([0, 2_700_000]);
    expect(later.cues[0]).toMatchObject({ startMs: 2_700_000, endMs: 2_700_500 });
  });

  it('removes only time-overlapping copies of the same word', () => {
    const words = normalizeTranscriptWords(
      [
        { index: 1, word: 'clean', startMs: 1_000, endMs: 1_300 },
        { index: 1, word: 'clean', startMs: 1_010, endMs: 1_310 },
        { index: 2, word: 'clean', startMs: 1_350, endMs: 1_600 },
      ],
      []
    );
    expect(words).toHaveLength(2);
    expect(words.map((word) => [word.index, word.startMs])).toEqual([
      [1, 1_000],
      [2, 1_350],
    ]);
  });

  it('keeps every recognized word unselected for manual, verbatim review', () => {
    const items = buildVerbatimTranscriptItems(
      [
        { index: 1, word: 'um', startMs: 0, endMs: 120 },
        { index: 2, word: 'actually', startMs: 130, endMs: 400 },
      ],
      []
    );
    expect(items.map((item) => [item.text, item.selected])).toEqual([
      ['um', false],
      ['actually', false],
    ]);
  });
});

describe('long-form LM Studio safeguards', () => {
  it('recovers complete timestamped phrases when the AI returns no usable soundbites', () => {
    const recovered = buildTranscriptRecoveryItems([
      {
        id: 1,
        startMs: 1_000,
        endMs: 7_000,
        text: 'This is a complete observation about the painting and it is genuinely interesting. um uh',
        words: [
          'This',
          'is',
          'a',
          'complete',
          'observation',
          'about',
          'the',
          'painting',
          'and',
          'it',
          'is',
          'genuinely',
          'interesting.',
          'um',
          'uh',
        ].map((word, index) => ({ index: index + 1, word, startMs: 1_000 + index * 300, endMs: 1_250 + index * 300 })),
      },
    ]);

    expect(recovered).toHaveLength(1);
    expect(recovered[0].text).toContain('complete observation');
    expect(recovered[0].startWord).toBe(1);
    expect(recovered[0].endWord).toBe(13);
  });

  it('keeps transcript batches below both the item and character budgets', () => {
    const segments = Array.from({ length: 25 }, (_, index) => ({
      id: index + 1,
      startMs: index * 1_000,
      endMs: index * 1_000 + 900,
      text: 'x'.repeat(500),
    }));
    const batches = chunkRoughCutSegments(segments, 12, 2_000);
    expect(batches.length).toBeGreaterThan(3);
    expect(batches.every((batch) => batch.length <= 12)).toBe(true);
    expect(
      batches.every((batch) => batch.reduce((total, segment) => total + segment.text.length + 120, 0) <= 2_000)
    ).toBe(true);
  });

  it('detects a one-sentence response from a long transcript as invalid coverage', () => {
    const segments = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      startMs: index * 10_000,
      endMs: index * 10_000 + 9_000,
      text: Array.from({ length: 60 }, (_, word) => `word${word}`).join(' '),
    }));
    expect(
      hasSuspiciouslySparseBiteCoverage(segments, [
        { sourceId: 1, startWord: 1, endWord: 8, score: 90, reason: 'only returned sentence' },
      ])
    ).toBe(true);
    expect(
      hasSuspiciouslySparseBiteCoverage(segments, [
        { sourceId: 1, startWord: 1, endWord: 40, score: 90, reason: 'credible candidate coverage' },
      ])
    ).toBe(false);
  });

  it('rejects a pathological final assembly collapse across a long timeline', () => {
    const candidates = Array.from({ length: 10 }, (_, index) =>
      scriptItem(index + 1, index * 60_000, index * 60_000 + 10_000)
    );
    expect(isSuspiciousAssemblyCollapse(candidates, [candidates[0]])).toBe(true);
    expect(isSuspiciousAssemblyCollapse(candidates, candidates.slice(0, 3))).toBe(false);
  });
});

describe('creator-commentary editorial behavior', () => {
  it('hard-rejects calibration, reset transitions, and repeated wording before the AI script pass', () => {
    expect(getScriptRejectionReason('shake one two what it do okay cool alrighty')).toBe('audio or camera calibration');
    expect(
      getScriptRejectionReason("okay cool alrighty let's go back to whatever it is that we were talking about")
    ).toBe('resetting back into the topic');
    expect(
      getScriptRejectionReason(
        'this is kind of a mountainous depiction here so this is kind of a mountainous depiction here so beautiful'
      )
    ).toBe('repeated wording inside one soundbite');
  });

  it('removes nearby repeated takes but preserves a recurring motif later in the video', () => {
    const repeatedText = 'Another North Korean flag appears in this painting as part of the running checklist.';
    const nearby = {
      ...scriptItem(2, 45_000, 51_000),
      sourceId: 2,
      text: repeatedText,
      score: 75,
    };
    const cleanerNearby = {
      ...scriptItem(3, 70_000, 76_000),
      sourceId: 3,
      text: repeatedText,
      score: 90,
    };
    const laterCallback = {
      ...scriptItem(4, 600_000, 606_000),
      sourceId: 4,
      text: repeatedText,
      score: 80,
    };

    expect(suppressDuplicateScriptItems([nearby, cleanerNearby, laterCallback]).map((item) => item.sourceId)).toEqual([
      3, 4,
    ]);
  });

  it('uses the LM response as a selection while preserving source chronology', () => {
    const items = [scriptItem(1, 1_000, 4_000), scriptItem(2, 5_000, 8_000), scriptItem(3, 9_000, 12_000)];
    expect(mapOrderedScriptItems(items, [3, 1]).map((item) => item.id)).toEqual([1, 3]);
  });
});
