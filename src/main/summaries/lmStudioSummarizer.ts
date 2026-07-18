import type { AppConfig, LmStudioModel, RoughCutBiteDecision, RoughCutDecision, RoughCutScriptItem, RoughCutSegment } from "../../shared/types";
import { lmStudioFetch } from "./lmStudioClient";

export class LmStudioSummarizer {
  async listModels(config: AppConfig): Promise<LmStudioModel[]> {
    const response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/models`);
    if (!response.ok) {
      const details = await response.text().catch(() => "");
      throw new Error(`LM Studio model lookup failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { data?: Array<{ id?: string }> };
    return (data.data ?? []).flatMap((model) => (model.id ? [{ id: model.id }] : []));
  }

  async summarize(text: string, config: AppConfig, signal?: AbortSignal): Promise<string> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error("Choose an LM Studio model before generating summaries.");

    const response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content: "Summarize transcripts clearly and concisely. Preserve decisions, action items, names, and dates when present."
          },
          {
            role: "user",
            content: `Summarize this transcript:\n\n${text}`
          }
        ]
      })
    });

    if (!response.ok) {
      const details = await response.text().catch(() => "");
      throw new Error(`LM Studio summary failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  }

  async analyzeRoughCutSegments(segments: RoughCutSegment[], config: AppConfig, targetKeepPercent = 22): Promise<RoughCutDecision[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error("Choose an LM Studio model before generating a rough cut.");

    const requestBody = {
      model,
      temperature: 0.1,
      messages: [
        {
            role: "system",
            content:
              "You are an aggressive documentary/script rough-cut editor. Build a tight, coherent story from transcript segments. Remove rambling, silence placeholders, repeated attempts, false starts, searching for words, duplicate ideas, weak phrasing, and setup chatter. Prefer the clearest final take when the same point appears more than once. Keep complete thoughts that can read as a usable script. Return only JSON."
          },
          {
            role: "user",
            content:
              "Classify and score each segment. Return JSON exactly like {\"decisions\":[{\"id\":1,\"keep\":true,\"score\":82,\"reason\":\"essential clear explanation\"}]}.\n\n" +
              JSON.stringify({
                goal: `Create a drastic rough cut. Aim to keep about ${Math.round(targetKeepPercent)}% of this batch unless the material truly deserves more.`,
                rules: [
                  "keep=true means leave it in the rough cut",
                  "keep=false means remove it from the rough cut",
                  "score is 0-100 and ranks usefulness for the final story; 100 is essential, 50 is optional, 0 is junk",
                  "remove repeated takes and keep only the best/most complete version",
                  "remove segments that are mainly hesitation, self-correction, or trying to find wording",
                  "keep only complete thoughts that would sound coherent in a script",
                  "when unsure between two similar segments, keep the later/cleaner one",
                  "do not invent ids",
                  "be much stricter than a transcript cleanup pass"
                ],
                segments: segments.map((segment) => ({
                id: segment.id,
                start: formatSeconds(segment.startMs),
                end: formatSeconds(segment.endMs),
                text: segment.text
              }))
            })
        }
      ]
    };

    let response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...requestBody,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "rough_cut_decisions",
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["decisions"],
              properties: {
                decisions: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "keep", "score", "reason"],
                    properties: {
                      id: { type: "integer" },
                      keep: { type: "boolean" },
                      score: { type: "number", minimum: 0, maximum: 100 },
                      reason: { type: "string" }
                    }
                  }
                }
              }
            }
          }
        }
      })
    });

    if (!response.ok) {
      const details = await response.text().catch(() => "");
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody)
        });
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = data.choices?.[0]?.message?.content?.trim() ?? "";
          return parseRoughCutDecisions(content, segments);
        }
        const fallbackDetails = await response.text().catch(() => "");
        throw new Error(`LM Studio rough-cut analysis failed (${response.status}): ${fallbackDetails || response.statusText}`);
      }
      throw new Error(`LM Studio rough-cut analysis failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content?.trim() ?? "";
    return parseRoughCutDecisions(content, segments);
  }

  async extractRoughCutBites(segments: RoughCutSegment[], config: AppConfig, targetKeepPercent = 22): Promise<RoughCutBiteDecision[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error("Choose an LM Studio model before generating a rough cut.");

    const requestBody = {
      model,
      temperature: 0.05,
      messages: [
        {
          role: "system",
          content:
            "You are a precise transcript-to-script editor for talking-head video. Build a coherent script only by selecting exact word ranges from the supplied speech runs. Remove false starts, bad takes, filler, repeated attempts, and unfinished wording. Do not invent or rewrite words. Return only JSON."
        },
        {
          role: "user",
          content:
            "Select the strongest complete soundbites from these speech runs. Return JSON exactly like {\"bites\":[{\"sourceId\":12,\"startWord\":3,\"endWord\":18,\"score\":91,\"reason\":\"clean complete sentence\"}]}.\n\n" +
            JSON.stringify({
              goal: `Create clean script material for a drastic rough cut. Keep about ${Math.round(targetKeepPercent)}% of this batch only when the selected words form coherent spoken sentences or complete spoken thoughts.`,
              rules: [
                "sourceId must be one of the supplied ids",
                "startWord and endWord are 1-based inclusive word positions inside that source speech run",
                "select only contiguous ranges that can be cut as one watchable soundbite",
                "prefer ranges of 8 or more words; only return a shorter range when it is a complete standalone sentence",
                "do not end a range on weak trailing words such as and, but, because, of, to, the, a, or that",
                "prefer final clean takes over earlier repeated attempts",
                "remove filler, apologies, resets, wording search, partial starts, and trailing unfinished words",
                "do not combine unrelated clauses just because they are near each other",
                "do not make up words or paraphrase; the app will rebuild text from the selected word range",
                "return only bites that should appear in the final script"
              ],
              segments: segments.map((segment) => ({
                id: segment.id,
                start: formatSeconds(segment.startMs),
                end: formatSeconds(segment.endMs),
                words: countWords(segment.text),
                text: segment.text
              }))
            })
        }
      ]
    };

    let response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...requestBody,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "rough_cut_bites",
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["bites"],
              properties: {
                bites: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["sourceId", "startWord", "endWord", "score", "reason"],
                    properties: {
                      sourceId: { type: "integer" },
                      startWord: { type: "integer", minimum: 1 },
                      endWord: { type: "integer", minimum: 1 },
                      score: { type: "number", minimum: 0, maximum: 100 },
                      reason: { type: "string" }
                    }
                  }
                }
              }
            }
          }
        }
      })
    });

    if (!response.ok) {
      const details = await response.text().catch(() => "");
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody)
        });
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = data.choices?.[0]?.message?.content?.trim() ?? "";
          return parseRoughCutBites(content, segments);
        }
        const fallbackDetails = await response.text().catch(() => "");
        throw new Error(`LM Studio script-bite extraction failed (${response.status}): ${fallbackDetails || response.statusText}`);
      }
      throw new Error(`LM Studio script-bite extraction failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content?.trim() ?? "";
    return parseRoughCutBites(content, segments);
  }

  async orderRoughCutScript(items: RoughCutScriptItem[], config: AppConfig, targetKeepPercent = 22): Promise<number[]> {
    const model = config.summaries.model.trim();
    if (!model) throw new Error("Choose an LM Studio model before generating a rough cut.");
    if (items.length <= 1) return items.map((item) => item.id);

    const requestBody = {
      model,
      temperature: 0.05,
      messages: [
        {
          role: "system",
          content:
            "You are a script assembly editor. Order existing soundbite ids into the most coherent final script. You may only reference supplied ids. Do not write new script text. Return only JSON."
        },
        {
          role: "user",
          content:
            "Return JSON exactly like {\"script\":[{\"id\":4,\"reason\":\"opens the point\"},{\"id\":9,\"reason\":\"continues it\"}]}.\n\n" +
            JSON.stringify({
              goal: `Create a flowing script from exact soundbites. Keep roughly ${Math.round(targetKeepPercent)}% of the source video, but coherence is more important than filling time.`,
              rules: [
                "use only supplied ids",
                "return all supplied ids unless a soundbite is clearly duplicate or incoherent",
                "prefer chronological order unless a small reorder makes the script clearly more coherent",
                "do not invent bridge text",
                "do not select two bites that say the same thing"
              ],
              bites: items.map((item) => ({
                id: item.id,
                sourceId: item.sourceId,
                start: formatSeconds(item.startMs),
                end: formatSeconds(item.endMs),
                score: item.score,
                text: item.text
              }))
            })
        }
      ]
    };

    let response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...requestBody,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "rough_cut_script_order",
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["script"],
              properties: {
                script: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "reason"],
                    properties: {
                      id: { type: "integer" },
                      reason: { type: "string" }
                    }
                  }
                }
              }
            }
          }
        }
      })
    });

    if (!response.ok) {
      const details = await response.text().catch(() => "");
      if (response.status === 400 && /response_format/i.test(details)) {
        response = await lmStudioFetch(`${trimBaseUrl(config.summaries.lmStudioBaseUrl)}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody)
        });
        if (response.ok) {
          const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
          return parseRoughCutScriptOrder(data.choices?.[0]?.message?.content?.trim() ?? "", items);
        }
        const fallbackDetails = await response.text().catch(() => "");
        throw new Error(`LM Studio script assembly failed (${response.status}): ${fallbackDetails || response.statusText}`);
      }
      throw new Error(`LM Studio script assembly failed (${response.status}): ${details || response.statusText}`);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return parseRoughCutScriptOrder(data.choices?.[0]?.message?.content?.trim() ?? "", items);
  }
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/g, "");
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
        reason: typeof decision.reason === "string" && decision.reason.trim() ? decision.reason.trim().slice(0, 180) : "No reason provided"
      }
    ];
  });

  const seen = new Set(decisions.map((decision) => decision.id));
  for (const segment of segments) {
    if (!seen.has(segment.id)) {
      decisions.push({ id: segment.id, keep: true, score: 35, reason: "No AI decision returned; low priority fallback" });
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
          reason: typeof bite.reason === "string" && bite.reason.trim() ? bite.reason.trim().slice(0, 180) : "Selected script bite"
        }
      ];
    })
    .sort((a, b) => a.sourceId - b.sourceId || a.startWord - b.startWord);
}

