import { describe, it, expect, vi } from 'vitest';
import { CharacterRenderProgress, characterSegments } from './characterRenderProgress';

describe('bounded character renders', () => {
  it('bounds a full minute and a short final tail without dropping frames', () => {
    for (const duration of [2.5, 3, 5, 6, 6.5, 12.5, 59, 60]) {
      const clips = characterSegments(duration);
      expect(clips.every((seconds) => seconds >= 2.5 && seconds <= 6)).toBe(true);
      expect(clips.reduce((a, b) => a + b, 0)).toBeCloseTo(duration);
    }
    expect(characterSegments(60)).toHaveLength(10);
  });
  it('uses measured sampler percentages only for the owned prompt and keeps total progress monotonic', () => {
    const report = vi.fn();
    const progress = new CharacterRenderProgress(
      {
        '60': { class_type: 'SamplerCustomAdvanced', inputs: {} },
        '38': { class_type: 'SAM3_VideoTrack', inputs: {} },
      },
      report
    );
    progress.accept({ type: 'progress', data: { prompt_id: 'another', node: '60', value: 3, max: 6 } }, 'owned');
    expect(report).not.toHaveBeenCalled();
    progress.accept(
      {
        type: 'progress_state',
        data: {
          prompt_id: 'owned',
          nodes: {
            expanded: { state: 'running', display_node_id: '60', value: 3, max: 6 },
          },
        },
      },
      'owned'
    );
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ stagePercent: 50, message: 'Sampling video' }));
    const fraction = report.mock.calls.at(-1)![0].fraction;
    progress.accept({ type: 'executing', data: { prompt_id: 'owned', node: '38' } }, 'owned');
    expect(report.mock.calls.at(-1)![0].fraction).toBe(fraction);
  });
});
