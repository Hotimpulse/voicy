import type {
  AppConfig,
  LmStudioModel,
  RoughCutBiteDecision,
  RoughCutDecision,
  RoughCutScriptItem,
  RoughCutSegment,
} from '../../shared/types';
import { lmStudioFetch } from './lmStudioClient';

const ROUGH_CUT_LM_TIMEOUT_MS = 4 * 60_000;

export class LmStudioSummarizer {
  async generateThumbnailTitles(script: string, config: AppConfig, signal?: AbortSignal): Promise<string[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error('Choose an LM Studio model in Settings before generating thumbnail titles.');
    const response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0.85,
        max_tokens: 260,
        messages: [
          {
            role: 'system',
            content:
              'You write clickable but truthful YouTube thumbnail headlines. Return exactly 10 concise options, one per line. Each option must be 2 to 6 words, all caps, understandable without the video title, and should not use clickbait that the script cannot support. Do not number the lines and do not add commentary.',
          },
          {
            role: 'user',
            content: `Create thumbnail headline options from this script:\n\n${script.slice(0, 24_000)}`,
          },
        ],
      }),
    });
    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(
        `LM Studio thumbnail-title generation failed (${response.status}): ${details || response.statusText}`
      );
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const titles = parseThumbnailTitles(data.choices?.[0]?.message?.content ?? '');
    if (titles.length < 3)
      throw new Error('LM Studio did not return enough usable thumbnail titles. Try again or use the local generator.');
    return titles;
  }

  async listModels(config: AppConfig): Promise<LmStudioModel[]> {
    const response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/models`);
    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`LM Studio model lookup failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { data?: Array<{ id?: string }> };
    return (data.data ?? []).flatMap((model) => (model.id ? [{ id: model.id }] : []));
  }

  async summarize(text: string, config: AppConfig, signal?: AbortSignal): Promise<string> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error('Choose an LM Studio model before generating summaries.');

    const response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'Summarize transcripts clearly and concisely. Preserve decisions, action items, names, and dates when present.',
          },
          {
            role: 'user',
            content: `Summarize this transcript:\n\n${text}`,
          },
        ],
      }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`LM Studio summary failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content?.trim() ?? '';
  }

  async analyzeRoughCutSegments(
    segments: RoughCutSegment[],
    config: AppConfig,
    targetKeepPercent = 22
  ): Promise<RoughCutDecision[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error('Choose an LM Studio model before generating a rough cut.');

    const requestBody = {
      model,
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content:
            'You are an aggressive documentary/script rough-cut editor. Build a tight, coherent story from transcript segments. Remove rambling, silence placeholders, repeated attempts, false starts, searching for words, duplicate ideas, weak phrasing, and setup chatter. Prefer the clearest final take when the same point appears more than once. Keep complete thoughts that can read as a usable script. Return only JSON.',
        },
        {
          role: 'user',
          content:
            'Classify and score each segment. Return JSON exactly like {"decisions":[{"id":1,"keep":true,"score":82,"reason":"essential clear explanation"}]}.\n\n' +
            JSON.stringify({
              goal: `Create a drastic rough cut. Aim to keep about ${Math.round(targetKeepPercent)}% of this batch unless the material truly deserves more.`,
              rules: [
                'keep=true means leave it in the rough cut',
                'keep=false means remove it from the rough cut',
                'score is 0-100 and ranks usefulness for the final story; 100 is essential, 50 is optional, 0 is junk',
                'remove repeated takes and keep only the best/most complete version',
                'remove segments that are mainly hesitation, self-correction, or trying to find wording',
                'keep only complete thoughts that would sound coherent in a script',
                'when unsure between two similar segments, keep the later/cleaner one',
                'do not invent ids',
                'be much stricter than a transcript cleanup pass',
              ],
              segments: segments.map((segment) => ({
                id: segment.id,
                start: formatSeconds(segment.startMs),
                end: formatSeconds(segment.endMs),
                text: segment.text,
              })),
            }),
        },
      ],
    };

    let response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...requestBody,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'rough_cut_decisions',
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['decisions'],
              properties: {
                decisions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['id', 'keep', 'score', 'reason'],
                    properties: {
                      id: { type: 'integer' },
                      keep: { type: 'boolean' },
                      score: { type: 'number', minimum: 0, maximum: 100 },
                      reason: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = data.choices?.[0]?.message?.content?.trim() ?? '';
          return parseRoughCutDecisions(content, segments);
        }
        const fallbackDetails = await response.text().catch(() => '');
        throw new Error(
          `LM Studio rough-cut analysis failed (${response.status}): ${fallbackDetails || response.statusText}`
        );
      }
      throw new Error(`LM Studio rough-cut analysis failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content?.trim() ?? '';
    return parseRoughCutDecisions(content, segments);
  }

  async extractRoughCutBites(
    segments: RoughCutSegment[],
    config: AppConfig,
    targetKeepPercent = 22
  ): Promise<RoughCutBiteDecision[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error('Choose an LM Studio model before generating a rough cut.');
    const candidateKeepPercent = Math.min(65, Math.max(35, Math.round(targetKeepPercent * 1.6)));

    const requestBody = {
      model,
      temperature: 0.05,
      max_tokens: Math.max(768, Math.min(2400, segments.length * 180)),
      messages: [
        {
          role: 'system',
          content:
            "You are a precise editor for personality-driven creator commentary. Preserve the speaker's voice, humor, opinions, rhetorical questions, audience interaction, vivid observations, and intentional running jokes. Remove performance defects such as false starts, failed takes, filler-heavy passages, immediate retries, repeated wording, warm-ups, calibration, out-of-context transitions, vague reaction-only lines, and unfinished wording. A funny line belongs only when it is intelligible as a complete beat in the surrounding topic. Select only exact word ranges; do not invent or rewrite words. Return only JSON.",
        },
        {
          role: 'user',
          content:
            'Select the strongest complete soundbites from these speech runs. Return JSON exactly like {"bites":[{"sourceId":12,"startWord":3,"endWord":18,"score":91,"reason":"clean complete sentence"}]}.\n\n' +
            JSON.stringify({
              goal: `Harvest clean candidate material from this local transcript batch. Aim to preserve up to about ${candidateKeepPercent}% when that material contains distinct, complete spoken thoughts. A later whole-script pass enforces the final ${Math.round(targetKeepPercent)}% maximum, so do not reduce this batch to a summary.`,
              rules: [
                'sourceId must be one of the supplied ids',
                'startWord and endWord are 1-based inclusive word positions inside that source speech run',
                'select only contiguous ranges that can be cut as one watchable soundbite',
                'prefer ranges of 8 or more words; only return a shorter range when it is a complete standalone sentence',
                'prefer one complete comedic, explanatory, or observational beat per bite, usually around 3 to 12 seconds',
                'a speech run may yield multiple separate bites when it contains multiple worthwhile beats',
                'return every distinct clean thought in this batch; do not keep only one representative sentence for the whole batch',
                'do not omit a usable sentence merely because it seems less important than another usable sentence',
                'do not end a range on weak trailing words such as and, but, because, of, to, the, a, or that',
                'prefer final clean takes over earlier repeated attempts',
                'remove filler sounds such as um, uh, erm, hmm, mm, ah, and ooh, plus apologies, resets, wording search, partial starts, and trailing unfinished words',
                "never select microphone/camera warm-ups, counting, greetings before the real topic, or lines such as 'let's get back to what we were talking about'",
                'never select a phrase that repeats a three-or-more-word sequence within itself, even if one copy sounds grammatical',
                'reject vague reaction-only phrases unless they contain the concrete observation that makes the reaction meaningful',
                'keep jokes, playful speculation, personal reactions, rhetorical questions, calls for comments, and funny visual details when they are delivered cleanly',
                'keep recurring motifs such as a checklist or running gag; recurrence is intentional structure, not automatically duplicate content',
                'treat something as a repeated take only when it is an immediate or nearby retry of the same delivery, especially around reset language',
                'do not combine unrelated clauses just because they are near each other',
                'do not make up words or paraphrase; the app will rebuild text from the selected word range',
                'return only bites that should appear in the final script',
              ],
              segments: segments.map((segment) => ({
                id: segment.id,
                start: formatSeconds(segment.startMs),
                end: formatSeconds(segment.endMs),
                words: countWords(segment.text),
                text: segment.text,
              })),
            }),
        },
      ],
    };

    let response = await lmStudioFetch(
      `${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...requestBody,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'rough_cut_bites',
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['bites'],
                properties: {
                  bites: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['sourceId', 'startWord', 'endWord', 'score', 'reason'],
                      properties: {
                        sourceId: { type: 'integer' },
                        startWord: { type: 'integer', minimum: 1 },
                        endWord: { type: 'integer', minimum: 1 },
                        score: { type: 'number', minimum: 0, maximum: 100 },
                        reason: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      },
      ROUGH_CUT_LM_TIMEOUT_MS
    );

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(
          `${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
          },
          ROUGH_CUT_LM_TIMEOUT_MS
        );
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = data.choices?.[0]?.message?.content?.trim() ?? '';
          return parseRoughCutBites(content, segments);
        }
        const fallbackDetails = await response.text().catch(() => '');
        throw new Error(
          `LM Studio script-bite extraction failed (${response.status}): ${fallbackDetails || response.statusText}`
        );
      }
      throw new Error(
        `LM Studio script-bite extraction failed (${response.status}): ${details || response.statusText}`
      );
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content?.trim() ?? '';
    return parseRoughCutBites(content, segments);
  }

  async orderRoughCutScript(items: RoughCutScriptItem[], config: AppConfig, targetKeepPercent = 22): Promise<number[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error('Choose an LM Studio model before generating a rough cut.');
    if (items.length <= 1) return items.map((item) => item.id);

    const requestBody = {
      model,
      temperature: 0,
      max_tokens: Math.max(256, Math.min(1200, items.length * 12)),
      messages: [
        {
          role: 'system',
          content:
            "You are the final continuity editor for personality-driven creator commentary. Select the strongest existing soundbites while preserving chronological source order, the speaker's humor and personality, audience interaction, recurring jokes, and the progression through examples. Remove only genuine retakes, redundant nearby restatements, setup chatter, warm-ups, calibration, out-of-context transitions, vague reaction-only material, filler-heavy material, contradictions caused by failed delivery, and fragments. You may only reference supplied ids and must not invent or rewrite speech. Return only JSON.",
        },
        {
          role: 'user',
          content:
            'Return JSON exactly like {"script":[4,9]}.\n\n' +
            JSON.stringify({
              goal: `Create a clean, watchable first draft from these candidate soundbites. ${Math.round(targetKeepPercent)}% is a maximum duration budget, never a quota. A shorter clean cut is better than padding the script.`,
              rules: [
                'use only supplied ids',
                'return ids in the same chronological order in which they were supplied',
                'keep clean personality beats even when they are humorous, speculative, conversational, or invite audience comments',
                'keep distinct examples of the same theme and preserve recurring checklist items or running jokes',
                'remove repetition only when soundbites are nearby alternate takes or redundant restatements of the same delivery',
                'when nearby takes express the same point, keep the cleanest and most complete take, usually the later take',
                'remove bites containing resets, apologies, wording search, filler, false starts, or unfinished thoughts',
                'make adjacent soundbites read as a connected spoken narrative without invented bridge text',
                'do not invent bridge text',
                'do not keep material merely to reach the percentage budget',
              ],
              bites: items.map((item) => ({
                id: item.id,
                sourceId: item.sourceId,
                start: formatSeconds(item.startMs),
                end: formatSeconds(item.endMs),
                score: item.score,
                text: item.text,
              })),
            }),
        },
      ],
    };

    let response = await lmStudioFetch(
      `${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...requestBody,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'rough_cut_script_order',
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['script'],
                properties: {
                  script: {
                    type: 'array',
                    items: { type: 'integer' },
                  },
                },
              },
            },
          },
        }),
      },
      ROUGH_CUT_LM_TIMEOUT_MS
    );

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(
          `${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
          },
          ROUGH_CUT_LM_TIMEOUT_MS
        );
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          return parseRoughCutScriptOrder(data.choices?.[0]?.message?.content?.trim() ?? '', items);
        }
        const fallbackDetails = await response.text().catch(() => '');
        throw new Error(
          `LM Studio script assembly failed (${response.status}): ${fallbackDetails || response.statusText}`
        );
      }
      throw new Error(`LM Studio script assembly failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return parseRoughCutScriptOrder(data.choices?.[0]?.message?.content?.trim() ?? '', items);
  }
}

function parseThumbnailTitles(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:\d+[.)-]?|[-*])\s*/, '')
        .replace(/^['\"]|['\"]$/g, '')
        .trim()
    )
    .filter((line) => line.length >= 3 && line.length <= 80)
    .filter((line, index, lines) => lines.indexOf(line) === index)
    .slice(0, 10);
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/g, '');
}

function parseRoughCutDecisions(content: string, segments: RoughCutSegment[]): RoughCutDecision[] {
  const json = extractJson(content);
  const parsed = parseDecisionJson(json) ?? { decisions: parseDecisionObjects(json) };
  const validIds = new Set(segments.map((segment) => segment.id));
  const decisions = (parsed.decisions ?? []).flatMap((decision) => {
    const id = Number(decision.id);
    if (!Number.isInteger(id) || !validIds.has(id)) return [];
    return [
      {
        id,
        keep: decision.keep !== false,
        score: clampScore(Number(decision.score), decision.keep !== false ? 50 : 0),
        reason:
          typeof decision.reason === 'string' && decision.reason.trim()
            ? decision.reason.trim().slice(0, 180)
            : 'No reason provided',
      },
    ];
  });

  const seen = new Set(decisions.map((decision) => decision.id));
  for (const segment of segments) {
    if (!seen.has(segment.id)) {
      decisions.push({
        id: segment.id,
        keep: true,
        score: 35,
        reason: 'No AI decision returned; low priority fallback',
      });
    }
  }

  return decisions.sort((a, b) => a.id - b.id);
}

function parseRoughCutBites(content: string, segments: RoughCutSegment[]): RoughCutBiteDecision[] {
  const json = extractJson(content);
  const parsed = parseBiteJson(json);
  const validIds = new Set(segments.map((segment) => segment.id));
  return (parsed.bites ?? [])
    .flatMap((bite) => {
      const sourceId = Number(bite.sourceId);
      if (!Number.isInteger(sourceId) || !validIds.has(sourceId)) return [];
      const source = segments.find((segment) => segment.id === sourceId);
      const wordCount = source ? countWords(source.text) : 0;
      const startWord = clampInteger(Number(bite.startWord), 1, Math.max(1, wordCount));
      const endWord = clampInteger(Number(bite.endWord), startWord, Math.max(startWord, wordCount));
      return [
        {
          sourceId,
          startWord,
          endWord,
          score: clampScore(Number(bite.score), 50),
          reason:
            typeof bite.reason === 'string' && bite.reason.trim()
              ? bite.reason.trim().slice(0, 180)
              : 'Selected script bite',
        },
      ];
    })
    .sort((a, b) => a.sourceId - b.sourceId || a.startWord - b.startWord);
}

function parseBiteJson(content: string): {
  bites?: Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }>;
} {
  for (const candidate of getJsonCandidates(content)) {
    try {
      const parsed = JSON.parse(candidate) as {
        bites?: Array<{
          sourceId?: unknown;
          startWord?: unknown;
          endWord?: unknown;
          score?: unknown;
          reason?: unknown;
        }>;
      };
      if (Array.isArray(parsed.bites)) return parsed;
    } catch {
      // Try the next repair candidate.
    }
  }
  return { bites: parseBiteObjects(content) };
}

function parseBiteObjects(
  content: string
): Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }> {
  const bites: Array<{
    sourceId?: unknown;
    startWord?: unknown;
    endWord?: unknown;
    score?: unknown;
    reason?: unknown;
  }> = [];
  const objectPattern = /\{[^{}]*"sourceId"\s*:\s*\d+[^{}]*\}/g;
  for (const match of content.matchAll(objectPattern)) {
    const objectText = match[0].replace(/,\s*}/g, '}');
    try {
      bites.push(
        JSON.parse(objectText) as {
          sourceId?: unknown;
          startWord?: unknown;
          endWord?: unknown;
          score?: unknown;
          reason?: unknown;
        }
      );
    } catch {
      const sourceId = Number(objectText.match(/"sourceId"\s*:\s*(\d+)/)?.[1]);
      const startWord = Number(objectText.match(/"startWord"\s*:\s*(\d+)/)?.[1]);
      const endWord = Number(objectText.match(/"endWord"\s*:\s*(\d+)/)?.[1]);
      const score = Number(objectText.match(/"score"\s*:\s*(-?\d+(?:\.\d+)?)/)?.[1]);
      const reason = objectText.match(/"reason"\s*:\s*"([^"]*)"/)?.[1];
      if (Number.isInteger(sourceId)) bites.push({ sourceId, startWord, endWord, score, reason });
    }
  }
  return bites;
}

function parseRoughCutScriptOrder(content: string, items: RoughCutScriptItem[]): number[] {
  const validIds = new Set(items.map((item) => item.id));
  for (const candidate of getJsonCandidates(extractJson(content))) {
    try {
      const parsed = JSON.parse(candidate) as { script?: Array<number | { id?: unknown }> };
      const ids = (parsed.script ?? [])
        .map((item) => Number(typeof item === 'number' ? item : item.id))
        .filter((id) => Number.isInteger(id) && validIds.has(id));
      return uniqueIds(ids);
    } catch {
      // Try the next repair candidate.
    }
  }

  const ids = [...content.matchAll(/"id"\s*:\s*(\d+)/g)]
    .map((match) => Number(match[1]))
    .filter((id) => validIds.has(id));
  return uniqueIds(ids);
}

function parseDecisionJson(
  content: string
): { decisions?: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> } | null {
  for (const candidate of getJsonCandidates(content)) {
    try {
      return JSON.parse(candidate) as {
        decisions?: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }>;
      };
    } catch {
      // Try the next repair candidate.
    }
  }
  return null;
}

function getJsonCandidates(content: string): string[] {
  const trimmed = content.trim();
  return [
    trimmed,
    trimmed.replace(/,\s*([}\]])/g, '$1'),
    closeLikelyJson(trimmed),
    closeLikelyJson(trimmed.replace(/,\s*([}\]])/g, '$1')),
  ].filter((candidate, index, candidates) => candidate && candidates.indexOf(candidate) === index);
}

function closeLikelyJson(content: string): string {
  let candidate = content.trim();
  const missingBrackets = countChar(candidate, '[') - countChar(candidate, ']');
  const missingBraces = countChar(candidate, '{') - countChar(candidate, '}');
  if (missingBrackets > 0) candidate = `${candidate}${']'.repeat(missingBrackets)}`;
  if (missingBraces > 0) candidate = `${candidate}${'}'.repeat(missingBraces)}`;
  return candidate;
}

function parseDecisionObjects(
  content: string
): Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> {
  const decisions: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> = [];
  const objectPattern = /\{[^{}]*"id"\s*:\s*\d+[^{}]*\}/g;
  for (const match of content.matchAll(objectPattern)) {
    const objectText = match[0].replace(/,\s*}/g, '}');
    try {
      decisions.push(JSON.parse(objectText) as { id?: unknown; keep?: unknown; score?: unknown; reason?: unknown });
      continue;
    } catch {
      const recovered = recoverDecisionObject(objectText);
      if (recovered) decisions.push(recovered);
    }
  }
  return decisions;
}

function recoverDecisionObject(
  content: string
): { id?: unknown; keep?: unknown; score?: unknown; reason?: unknown } | null {
  const id = Number(content.match(/"id"\s*:\s*(\d+)/)?.[1]);
  if (!Number.isInteger(id)) return null;

  const keepMatch = content.match(/"keep"\s*:\s*(true|false)/i);
  const scoreMatch = content.match(/"score"\s*:\s*(-?\d+(?:\.\d+)?)/);
  const reasonMatch = content.match(/"reason"\s*:\s*"([^"]*)"/);
  return {
    id,
    keep: keepMatch ? keepMatch[1].toLowerCase() === 'true' : true,
    score: scoreMatch ? Number(scoreMatch[1]) : undefined,
    reason: reasonMatch?.[1],
  };
}

function countChar(content: string, char: string): number {
  return [...content].filter((next) => next === char).length;
}

function clampScore(score: number, fallback: number): number {
  if (!Number.isFinite(score)) return fallback;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function uniqueIds(ids: number[]): number[] {
  const seen = new Set<number>();
  return ids.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function extractJson(content: string): string {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start >= 0 && end > start) return content.slice(start, end + 1);
  return content;
}

function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}