function parseBiteJson(content: string): { bites?: Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }> } {
  for (const candidate of getJsonCandidates(content)) {
    try {
      const parsed = JSON.parse(candidate) as { bites?: Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }> };
      if (Array.isArray(parsed.bites)) return parsed;
    } catch {
      // Try the next repair candidate.
    }
  }
  return { bites: parseBiteObjects(content) };
}

function parseBiteObjects(content: string): Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }> {
  const bites: Array<{ sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown }> = [];
  const objectPattern = /\{[^{}]*"sourceId"\s*:\s*\d+[^{}]*\}/g;
  for (const match of content.matchAll(objectPattern)) {
    const objectText = match[0].replace(/,\s*}/g, "}");
    try {
      bites.push(JSON.parse(objectText) as { sourceId?: unknown; startWord?: unknown; endWord?: unknown; score?: unknown; reason?: unknown });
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
      const parsed = JSON.parse(candidate) as { script?: Array<{ id?: unknown }> };
      const ids = (parsed.script ?? [])
        .map((item) => Number(item.id))
        .filter((id) => Number.isInteger(id) && validIds.has(id));
      return uniqueIds(ids);
    } catch {
      // Try the next repair candidate.
    }
  }

  const ids = [...content.matchAll(/"id"\s*:\s*(\d+)/g)].map((match) => Number(match[1])).filter((id) => validIds.has(id));
  return uniqueIds(ids);
}

