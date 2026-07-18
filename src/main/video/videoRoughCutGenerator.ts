import { app } from "electron";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, parse } from "node:path";
import type {
  AppConfig,
  RoughCutBiteDecision,
  RoughCutDecision,
  RoughCutOptions,
  RoughCutPlan,
  RoughCutProgress,
  RoughCutRange,
  RoughCutResult,
  RoughCutScriptItem,
  RoughCutSegment
} from "../../shared/types";
import type { ModelManager } from "../models/modelManager";
import type { WhisperRuntimeManager } from "../runtime/whisperRuntimeManager";
import type { LmStudioSummarizer } from "../summaries/lmStudioSummarizer";
import { captureMediaProcess, runMediaProcess } from "./mediaProcess";

interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

interface TranscriptWord {
  index: number;
  word: string;
  startMs: number;
  endMs: number;
}

interface TranscriptionChunk {
  cues: SubtitleCue[];
  words: TranscriptWord[];
}

interface SpeechDetectionResult {
  durationMs: number;
  ranges: RoughCutRange[];
}

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv"]);
const MAX_ROUGH_CUT_CHUNK_MINUTES = 5;

export class VideoRoughCutGenerator {
  private readonly jobsDir = join(app.getPath("userData"), "video-rough-cut-jobs");

  constructor(
    private readonly models: ModelManager,
    private readonly runtime: WhisperRuntimeManager,
    private readonly summarizer: LmStudioSummarizer
  ) {}