function parseDecisionJson(content: string): { decisions?: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> } | null {
  for (const candidate of getJsonCandidates(content)) {
    try {
      return JSON.parse(candidate) as { decisions?: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> };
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
    trimmed.replace(/,\s*([}\]])/g, "$1"),
    closeLikelyJson(trimmed),
    closeLikelyJson(trimmed.replace(/,\s*([}\]])/g, "$1"))
  ].filter((candidate, index, candidates) => candidate && candidates.indexOf(candidate) === index);
}

function closeLikelyJson(content: string): string {
  let candidate = content.trim();
  const missingBrackets = countChar(candidate, "[") - countChar(candidate, "]");
  const missingBraces = countChar(candidate, "{") - countChar(candidate, "}");
  if (missingBrackets > 0) candidate = `${candidate}${"]".repeat(missingBrackets)}`;
  if (missingBraces > 0) candidate = `${candidate}${"}".repeat(missingBraces)}`;
  return candidate;
}

function parseDecisionObjects(content: string): Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> {
  const decisions: Array<{ id?: unknown; keep?: unknown; score?: unknown; reason?: unknown }> = [];
  const objectPattern = /\{[^{}]*"id"\s*:\s*\d+[^{}]*\}/g;
  for (const match of content.matchAll(objectPattern)) {
    const objectText = match[0].replace(/,\s*}/g, "}");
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

function recoverDecisionObject(content: string): { id?: unknown; keep?: unknown; score?: unknown; reason?: unknown } | null {
  const id = Number(content.match(/"id"\s*:\s*(\d+)/)?.[1]);
  if (!Number.isInteger(id)) return null;

  const keepMatch = content.match(/"keep"\s*:\s*(true|false)/i);
  const scoreMatch = content.match(/"score"\s*:\s*(-?\d+(?:\.\d+)?)/);
  const reasonMatch = content.match(/"reason"\s*:\s*"([^"]*)"/);
  return {
    id,
    keep: keepMatch ? keepMatch[1].toLowerCase() === "true" : true,
    score: scoreMatch ? Number(scoreMatch[1]) : undefined,
    reason: reasonMatch?.[1]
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
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start >= 0 && end > start) return content.slice(start, end + 1);
  return content;
}

function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}