  async generate(
    videoPath: string,
    options: RoughCutOptions,
    config: AppConfig,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutResult> {
    const plan = await this.analyze(videoPath, options, config, onProgress);
    return this.renderApproved(videoPath, options, plan.items, config, onProgress);
  }

  async analyze(
    videoPath: string,
    options: RoughCutOptions,
    config: AppConfig,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutPlan> {
    const extension = extname(videoPath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(extension)) {
      throw new Error("Choose an .mp4, .mov, or .mkv video file.");
    }

    await stat(videoPath);
    const executable = cleanExecutablePath(config.local.whisperExecutablePath) || this.runtime.getExecutablePath();
    const runtimeStatus = await this.runtime.getStatus();
    if (!cleanExecutablePath(config.local.whisperExecutablePath) && !runtimeStatus.downloaded) {
      throw new Error("Local Whisper needs whisper-cli.exe. Download the whisper.cpp runtime in Settings, or choose an existing whisper-cli.exe path.");
    }

    const model = await this.models.getStatus(config.local.modelId);
    if (!model.downloaded) {
      throw new Error(`Download the ${config.local.modelId} local model before generating a rough cut.`);
    }

    const outputDirectory = options.outputDirectory.trim() || join(dirname(videoPath), "rough-cuts");
    await mkdir(outputDirectory, { recursive: true });

    const chunkMinutes = clampNumber(options.chunkMinutes, 1, MAX_ROUGH_CUT_CHUNK_MINUTES);
    const chunkMs = chunkMinutes * 60_000;
    const workDir = join(this.jobsDir, `${Date.now()}-${safeBaseName(videoPath)}`);

    try {
      await mkdir(workDir, { recursive: true });
      onProgress({ stage: "analyzing", percent: 3, message: "Finding silent spaces first" });
      const speech = await this.detectSpeechRanges(videoPath, config, options);
      onProgress({ stage: "extracting", percent: 7, message: "Extracting audio chunks with ffmpeg" });
      await this.extractAudioChunks(videoPath, workDir, chunkMinutes, config);

      const chunks = (await readdir(workDir))
        .filter((name) => /^chunk-\d+\.wav$/i.test(name))
        .sort()
        .map((name) => join(workDir, name));

      if (!chunks.length) {
        throw new Error("ffmpeg did not produce any audio chunks. Check that the video has an audio track.");
      }

      const cues: SubtitleCue[] = [];
      const transcriptWords: TranscriptWord[] = [];
      for (const [index, chunkPath] of chunks.entries()) {
        const chunkNumber = index + 1;
        onProgress({
          stage: "transcribing",
          currentChunk: chunkNumber,
          totalChunks: chunks.length,
          percent: Math.round(10 + (index / chunks.length) * 50),
          message: `Transcribing chunk ${chunkNumber} of ${chunks.length}`
        });

        const outputBase = chunkPath.replace(/\.wav$/i, "");
        const transcript = await this.transcribeChunk(chunkPath, outputBase, index * chunkMs, executable, model.path, config);
        cues.push(...transcript.cues);
        transcriptWords.push(...transcript.words);
      }

      onProgress({ stage: "analyzing", percent: 60, message: "Building indexed word map" });
      const normalizedCues = normalizeCues(cues);
      const wordMap = normalizeTranscriptWords(transcriptWords, normalizedCues);
      const scriptSources = buildScriptSourceSegments(wordMap, normalizedCues, speech.ranges);
      if (!scriptSources.length) {
        throw new Error("Whisper completed, but no timestamped speech runs were produced.");
      }

      const biteDecisions = await this.extractScriptBites(scriptSources, config, options, onProgress);
      onProgress({ stage: "analyzing", percent: 80, message: "Building exact-word script" });
      const extractedItems = buildScriptItemsFromBites(scriptSources, biteDecisions);
      const candidateItems = suppressDuplicateScriptItems(promoteShortScriptItemsToSourceRuns(extractedItems, scriptSources));
      const filledItems = fillScriptToMinimumDuration(candidateItems, scriptSources, options, speech.durationMs);
      const budgetedItems = enforceScriptItemBudget(filledItems, options, speech.durationMs);
      const items = await this.orderScriptItems(budgetedItems, config, options, onProgress);
      const selectedCount = items.filter((item) => item.selected).length;
      if (!selectedCount) {
        throw new Error("The AI script pass removed every soundbite. Try a higher target keep percentage or a stronger LM Studio model.");
      }

      onProgress({ stage: "complete", percent: 100, message: `Script plan ready: ${selectedCount} exact soundbites` });
      return {
        videoPath,
        chunks: chunks.length,
        durationMs: speech.durationMs,
        targetDurationMs: speech.durationMs * (clampNumber(options.targetKeepPercent, 1, 100) / 100),
        items
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async renderApproved(
    videoPath: string,
    options: RoughCutOptions,
    items: RoughCutScriptItem[],
    config: AppConfig,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutResult> {
    const extension = extname(videoPath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(extension)) {
      throw new Error("Choose an .mp4, .mov, or .mkv video file.");
    }
    await stat(videoPath);

    const selectedItems = items.filter((item) => item.selected);
    if (!selectedItems.length) {
      throw new Error("Select at least one phrase before creating the cut.");
    }

    const outputDirectory = options.outputDirectory.trim() || join(dirname(videoPath), "rough-cuts");
    await mkdir(outputDirectory, { recursive: true });
    const workDir = join(this.jobsDir, `${Date.now()}-${safeBaseName(videoPath)}-render`);

    try {
      await mkdir(workDir, { recursive: true });
      onProgress({ stage: "analyzing", percent: 6, message: "Finding silent spaces for approved cut" });
      const speech = await this.detectSpeechRanges(videoPath, config, options);
      const scriptHandleMs = Math.min(clampNumber(options.keepPaddingSeconds, 0, 5) * 1000, 80);
      const ranges = trimRangesToSpeechEdges(
        selectedItems.map((item) => ({
          startMs: Math.max(0, Math.round(item.startMs - scriptHandleMs)),
          endMs: Math.max(item.startMs + 1, Math.round(item.endMs + scriptHandleMs))
        })),
        speech.ranges,
        options
      );
      if (!ranges.length) {
        throw new Error("The approved phrases do not contain any detected speech ranges.");
      }

      onProgress({ stage: "cutting", percent: 18, message: "Cutting approved phrases with ffmpeg" });
      const outputBase = await nextAvailableOutputBase(outputDirectory, parse(videoPath).name);
      const outputPath = `${outputBase}.mp4`;
      await this.writeRoughCut(videoPath, outputPath, ranges, workDir, config, onProgress);

      onProgress({ stage: "writing", percent: 97, message: "Writing approved rough-cut files" });
      const edlPath = `${outputBase}.json`;
      const transcriptPath = `${outputBase}.txt`;
      await writeFile(edlPath, formatApprovedEdl(videoPath, outputPath, options, items, ranges), "utf-8");
      await writeFile(transcriptPath, formatApprovedTranscript(items), "utf-8");

      onProgress({ stage: "complete", percent: 100, message: `Created ${basename(outputPath)}` });
      return {
        videoPath,
        outputPath,
        edlPath,
        transcriptPath,
        chunks: 0,
        keptSegments: selectedItems.length,
        removedSegments: items.length - selectedItems.length,
        ranges
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async extractAudioChunks(videoPath: string, workDir: string, chunkMinutes: number, config: AppConfig): Promise<void> {
    const ffmpeg = cleanExecutablePath(config.videoSubtitles.ffmpegPath) || "ffmpeg";
    const ffprobe = resolveFfprobePath(ffmpeg);
    const durationSeconds = await probeDuration(ffprobe, videoPath);
    const chunkSeconds = chunkMinutes * 60;
    const totalChunks = Math.max(1, Math.ceil(durationSeconds / chunkSeconds));

    for (let index = 0; index < totalChunks; index += 1) {
      const startSeconds = index * chunkSeconds;
      const remainingSeconds = durationSeconds - startSeconds;
      if (remainingSeconds <= 0) break;
      await runProcess(ffmpeg, [
        "-y",
        "-ss",
        formatSecondsFromSeconds(startSeconds),
        "-i",
        videoPath,
        "-t",
        formatSecondsFromSeconds(Math.min(chunkSeconds, remainingSeconds)),
        "-vn",
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        join(workDir, `chunk-${String(index).padStart(5, "0")}.wav`)
      ]);
    }
  }

  private async transcribeChunk(
    chunkPath: string,
    outputBase: string,
    offsetMs: number,
    executable: string,
    modelPath: string,
    config: AppConfig
  ): Promise<TranscriptionChunk> {
    const args = ["-m", modelPath, "-f", chunkPath, "-osrt", "-oj", "-ojf", "-of", outputBase, "-ot", String(offsetMs), "-t", String(config.local.threads || 4)];

    if (!config.local.useGpu) args.push("-ng");
    if (config.local.flashAttention) args.push("-fa");

    const language = config.local.language.trim();
    if (language && language !== "auto") args.push("-l", language);

    await runProcess(executable, args);
    const srt = await readFile(`${outputBase}.srt`, "utf-8");
    const cues = parseSrt(srt);
    const json = await readFile(`${outputBase}.json`, "utf-8").catch(() => "");
    return {
      cues,
      words: parseWhisperJsonWords(json)
    };
  }

  private async detectSpeechRanges(videoPath: string, config: AppConfig, options: RoughCutOptions): Promise<SpeechDetectionResult> {
    const ffmpeg = cleanExecutablePath(config.videoSubtitles.ffmpegPath) || "ffmpeg";
    const ffprobe = resolveFfprobePath(ffmpeg);
    const durationSeconds = await probeDuration(ffprobe, videoPath);
    const minPauseSeconds = clampNumber(options.minPauseSeconds, 0.1, 20);
    const silenceThresholdDb = clampNumber(options.silenceThresholdDb, -80, -10);
    const output = await runCapture(ffmpeg, [
      "-hide_banner",
      "-i",
      videoPath,
      "-af",
      `silencedetect=noise=${silenceThresholdDb}dB:d=${formatSecondsFromSeconds(minPauseSeconds)}`,
      "-f",
      "null",
      "-"
    ]);
    const silenceRanges = parseSilenceRanges(output, durationSeconds * 1000);
    const durationMs = durationSeconds * 1000;
    return {
      durationMs,
      ranges: buildSpeechRanges(silenceRanges, durationMs)
    };
  }

  private async analyzeSegments(
    segments: RoughCutSegment[],
    config: AppConfig,
    options: RoughCutOptions,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutDecision[]> {
    const batchSize = 45;
    const decisions: RoughCutDecision[] = [];
    const batches = chunkArray(segments, batchSize);

    for (const [index, batch] of batches.entries()) {
      onProgress({
        stage: "analyzing",
        currentChunk: index + 1,
        totalChunks: batches.length,
        percent: Math.round(62 + (index / batches.length) * 16),
        message: `Analyzing transcript batch ${index + 1} of ${batches.length}`
      });
      decisions.push(...(await this.summarizer.analyzeRoughCutSegments(batch, config, options.targetKeepPercent)));
    }

    return decisions.sort((a, b) => a.id - b.id);
  }

  private async refineKeptSegments(
    segments: RoughCutSegment[],
    decisions: RoughCutDecision[],
    config: AppConfig,
    options: RoughCutOptions,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutDecision[]> {
    const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
    const keptSegments = segments.filter((segment) => decisionById.get(segment.id)?.keep !== false);
    if (keptSegments.length < 8) return decisions;

    const batches = chunkArray(keptSegments, 55);
    const refined = new Map<number, RoughCutDecision>();
    const secondPassTarget = options.targetKeepPercent <= 25 ? 70 : 82;

    for (const [index, batch] of batches.entries()) {
      onProgress({
        stage: "analyzing",
        currentChunk: index + 1,
        totalChunks: batches.length,
        percent: Math.round(78 + (index / batches.length) * 4),
        message: `Refining kept story ${index + 1} of ${batches.length}`
      });
      for (const decision of await this.summarizer.analyzeRoughCutSegments(batch, config, secondPassTarget)) {
        refined.set(decision.id, decision);
      }
    }

    return decisions
      .map((decision) => {
        if (!decision.keep) return decision;
        const next = refined.get(decision.id);
        if (!next) return decision;
        return next.keep ? { ...decision, score: next.score, reason: `Second pass kept: ${next.reason}` } : { ...next, reason: `Second pass: ${next.reason}` };
      })
      .sort((a, b) => a.id - b.id);
  }

  private async extractScriptBites(
    segments: RoughCutSegment[],
    config: AppConfig,
    options: RoughCutOptions,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutBiteDecision[]> {
    const batchSize = 30;
    const decisions: RoughCutBiteDecision[] = [];
    const batches = chunkArray(segments, batchSize);

    for (const [index, batch] of batches.entries()) {
      onProgress({
        stage: "analyzing",
        currentChunk: index + 1,
        totalChunks: batches.length,
        percent: Math.round(62 + (index / batches.length) * 16),
        message: `Extracting exact soundbites ${index + 1} of ${batches.length}`
      });
      decisions.push(...(await this.summarizer.extractRoughCutBites(batch, config, options.targetKeepPercent)));
    }

    return decisions.sort((a, b) => a.sourceId - b.sourceId || a.startWord - b.startWord);
  }

  private async orderScriptItems(
    items: RoughCutScriptItem[],
    config: AppConfig,
    options: RoughCutOptions,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<RoughCutScriptItem[]> {
    if (items.length <= 1) return items;
    void config;
    void options;
    onProgress({ stage: "analyzing", percent: 88, message: "Finalizing chronological script from exact soundbites" });
    return items.map((item, index) => ({ ...item, id: index + 1 }));
  }

  private async writeRoughCut(
    videoPath: string,
    outputPath: string,
    ranges: RoughCutRange[],
    workDir: string,
    config: AppConfig,
    onProgress: (progress: RoughCutProgress) => void
  ): Promise<void> {
    const ffmpeg = cleanExecutablePath(config.videoSubtitles.ffmpegPath) || "ffmpeg";
    const segmentPaths: string[] = [];

    for (const [index, range] of ranges.entries()) {
      const segmentPath = join(workDir, `rough-segment-${String(index).padStart(4, "0")}.mp4`);
      segmentPaths.push(segmentPath);
      onProgress({
        stage: "cutting",
        currentChunk: index + 1,
        totalChunks: ranges.length,
        percent: Math.round(82 + (index / ranges.length) * 13),
        message: `Rendering rough-cut segment ${index + 1} of ${ranges.length}`
      });
      await runProcess(ffmpeg, [
        "-y",
        "-ss",
        formatSeconds(range.startMs),
        "-i",
        videoPath,
        "-t",
        formatSeconds(range.endMs - range.startMs),
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        segmentPath
      ]);
    }

    const concatListPath = join(workDir, "rough-cut-list.txt");
    await writeFile(concatListPath, segmentPaths.map((path) => `file '${path.replace(/'/g, "'\\''")}'`).join("\n"), "utf-8");
    await runProcess(ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", "-movflags", "+faststart", outputPath]);
  }
}

function buildKeepRanges(segments: RoughCutSegment[], decisions: RoughCutDecision[], options: RoughCutOptions): RoughCutRange[] {
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  const paddingMs = clampNumber(options.keepPaddingSeconds, 0, 5) * 1000;
  const minPauseMs = clampNumber(options.minPauseSeconds, 0, 20) * 1000;
  const minClipMs = clampNumber(options.minClipSeconds, 0, 60) * 1000;
  const ranges: RoughCutRange[] = [];

  for (const segment of segments) {
    if (decisionById.get(segment.id)?.keep === false) continue;
    const startMs = Math.max(0, Math.round(segment.startMs - paddingMs));
    const endMs = Math.max(startMs + 1, Math.round(segment.endMs + paddingMs));
    const previous = ranges[ranges.length - 1];
    if (previous && startMs <= previous.endMs + minPauseMs) {
      previous.endMs = Math.max(previous.endMs, endMs);
    } else {
      ranges.push({ startMs, endMs });
    }
  }

  return ranges.filter((range) => range.endMs - range.startMs >= minClipMs);
}

function buildScriptItems(segments: RoughCutSegment[], decisions: RoughCutDecision[]): RoughCutScriptItem[] {
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  return segments.map((segment) => {
    const decision = decisionById.get(segment.id);
    const cleaned = cleanPhraseBoundary(segment);
    const cleanupReason = cleaned.reason ? ` Boundary cleanup: ${cleaned.reason}.` : "";
    return {
      id: segment.id,
      startMs: cleaned.startMs,
      endMs: cleaned.endMs,
      text: cleaned.text,
      selected: decision?.keep ?? true,
      score: decision?.score ?? 35,
      reason: `${decision?.reason ?? "No AI decision returned; low priority fallback"}${cleanupReason}`
    };
  });
}

function buildScriptItemsFromBites(segments: RoughCutSegment[], decisions: RoughCutBiteDecision[]): RoughCutScriptItem[] {
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const items: RoughCutScriptItem[] = [];
  const usedRanges = new Set<string>();

  for (const decision of decisions) {
    const source = segmentById.get(decision.sourceId);
    if (!source) continue;
    const words = splitWords(source.text);
    const timedWords = getSegmentTimedWords(source);
    if (!words.length) continue;

    const startIndex = clampNumber(decision.startWord - 1, 0, timedWords.length - 1);
    const endExclusive = clampNumber(decision.endWord, startIndex + 1, timedWords.length);
    const selectedWords = timedWords.slice(startIndex, endExclusive);
    const text = polishTranscriptText(joinTranscriptWords(selectedWords.map((word) => word.word)));
    const wordCount = splitWords(text).length;
    const sourceWordCount = timedWords.length;
    if (wordCount < 7 && sourceWordCount > 7) continue;
    if (isLikelyDanglingText(text)) continue;

    const rangeKey = `${source.id}:${startIndex}:${endExclusive}`;
    if (usedRanges.has(rangeKey)) continue;
    usedRanges.add(rangeKey);

    const startMs = selectedWords[0].startMs;
    const endMs = selectedWords[selectedWords.length - 1].endMs;
    const qualityRank = rankScriptItem(text, decision.score, endMs - startMs);
    if (qualityRank < 34) continue;

    items.push({
      id: items.length + 1,
      sourceId: source.id,
      startWord: startIndex + 1,
      endWord: endExclusive,
      sourceText: source.text,
      wordMap: buildWordTimingMap(source, startIndex, endExclusive),
      startMs,
      endMs: Math.max(startMs + 120, endMs),
      text,
      selected: true,
      score: decision.score,
      reason: `Script bite: ${decision.reason}`
    });
  }

  return items.sort((a, b) => a.startMs - b.startMs);
}

function buildWordTimingMap(source: RoughCutSegment, startIndex: number, endExclusive: number): Record<string, { index: number; word: string; startMs: number; endMs: number }> {
  const words = getSegmentTimedWords(source);
  const selected: Record<string, { index: number; word: string; startMs: number; endMs: number }> = {};
  for (let index = startIndex; index < endExclusive && index < words.length; index += 1) {
    selected[String(index + 1)] = {
      index: index + 1,
      word: words[index].word,
      startMs: words[index].startMs,
      endMs: Math.max(words[index].startMs + 1, words[index].endMs)
    };
  }
  return selected;
}

function getSegmentTimedWords(source: RoughCutSegment): TranscriptWord[] {
  if (source.words?.length) {
    return source.words.map((word, index) => ({
      index: index + 1,
      word: word.word,
      startMs: word.startMs,
      endMs: word.endMs
    }));
  }
  return distributeWordsAcrossRange(splitWords(source.text), source.startMs, source.endMs);
}

function promoteShortScriptItemsToSourceRuns(items: RoughCutScriptItem[], sources: RoughCutSegment[]): RoughCutScriptItem[] {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  return items.map((item) => {
    const source = item.sourceId ? sourceById.get(item.sourceId) : undefined;
    if (!source) return item;
    const sourceWords = getSegmentTimedWords(source);
    const itemWords = splitWords(item.text).length;
    const itemDurationMs = item.endMs - item.startMs;
    const sourceDurationMs = source.endMs - source.startMs;
    if (sourceWords.length < 7 || sourceDurationMs < 900) return item;

    const tooShortForSource = itemWords / Math.max(1, sourceWords.length) < 0.55 && sourceWords.length <= 70;
    const tooShortToWatch = itemWords < 14 || itemDurationMs < 3200;
    if (!tooShortForSource && !tooShortToWatch && !isLikelyDanglingText(item.text)) return item;

    return createScriptItemFromSource(
      source,
      item.id,
      Math.max(item.score, estimateFallbackScore(source.text, sourceDurationMs)),
      `${item.reason} Promoted from a broken fragment to its complete speech run.`
    );
  });
}

function createScriptItemFromSource(source: RoughCutSegment, id: number, score: number, reason: string): RoughCutScriptItem {
  const words = getSegmentTimedWords(source);
  const startMs = words[0]?.startMs ?? source.startMs;
  const endMs = words[words.length - 1]?.endMs ?? source.endMs;
  return {
    id,
    sourceId: source.id,
    startWord: 1,
    endWord: words.length,
    sourceText: source.text,
    wordMap: buildWordTimingMap(source, 0, words.length),
    startMs,
    endMs,
    text: polishTranscriptText(joinTranscriptWords(words.map((word) => word.word)) || source.text),
    selected: true,
    score,
    reason
  };
}

function enforceScriptItemBudget(items: RoughCutScriptItem[], options: RoughCutOptions, sourceDurationMs: number): RoughCutScriptItem[] {
  const targetMs = sourceDurationMs * (clampNumber(options.targetKeepPercent, 1, 100) / 100);
  const totalMs = items.reduce((sum, item) => sum + Math.max(1, item.endMs - item.startMs), 0);
  if (totalMs <= targetMs * 1.12 || items.length <= 1) return items;

  const selectedIds = new Set<number>();
  let selectedMs = 0;
  for (const item of [...items].sort((a, b) => rankScriptItem(b.text, b.score, b.endMs - b.startMs) - rankScriptItem(a.text, a.score, a.endMs - a.startMs))) {
    if (selectedMs >= targetMs && selectedIds.size > 0) break;
    selectedIds.add(item.id);
    selectedMs += Math.max(1, item.endMs - item.startMs);
  }

  return items
    .filter((item) => selectedIds.has(item.id))
    .map((item, index) => ({
      ...item,
      id: index + 1,
      reason: `${item.reason} Budget pass kept this exact bite.`
    }));
}

function fillScriptToMinimumDuration(
  selectedItems: RoughCutScriptItem[],
  scriptSources: RoughCutSegment[],
  options: RoughCutOptions,
  sourceDurationMs: number
): RoughCutScriptItem[] {
  const targetMs = sourceDurationMs * (clampNumber(options.targetKeepPercent, 1, 100) / 100);
  const minimumMs = targetMs * 0.92;
  const currentMs = sumScriptDuration(selectedItems);
  if (currentMs >= minimumMs) return selectedItems;

  const usedRanges = selectedItems.map((item) => ({ startMs: item.startMs, endMs: item.endMs }));
  const additions = scriptSources
    .flatMap((source) => {
      const text = polishTranscriptText(source.text);
      const durationMs = Math.max(1, source.endMs - source.startMs);
      const score = estimateFallbackScore(text, durationMs);
      if (!isUsableScriptSource(source)) return [];
      const overlappingDurationMs = usedRanges.reduce((total, range) => total + getOverlapDurationMs(range, source), 0);
      if (overlappingDurationMs / durationMs >= 0.55) return [];
      if (
        selectedItems.some(
          (item) => tokenSimilarity(contentTokens(item.text), contentTokens(text)) >= 0.66 && getOverlapDurationMs(item, source) / durationMs >= 0.55
        )
      ) {
        return [];
      }
      return [createScriptItemFromSource(source, 0, score, "Transcript backfill: complete speech run kept to reach the requested script length")];
    })
    .sort((a, b) => b.score - a.score || a.startMs - b.startMs);

  const result = [...selectedItems];
  let durationMs = currentMs;
  for (const item of additions) {
    if (durationMs >= minimumMs) break;
    if (
      result.some(
        (existing) => tokenSimilarity(contentTokens(existing.text), contentTokens(item.text)) >= 0.66 && existing.endMs - existing.startMs >= (item.endMs - item.startMs) * 0.55
      )
    ) {
      continue;
    }
    result.push(item);
    durationMs += Math.max(1, item.endMs - item.startMs);
  }

  return removeSubsumedScriptItems(result)
    .sort((a, b) => a.startMs - b.startMs)
    .map((item, index) => ({
      ...item,
      id: index + 1
    }));
}

function removeSubsumedScriptItems(items: RoughCutScriptItem[]): RoughCutScriptItem[] {
  return items.filter((item) => {
    const durationMs = item.endMs - item.startMs;
    return !items.some((other) => {
      if (other === item) return false;
      if (item.sourceId && other.sourceId && item.sourceId !== other.sourceId) return false;
      const otherDurationMs = other.endMs - other.startMs;
      return otherDurationMs > durationMs * 1.8 && getOverlapDurationMs(item, other) / Math.max(1, durationMs) >= 0.82;
    });
  });
}

function suppressDuplicateScriptItems(items: RoughCutScriptItem[]): RoughCutScriptItem[] {
  const winners: RoughCutScriptItem[] = [];
  for (const item of [...items].sort((a, b) => b.score - a.score || b.startMs - a.startMs)) {
    const duplicate = winners.some((winner) => tokenSimilarity(contentTokens(item.text), contentTokens(winner.text)) >= 0.62);
    if (!duplicate) winners.push(item);
  }

  return winners
    .sort((a, b) => a.startMs - b.startMs)
    .map((item, index) => ({
      ...item,
      id: index + 1
    }));
}

function rankScriptItem(text: string, score: number, durationMs: number): number {
  const words = splitWords(text).length;
  const durationSeconds = Math.max(0.2, durationMs / 1000);
  const wordsPerSecond = words / durationSeconds;
  let rank = score;

  if (words >= 7) rank += 8;
  if (/[.!?]["')\]]?$/.test(text.trim())) rank += 8;
  if (wordsPerSecond >= 1.4 && wordsPerSecond <= 4.8) rank += 6;
  if (getBadTakeReason(text)) rank -= 32;
  if (words < 5) rank -= 14;

  return rank;
}

function isLikelyDanglingText(text: string): boolean {
  const words = splitWords(text).map(normalizeWord).filter(Boolean);
  if (!words.length) return true;
  const first = words[0];
  const last = words[words.length - 1];
  const weakStart = new Set(["and", "but", "or", "because", "then", "with", "to", "of", "that", "which"]);
  const weakEnd = new Set(["and", "but", "or", "because", "then", "with", "to", "of", "the", "a", "an", "that", "which", "for", "in"]);
  return weakStart.has(first) || weakEnd.has(last);
}

function estimateFallbackScore(text: string, durationMs: number): number {
  const words = splitWords(text).length;
  const durationSeconds = Math.max(0.2, durationMs / 1000);
  const wordsPerSecond = words / durationSeconds;
  let score = 58;

  if (words >= 8 && words <= 75) score += 14;
  if (words >= 12 && words <= 55) score += 5;
  if (/[.!?]["')\]]?$/.test(text.trim())) score += 8;
  if (wordsPerSecond >= 1.4 && wordsPerSecond <= 4.8) score += 8;
  if (isLikelyDanglingText(text)) score -= 30;
  if (getBadTakeReason(text)) score -= 42;
  if (/\b(um|uh|erm|hmm|you know|kind of|sort of)\b/i.test(text)) score -= 12;
  if (words < 7) score -= 35;

  return Math.max(0, Math.min(100, score));
}

function sumScriptDuration(items: RoughCutScriptItem[]): number {
  return items.reduce((total, item) => total + Math.max(1, item.endMs - item.startMs), 0);
}

function rangesOverlap(left: RoughCutRange, right: RoughCutRange): boolean {
  return left.startMs < right.endMs && right.startMs < left.endMs;
}

function getOverlapDurationMs(left: RoughCutRange, right: RoughCutRange): number {
  return Math.max(0, Math.min(left.endMs, right.endMs) - Math.max(left.startMs, right.startMs));
}

function isUsableScriptSource(source: RoughCutSegment): boolean {
  const text = polishTranscriptText(source.text);
  const words = splitWords(text).length;
  if (words < 7) return false;
  if (source.endMs - source.startMs < 900) return false;
  if (isLikelyDanglingText(text)) return false;
  if (/\b(cut that|scratch that|delete that|ignore that)\b/i.test(text)) return false;
  return true;
}

function cleanPhraseBoundary(segment: RoughCutSegment): { startMs: number; endMs: number; text: string; reason?: string } {
  const originalWords = splitWords(segment.text);
  if (originalWords.length < 2) {
    return { startMs: segment.startMs, endMs: segment.endMs, text: segment.text.trim() };
  }

  let startWord = findRepeatedStart(originalWords);
  startWord = Math.max(startWord, findLeadingRestartTrim(originalWords.slice(startWord)) + startWord);
  startWord = Math.max(startWord, findBestSentenceStart(originalWords, startWord));
  let endWord = findUnfinishedTailStart(originalWords, startWord);
  if (endWord <= startWord + 2) endWord = originalWords.length;

  const text = originalWords.slice(startWord, endWord).join(" ").replace(/\s+/g, " ").trim();
  const durationMs = Math.max(1, segment.endMs - segment.startMs);
  const startMs = segment.startMs + Math.round((startWord / originalWords.length) * durationMs);
  const endMs = segment.startMs + Math.round((endWord / originalWords.length) * durationMs);
  const reasons: string[] = [];
  if (startWord > 0) reasons.push(`trimmed ${startWord} leading restart words`);
  if (endWord < originalWords.length) reasons.push(`removed ${originalWords.length - endWord} unfinished trailing words`);

  return {
    startMs: Math.min(startMs, Math.max(segment.startMs, endMs - 120)),
    endMs: Math.max(startMs + 120, endMs),
    text: polishTranscriptText(text),
    reason: reasons.join("; ") || undefined
  };
}

function findRepeatedStart(words: string[]): number {
  const normalized = words.map(normalizeWord);
  const searchLimit = Math.min(words.length, 52);
  for (let size = 7; size >= 3; size -= 1) {
    const seen = new Map<string, number>();
    for (let index = 0; index + size <= searchLimit; index += 1) {
      const key = normalized.slice(index, index + size).join(" ");
      if (!key.trim()) continue;
      const first = seen.get(key);
      if (first !== undefined && first <= 18 && index - first <= 28) {
        return findRestartMarkerBefore(words, first + size, index) ?? index;
      }
      seen.set(key, index);
    }
  }

  return findImmediateRepeatedPhrase(words);
}

function findRestartMarkerBefore(words: string[], from: number, to: number): number | undefined {
  for (let index = to; index >= from; index -= 1) {
    const current = normalizeWord(words[index]);
    const previous = normalizeWord(words[index - 1] ?? "");
    if (current === "so" || current === "now" || current === "well" || current === "okay") return index;
    if (current === "right" && previous === "all" && normalizeWord(words[index + 1] ?? "") === "so") return index + 1;
  }
  return undefined;
}

function findImmediateRepeatedPhrase(words: string[]): number {
  const normalized = words.map(normalizeWord);
  for (let size = 4; size >= 1; size -= 1) {
    if (normalized.slice(0, size).join(" ") && normalized.slice(0, size).join(" ") === normalized.slice(size, size * 2).join(" ")) {
      return size;
    }
  }
  return 0;
}

function findBestSentenceStart(words: string[], minimumStart: number): number {
  const normalized = words.map(normalizeWord);
  const searchEnd = Math.min(words.length - 4, Math.max(minimumStart + 1, 24));
  let best = minimumStart;
  for (let index = minimumStart; index < searchEnd; index += 1) {
    const previous = normalized[index - 1] ?? "";
    const current = normalized[index];
    const next = normalized[index + 1] ?? "";
    if (isRestartMarker(current) && startsUsableClause(next)) best = index;
    if (current === "so" && startsUsableClause(next)) best = index;
    if ((previous === "all" && current === "right" && startsUsableClause(next)) || (current === "okay" && startsUsableClause(next))) best = index + 1;
  }
  return best;
}

function isRestartMarker(word: string): boolean {
  return ["so", "now", "well", "okay", "alright", "right"].includes(word);
}

function startsUsableClause(word: string): boolean {
  return Boolean(word) && !["um", "uh", "erm", "hmm", "like", "kind", "sort", "actually", "i", "mean"].includes(word);
}

function findLeadingRestartTrim(words: string[]): number {
  const lower = words.map(normalizeWord);
  const restartPhrases = [
    ["kind", "of"],
    ["sort", "of"],
    ["i", "mean"],
    ["actually"],
    ["all", "right"],
    ["okay"],
    ["wait"],
    ["hold", "on"]
  ];
  let cursor = 0;
  let moved = true;
  while (moved && cursor < lower.length - 3) {
    moved = false;
    for (const phrase of restartPhrases) {
      if (phrase.every((word, index) => lower[cursor + index] === word)) {
        cursor += phrase.length;
        moved = true;
      }
    }
  }
  return cursor;
}

function findUnfinishedTailStart(words: string[], startWord: number): number {
  const normalized = words.map(normalizeWord);
  const tailStart = Math.max(startWord, words.length - 14);
  for (let index = tailStart; index < words.length; index += 1) {
    const phrase = normalized.slice(index).join(" ");
    if (/^(and )?(you )?(can )?see kind of( in| that)?$/.test(phrase)) return index;
    if (/^(and )?(it'?s|this is|there is|there are|you know|i mean|kind of|sort of)$/.test(phrase)) return index;
  }

  const last = normalized[normalized.length - 1];
  if (["the", "a", "an", "of", "in", "to", "with", "about", "for", "and", "or", "but"].includes(last)) {
    for (let index = normalized.length - 2; index >= Math.max(startWord, normalized.length - 10); index -= 1) {
      if (["and", "but", "so", "because", "like"].includes(normalized[index])) return index;
    }
    return Math.max(startWord + 1, normalized.length - 4);
  }

  return words.length;
}

function splitWords(text: string): string[] {
  return text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
}

function normalizeWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^\w']/g, "")
    .replace(/^there'?s$/, "there is")
    .replace(/^it'?s$/, "it is");
}

function polishTranscriptText(text: string): string {
  const words = splitWords(text);
  return collapseAdjacentRepeats(words).join(" ").replace(/\s+/g, " ").trim();
}

function collapseAdjacentRepeats(words: string[]): string[] {
  const result: string[] = [];
  for (const word of words) {
    result.push(word);
    let changed = true;
    while (changed) {
      changed = false;
      for (let size = Math.min(8, Math.floor(result.length / 2)); size >= 1; size -= 1) {
        const left = result.slice(result.length - size * 2, result.length - size).map(normalizeWord).join(" ");
        const right = result.slice(result.length - size).map(normalizeWord).join(" ");
        if (left && left === right) {
          result.splice(result.length - size, size);
          changed = true;
          break;
        }
      }
    }
  }
  return result;
}

function applyQualityFilters(segments: RoughCutSegment[], decisions: RoughCutDecision[]): RoughCutDecision[] {
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  return decisions.map((decision) => {
    const segment = segmentById.get(decision.id);
    if (!segment || !decision.keep) return decision;

    const badTake = getBadTakeReason(segment.text);
    const rank = rankSegmentForBudget(segment, decision);
    if (badTake && rank < 62) {
      return {
        ...decision,
        keep: false,
        score: Math.min(decision.score, 18),
        reason: `Bad-take filter: ${badTake}. ${decision.reason}`
      };
    }

    if (rank < 22) {
      return {
        ...decision,
        keep: false,
        score: Math.min(decision.score, 20),
        reason: `Quality filter removed weak phrase. ${decision.reason}`
      };
    }

    return decision;
  });
}

function suppressNearDuplicates(segments: RoughCutSegment[], decisions: RoughCutDecision[]): RoughCutDecision[] {
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  const selected = segments
    .filter((segment) => decisionById.get(segment.id)?.keep !== false)
    .map((segment) => ({
      segment,
      decision: decisionById.get(segment.id),
      tokens: contentTokens(segment.text),
      rank: rankSegmentForBudget(segment, decisionById.get(segment.id))
    }))
    .sort((a, b) => b.rank - a.rank || b.segment.startMs - a.segment.startMs);

  const winners: typeof selected = [];
  const duplicateIds = new Map<number, string>();
  for (const candidate of selected) {
    const duplicate = winners.find((winner) => tokenSimilarity(candidate.tokens, winner.tokens) >= 0.58);
    if (duplicate) {
      duplicateIds.set(candidate.segment.id, `Near-duplicate of selected phrase ${duplicate.segment.id}`);
    } else {
      winners.push(candidate);
    }
  }

  return decisions.map((decision) => {
    const duplicateReason = duplicateIds.get(decision.id);
    if (!duplicateReason) return decision;
    return {
      ...decision,
      keep: false,
      score: Math.min(decision.score, 22),
      reason: `${duplicateReason}. ${decision.reason}`
    };
  });
}

function enforceDurationBudget(
  segments: RoughCutSegment[],
  decisions: RoughCutDecision[],
  options: RoughCutOptions,
  sourceDurationMs: number
): RoughCutDecision[] {
  const targetPercent = clampNumber(options.targetKeepPercent, 1, 100);
  const targetMs = sourceDurationMs * (targetPercent / 100);
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  const kept = segments
    .filter((segment) => decisionById.get(segment.id)?.keep !== false)
    .map((segment) => ({
      segment,
      durationMs: Math.max(1, segment.endMs - segment.startMs),
      rank: rankSegmentForBudget(segment, decisionById.get(segment.id))
    }));

  const keptDurationMs = kept.reduce((total, item) => total + item.durationMs, 0);
  if (keptDurationMs <= targetMs * 1.08) return decisions;

  const selectedIds = new Set<number>();
  let selectedMs = 0;
  for (const item of [...kept].sort((a, b) => b.rank - a.rank || a.segment.startMs - b.segment.startMs)) {
    if (selectedMs >= targetMs && selectedIds.size > 0) break;
    selectedIds.add(item.segment.id);
    selectedMs += item.durationMs;
  }

  return decisions
    .map((decision) => {
      if (!decision.keep || selectedIds.has(decision.id)) return decision;
      return {
        ...decision,
        keep: false,
        reason: `Budget pass removed this lower-priority segment to enforce ${Math.round(targetPercent)}% target. ${decision.reason}`
      };
    })
    .sort((a, b) => a.id - b.id);
}

function rankSegmentForBudget(segment: RoughCutSegment, decision?: RoughCutDecision): number {
  const text = segment.text.toLowerCase();
  const words = text.split(/\s+/).filter(Boolean).length;
  const durationSeconds = Math.max(0.2, (segment.endMs - segment.startMs) / 1000);
  const wordsPerSecond = words / durationSeconds;
  let rank = decision?.score ?? 35;

  if (words >= 8 && /[.!?]["')\]]?$/.test(segment.text.trim())) rank += 8;
  if (wordsPerSecond >= 1.5 && wordsPerSecond <= 4.5) rank += 6;
  if (/\b(wait|sorry|again|restart|start over|let me|no no|actually|i mean|what was|cut that|scratch that|trying to|how do i say)\b/i.test(text)) rank -= 28;
  if (/\b(um|uh|erm|hmm)\b/i.test(text)) rank -= 14;
  if (words < 5) rank -= 12;

  return rank;
}

function getBadTakeReason(text: string): string | undefined {
  const normalized = text.toLowerCase();
  const patterns: Array<[RegExp, string]> = [
    [/\b(wait|hold on|hang on)\b/i, "contains reset language"],
    [/\b(sorry|my bad|oops)\b/i, "contains apology/reset language"],
    [/\b(start over|restart|again|one more time|take two|take three)\b/i, "looks like a repeated take"],
    [/\b(cut that|scratch that|delete that|ignore that)\b/i, "explicitly asks to remove it"],
    [/\b(let me|i mean|actually|how do i say|what was i saying|trying to)\b/i, "sounds like wording search"],
    [/\b(um|uh|erm|hmm)\b/i, "contains filler speech"]
  ];
  return patterns.find(([pattern]) => pattern.test(normalized))?.[1];
}

function contentTokens(text: string): Set<string> {
  const stopWords = new Set([
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "but",
    "by",
    "for",
    "from",
    "i",
    "in",
    "is",
    "it",
    "of",
    "on",
    "or",
    "so",
    "that",
    "the",
    "this",
    "to",
    "we",
    "with",
    "you"
  ]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2 && !stopWords.has(word))
  );
}

function tokenSimilarity(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  return intersection / Math.min(left.size, right.size);
}

function intersectRanges(editorialRanges: RoughCutRange[], speechRanges: RoughCutRange[], options: RoughCutOptions): RoughCutRange[] {
  const minClipMs = clampNumber(options.minClipSeconds, 0, 60) * 1000;
  const result: RoughCutRange[] = [];
  let speechIndex = 0;

  for (const editorial of editorialRanges) {
    while (speechIndex < speechRanges.length && speechRanges[speechIndex].endMs <= editorial.startMs) {
      speechIndex += 1;
    }

    for (let index = speechIndex; index < speechRanges.length; index += 1) {
      const speech = speechRanges[index];
      if (speech.startMs >= editorial.endMs) break;
      const startMs = Math.max(editorial.startMs, speech.startMs);
      const endMs = Math.min(editorial.endMs, speech.endMs);
      if (endMs - startMs >= minClipMs) result.push({ startMs: Math.round(startMs), endMs: Math.round(endMs) });
    }
  }

  return mergeTouchingRanges(result, 80).filter((range) => range.endMs - range.startMs >= minClipMs);
}

function trimRangesToSpeechEdges(editorialRanges: RoughCutRange[], speechRanges: RoughCutRange[], options: RoughCutOptions): RoughCutRange[] {
  const minClipMs = clampNumber(options.minClipSeconds, 0, 60) * 1000;
  const ranges = editorialRanges.flatMap((range) => {
    const overlapping = speechRanges.filter((speech) => speech.endMs > range.startMs && speech.startMs < range.endMs);
    if (!overlapping.length) return [];
    const first = overlapping[0];
    const last = overlapping[overlapping.length - 1];
    const startMs = Math.max(range.startMs, first.startMs);
    const endMs = Math.min(range.endMs, last.endMs);
    return endMs - startMs >= minClipMs ? [{ startMs: Math.round(startMs), endMs: Math.round(endMs) }] : [];
  });
  return mergeConsecutiveRanges(ranges, 120).filter((range) => range.endMs - range.startMs >= minClipMs);
}

function mergeConsecutiveRanges(ranges: RoughCutRange[], maxGapMs: number): RoughCutRange[] {
  const merged: RoughCutRange[] = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.startMs >= previous.startMs && range.startMs <= previous.endMs + maxGapMs) {
      previous.endMs = Math.max(previous.endMs, range.endMs);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function buildSpeechRanges(silenceRanges: RoughCutRange[], durationMs: number): RoughCutRange[] {
  const ranges: RoughCutRange[] = [];
  let cursor = 0;
  for (const silence of silenceRanges.sort((a, b) => a.startMs - b.startMs)) {
    const startMs = Math.max(0, Math.min(durationMs, silence.startMs));
    const endMs = Math.max(startMs, Math.min(durationMs, silence.endMs));
    if (startMs > cursor) ranges.push({ startMs: Math.max(0, cursor - 70), endMs: Math.min(durationMs, startMs + 70) });
    cursor = Math.max(cursor, endMs);
  }
  if (cursor < durationMs) ranges.push({ startMs: Math.max(0, cursor - 70), endMs: durationMs });
  return mergeTouchingRanges(ranges, 30);
}

function parseSilenceRanges(output: string, durationMs: number): RoughCutRange[] {
  const ranges: RoughCutRange[] = [];
  let activeStartMs: number | undefined;
  for (const line of output.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*([\d.]+)/);
    if (start) {
      activeStartMs = Number(start[1]) * 1000;
      continue;
    }

    const end = line.match(/silence_end:\s*([\d.]+)/);
    if (end && activeStartMs !== undefined) {
      ranges.push({ startMs: activeStartMs, endMs: Number(end[1]) * 1000 });
      activeStartMs = undefined;
    }
  }

  if (activeStartMs !== undefined) {
    ranges.push({ startMs: activeStartMs, endMs: durationMs });
  }

  return ranges.filter((range) => range.endMs > range.startMs);
}

function mergeTouchingRanges(ranges: RoughCutRange[], maxGapMs: number): RoughCutRange[] {
  const merged: RoughCutRange[] = [];
  for (const range of ranges.sort((a, b) => a.startMs - b.startMs)) {
    const previous = merged[merged.length - 1];
    if (previous && range.startMs <= previous.endMs + maxGapMs) {
      previous.endMs = Math.max(previous.endMs, range.endMs);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function formatEdl(
  videoPath: string,
  outputPath: string,
  options: RoughCutOptions,
  segments: RoughCutSegment[],
  decisions: RoughCutDecision[],
  ranges: RoughCutRange[]
): string {
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  return `${JSON.stringify(
    {
      createdAt: new Date().toISOString(),
      sourceVideo: videoPath,
      outputVideo: outputPath,
      options,
      ranges: ranges.map((range) => ({
        startMs: range.startMs,
        endMs: range.endMs,
        startSeconds: Number(formatSeconds(range.startMs)),
        endSeconds: Number(formatSeconds(range.endMs))
      })),
      segments: segments.map((segment) => {
        const decision = decisionById.get(segment.id);
        return {
          id: segment.id,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
          keep: decision?.keep ?? true,
          score: decision?.score ?? 35,
          reason: decision?.reason ?? "No AI decision returned; kept conservatively"
        };
      })
    },
    null,
    2
  )}\n`;
}

function formatApprovedEdl(videoPath: string, outputPath: string, options: RoughCutOptions, items: RoughCutScriptItem[], ranges: RoughCutRange[]): string {
  return `${JSON.stringify(
    {
      createdAt: new Date().toISOString(),
      sourceVideo: videoPath,
      outputVideo: outputPath,
      options,
      ranges: ranges.map((range) => ({
        startMs: range.startMs,
        endMs: range.endMs,
        startSeconds: Number(formatSeconds(range.startMs)),
        endSeconds: Number(formatSeconds(range.endMs))
      })),
      phrases: items.map((item) => ({
        id: item.id,
        startMs: item.startMs,
        endMs: item.endMs,
        text: item.text,
        selected: item.selected,
        sourceId: item.sourceId,
        startWord: item.startWord,
        endWord: item.endWord,
        sourceText: item.sourceText,
        wordMap: item.wordMap,
        score: item.score,
        reason: item.reason
      }))
    },
    null,
    2
  )}\n`;
}

function formatTranscript(segments: RoughCutSegment[], decisions: RoughCutDecision[]): string {
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  return `${segments
    .map((segment) => {
      const decision = decisionById.get(segment.id);
      const label = decision?.keep === false ? "REMOVE" : "KEEP";
      return `[${label}] [score ${decision?.score ?? 35}] [${formatTextTimestamp(segment.startMs)} --> ${formatTextTimestamp(segment.endMs)}] ${segment.text}\nReason: ${
        decision?.reason ?? "No AI decision returned; kept conservatively"
      }`;
    })
    .join("\n\n")}\n`;
}

function formatApprovedTranscript(items: RoughCutScriptItem[]): string {
  return `${items
    .map((item) => {
      const label = item.selected ? "KEEP" : "REMOVE";
      return `[${label}] [score ${item.score}] [${formatTextTimestamp(item.startMs)} --> ${formatTextTimestamp(item.endMs)}] ${item.text}\nReason: ${item.reason}`;
    })
    .join("\n\n")}\n`;
}

function runProcess(command: string, args: string[]): Promise<void> {
  return runMediaProcess(command, args, "rough-cut process");
}

function runCapture(command: string, args: string[]): Promise<string> {
  return captureMediaProcess(command, args, "rough-cut probe");
}

async function probeDuration(ffprobe: string, videoPath: string): Promise<number> {
  const output = await runCapture(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "json", videoPath]);
  const parsed = JSON.parse(output) as { format?: { duration?: string } };
  const durationSeconds = Number(parsed.format?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("ffprobe could not read the video duration.");
  }
  return durationSeconds;
}

function parseSrt(input: string): SubtitleCue[] {
  return input
    .replace(/\r/g, "")
    .split(/\n{2,}/)
    .flatMap((block) => {
      const lines = block
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex < 0) return [];
      const match = lines[timeLineIndex].match(/(\d{2}:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2}[,.]\d{3})/);
      if (!match) return [];
      const text = lines.slice(timeLineIndex + 1).join(" ").replace(/\s+/g, " ").trim();
      if (!text) return [];
      return [{ startMs: parseTimestamp(match[1]), endMs: parseTimestamp(match[2]), text }];
	    });
}

function parseWhisperJsonWords(input: string): TranscriptWord[] {
  if (!input.trim()) return [];
  try {
    const parsed = JSON.parse(input) as {
      transcription?: Array<{
        text?: string;
        offsets?: { from?: number; to?: number };
        timestamps?: { from?: string; to?: string };
        tokens?: Array<{ text?: string; offsets?: { from?: number; to?: number }; timestamps?: { from?: string; to?: string } }>;
      }>;
    };
    const words = (parsed.transcription ?? []).flatMap((segment) => parseWhisperSegmentWords(segment));
    return words
      .filter((word) => word.word && word.endMs > word.startMs)
      .sort((a, b) => a.startMs - b.startMs)
      .map((word, index) => ({ ...word, index: index + 1 }));
  } catch {
    return [];
  }
}

function parseWhisperSegmentWords(segment: {
  text?: string;
  offsets?: { from?: number; to?: number };
  timestamps?: { from?: string; to?: string };
  tokens?: Array<{ text?: string; offsets?: { from?: number; to?: number }; timestamps?: { from?: string; to?: string } }>;
}): TranscriptWord[] {
  const tokenWords = parseTokenWords(segment.tokens ?? []);
  if (tokenWords.length) return tokenWords;

  const startMs = readWhisperTime(segment.offsets?.from, segment.timestamps?.from);
  const endMs = readWhisperTime(segment.offsets?.to, segment.timestamps?.to);
  return distributeWordsAcrossRange(splitWords(segment.text ?? ""), startMs, endMs);
}

function parseTokenWords(tokens: Array<{ text?: string; offsets?: { from?: number; to?: number }; timestamps?: { from?: string; to?: string } }>): TranscriptWord[] {
  const words: TranscriptWord[] = [];
  let current: { parts: string[]; startMs: number; endMs: number } | undefined;

  const flush = (): void => {
    if (!current) return;
    const word = cleanTranscriptWord(current.parts.join(""));
    if (word) words.push({ index: words.length + 1, word, startMs: current.startMs, endMs: Math.max(current.startMs + 1, current.endMs) });
    current = undefined;
  };

  for (const token of tokens) {
    const raw = token.text ?? "";
    if (!raw || /^<\|.*\|>$/.test(raw.trim())) continue;
    const startMs = readWhisperTime(token.offsets?.from, token.timestamps?.from);
    const endMs = readWhisperTime(token.offsets?.to, token.timestamps?.to);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const startsNewWord = /^\s/.test(raw);
    const pieces = raw.trim().split(/\s+/).filter(Boolean);
    for (const [index, piece] of pieces.entries()) {
      if (!current || startsNewWord || index > 0) {
        flush();
        current = { parts: [piece], startMs, endMs };
      } else {
        current.parts.push(piece);
        current.endMs = endMs;
      }
    }
  }

  flush();
  return words;
}

function readWhisperTime(offset?: number, timestamp?: string): number {
  if (Number.isFinite(offset)) return Number(offset);
  if (timestamp) return parseTimestamp(timestamp);
  return 0;
}

function normalizeTranscriptWords(words: TranscriptWord[], cues: SubtitleCue[]): TranscriptWord[] {
  const source = words.length ? words : cues.flatMap((cue) => distributeWordsAcrossRange(splitWords(cue.text), cue.startMs, cue.endMs));
  return source
    .map((word) => ({
      ...word,
      word: cleanTranscriptWord(word.word),
      startMs: Math.max(0, Math.round(word.startMs)),
      endMs: Math.max(Math.round(word.startMs) + 1, Math.round(word.endMs))
    }))
    .filter((word) => word.word)
    .sort((a, b) => a.startMs - b.startMs)
    .map((word, index) => ({ ...word, index: index + 1 }));
}

function distributeWordsAcrossRange(words: string[], startMs: number, endMs: number): TranscriptWord[] {
  const cleanWords = words.map(cleanTranscriptWord).filter(Boolean);
  if (!cleanWords.length || endMs <= startMs) return [];
  const durationMs = Math.max(1, endMs - startMs);
  return cleanWords.map((word, index) => {
    const wordStartMs = startMs + Math.round((index / cleanWords.length) * durationMs);
    const wordEndMs = startMs + Math.round(((index + 1) / cleanWords.length) * durationMs);
    return {
      index: index + 1,
      word,
      startMs: wordStartMs,
      endMs: Math.max(wordStartMs + 1, wordEndMs)
    };
  });
}

function cleanTranscriptWord(word: string): string {
  return word.replace(/^[\s"'()[\]{}<>]+|[\s"'()[\]{}<>]+$/g, "").trim();
}

function normalizeCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues
    .filter((cue) => cue.text.trim() && cue.endMs > cue.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((cue, index, sorted) => {
      const next = sorted[index + 1];
      return {
        ...cue,
        endMs: next && cue.endMs > next.startMs ? Math.max(cue.startMs + 80, next.startMs - 1) : cue.endMs
      };
    });
}

function buildScriptSourceSegments(words: TranscriptWord[], cues: SubtitleCue[], speechRanges: RoughCutRange[]): RoughCutSegment[] {
  if (words.length) return buildScriptSourceSegmentsFromWords(words, speechRanges);
  return buildScriptSourceSegmentsFromCues(cues, speechRanges);
}

function buildScriptSourceSegmentsFromWords(words: TranscriptWord[], speechRanges: RoughCutRange[]): RoughCutSegment[] {
  const segments: RoughCutSegment[] = [];
  const ranges = speechRanges.length ? speechRanges : [{ startMs: 0, endMs: Number.MAX_SAFE_INTEGER }];

  for (const speech of ranges) {
    const speechWords = words.filter((word) => word.endMs > speech.startMs && word.startMs < speech.endMs);
    segments.push(...buildScriptRunsFromWords(speechWords));
  }

  return segments
    .filter((segment) => segment.endMs > segment.startMs)
    .map((segment, index) => ({ ...segment, id: index + 1 }));
}

function buildScriptRunsFromWords(words: TranscriptWord[]): RoughCutSegment[] {
  const runs: RoughCutSegment[] = [];
  let current: TranscriptWord[] = [];

  const flush = (): void => {
    if (!current.length) return;
    const text = polishTranscriptText(joinTranscriptWords(current.map((word) => word.word)));
    if (splitWords(text).length >= 7 && current[current.length - 1].endMs - current[0].startMs >= 900) {
      runs.push({
        id: runs.length + 1,
        startMs: current[0].startMs,
        endMs: current[current.length - 1].endMs,
        text,
        words: current.map((word) => ({ index: word.index, word: word.word, startMs: word.startMs, endMs: word.endMs }))
      });
    }
    current = [];
  };

  for (const word of words) {
    const previous = current[current.length - 1];
    if (previous) {
      const gapMs = word.startMs - previous.endMs;
      const durationMs = previous.endMs - current[0].startMs;
      const text = joinTranscriptWords(current.map((item) => item.word));
      const shouldEndRun = gapMs > 800 || (durationMs >= 5500 && endsThought(text)) || durationMs >= 22_000 || current.length >= 90;
      if (shouldEndRun) flush();
    }
    current.push(word);
  }

  flush();
  return runs;
}

function joinTranscriptWords(words: string[]): string {
  return words
    .filter(Boolean)
    .join(" ")
    .replace(/\s+([,.!?;:%])/g, "$1")
    .replace(/([([{])\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function buildScriptSourceSegmentsFromCues(cues: SubtitleCue[], speechRanges: RoughCutRange[]): RoughCutSegment[] {
  const segments: RoughCutSegment[] = [];
  const ranges = speechRanges.length ? speechRanges : [{ startMs: 0, endMs: Number.MAX_SAFE_INTEGER }];

  for (const speech of ranges) {
    const speechCues = cues.flatMap((cue) => {
      if (cue.endMs <= speech.startMs || cue.startMs >= speech.endMs) return [];
      return [
        {
          startMs: Math.max(cue.startMs, speech.startMs),
          endMs: Math.min(cue.endMs, speech.endMs),
          text: cue.text
        }
      ];
    });
    segments.push(...buildScriptRunsFromCues(speechCues));
  }

  return segments
    .filter((segment) => segment.endMs > segment.startMs)
    .map((segment, index) => ({ ...segment, id: index + 1 }));
}

function buildScriptRunsFromCues(cues: SubtitleCue[]): RoughCutSegment[] {
  const runs: RoughCutSegment[] = [];
  let current: SubtitleCue | undefined;

  const flush = (): void => {
    if (!current) return;
    const text = polishTranscriptText(current.text);
    const words = splitWords(text).length;
    if (words >= 5 && current.endMs - current.startMs >= 900) {
      runs.push({ id: runs.length + 1, startMs: current.startMs, endMs: current.endMs, text });
    }
    current = undefined;
  };

  for (const cue of cues) {
    const text = polishTranscriptText(cue.text);
    if (!text || cue.endMs <= cue.startMs) continue;

    if (!current) {
      current = { startMs: cue.startMs, endMs: cue.endMs, text };
      continue;
    }

    const gapMs = cue.startMs - current.endMs;
    const durationMs = current.endMs - current.startMs;
    const wordCount = splitWords(current.text).length;
    const shouldEndRun = gapMs > 900 || (durationMs >= 4500 && endsThought(current.text)) || durationMs >= 18_000 || wordCount >= 70;
    if (shouldEndRun) flush();

    if (!current) {
      current = { startMs: cue.startMs, endMs: cue.endMs, text };
    } else {
      current = {
        startMs: current.startMs,
        endMs: cue.endMs,
        text: `${current.text} ${text}`.replace(/\s+/g, " ").trim()
      };
    }
  }

  flush();
  return runs;
}

function buildEditorialSegments(cues: SubtitleCue[]): RoughCutSegment[] {
  const segments: RoughCutSegment[] = [];
  let current: SubtitleCue | undefined;

  for (const cue of cues) {
    if (!current) {
      current = { ...cue };
    } else {
      current = {
        startMs: current.startMs,
        endMs: cue.endMs,
        text: `${current.text} ${cue.text}`.replace(/\s+/g, " ").trim()
      };
    }

    const durationMs = current.endMs - current.startMs;
    if ((durationMs >= 1800 && endsThought(current.text)) || durationMs >= 14_000) {
      segments.push({ id: segments.length + 1, ...current });
      current = undefined;
    }
  }

  if (current) segments.push({ id: segments.length + 1, ...current });
  return segments;
}

function endsThought(text: string): boolean {
  return /[.!?]["')\]]?$/.test(text.trim());
}

function parseTimestamp(value: string): number {
  const [hms, millis] = value.replace(",", ".").split(".");
  const [hours, minutes, seconds] = hms.split(":").map(Number);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(millis);
}

function formatTextTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${String(millis).padStart(3, "0")}`;
}

function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

function formatSecondsFromSeconds(seconds: number): string {
  return seconds.toFixed(3).replace(/0+$/g, "").replace(/\.$/g, "");
}

async function nextAvailableOutputBase(outputDirectory: string, sourceName: string): Promise<string> {
  const safeName = sourceName.replace(/[^\w.-]+/g, "-").slice(0, 60) || "video";
  for (let index = 0; index < 1000; index += 1) {
    const suffix = index === 0 ? "" : `-${index}`;
    const outputBase = join(outputDirectory, `${safeName}_roughcut${suffix}`);
    if (!(await exists(`${outputBase}.mp4`)) && !(await exists(`${outputBase}.json`)) && !(await exists(`${outputBase}.txt`))) return outputBase;
  }
  throw new Error("Could not find an available rough-cut output filename.");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function safeBaseName(path: string): string {
  return parse(path).name.replace(/[^\w.-]+/g, "-").slice(0, 60) || "video";
}

function cleanExecutablePath(path: string): string {
  return path.trim().replace(/^"|"$/g, "");
}

function resolveFfprobePath(ffmpeg: string): string {
  if (!ffmpeg.includes("\\") && !ffmpeg.includes("/")) return "ffprobe";
  const parsed = parse(ffmpeg);
  const suffix = parsed.ext.toLowerCase() === ".exe" ? ".exe" : "";
  return join(parsed.dir, `ffprobe${suffix}`);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
