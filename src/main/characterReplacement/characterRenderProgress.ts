import WebSocket from 'ws';
import type { CharacterGraph } from './characterReplacementGraph';

export type RenderStage = { message: string; fraction: number; stagePercent?: number; stageEtaSeconds?: number };

/** One submitted prompt only. Node progress is measured; total progress uses stage weights. */
export class CharacterRenderProgress {
  private fraction = 0;
  private stage = '';
  private stageStartedAt = 0;
  constructor(
    private readonly graph: CharacterGraph,
    private readonly report: (stage: RenderStage) => void
  ) {}

  accept(event: { type?: string; data?: any }, promptId: string): void {
    const data = event.data;
    if (!data || data.prompt_id !== promptId) return;
    if (event.type === 'execution_error' || event.type === 'execution_interrupted') return;
    if (event.type === 'progress_state') {
      for (const [id, node] of Object.entries(data.nodes ?? {}) as [string, any][]) {
        if (node.state === 'running') this.node(node.display_node_id ?? node.real_node_id ?? id, node.value, node.max);
      }
    } else if (event.type === 'executing' && data.node) {
      this.node(data.display_node ?? data.node);
    } else if (event.type === 'progress') {
      this.node(data.node, data.value, data.max);
    }
  }

  private node(id: string, value?: number, max?: number): void {
    const node = this.graph[id] ?? this.graph[id?.split('.')[0]];
    if (!node) return;
    const kind = node.class_type;
    const [message, start, span]: [string, number, number] = /SamplerCustom/.test(kind)
      ? ['Sampling video', 0.48, 0.34]
      : /VAEDecode/.test(kind)
        ? ['Decoding video and audio', 0.82, 0.1]
        : /ChainSegmentSave|ChainReview|ChainAssemble/.test(kind)
          ? ['Saving the clip', 0.92, 0.06]
          : /ReferenceToVideo|SourceSlice|FantasticVideoEdit/.test(kind)
            ? ['Encoding references and loading H3', 0.34, 0.14]
            : /SAM3|PeopleMask/.test(kind)
              ? ['Tracking the person', 0.1, 0.12]
              : /TextGenerate|FillShots|ClipShots/.test(kind)
                ? ['Describing the scene', 0.22, 0.12]
                : ['Loading models and inputs', 0.02, 0.08];
    const now = Date.now();
    if (this.stage !== message) {
      this.stage = message;
      this.stageStartedAt = now;
    }
    const measured =
      Number.isFinite(value) && Number.isFinite(max) && max! > 0 ? Math.max(0, Math.min(1, value! / max!)) : undefined;
    this.fraction = Math.max(this.fraction, start + span * (measured ?? 0));
    const stageElapsed = (now - this.stageStartedAt) / 1000;
    this.report({
      message,
      fraction: this.fraction,
      stagePercent: measured === undefined ? undefined : measured * 100,
      stageEtaSeconds:
        measured && measured < 1 && stageElapsed > 1 ? (stageElapsed * (1 - measured)) / measured : undefined,
    });
  }
}

export type ProgressConnection = { setPromptId: (id: string) => void; close: () => void };
export function observeCharacterProgress(
  clientId: string,
  graph: CharacterGraph,
  report: (stage: RenderStage) => void,
  failed: (message: string) => void
): ProgressConnection {
  let promptId = '',
    stopped = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const pending: any[] = [];
  const progress = new CharacterRenderProgress(graph, report);
  const accept = (event: any) => {
    if (stopped) return;
    if (event.data?.prompt_id !== promptId) return;
    if (event.type === 'execution_error')
      failed(`${event.data.exception_type ?? 'ComfyUI error'}: ${event.data.exception_message ?? 'Render failed'}`);
    else if (event.type === 'execution_interrupted')
      failed('ComfyUI interrupted this render. Completed clips were kept.');
    else progress.accept(event, promptId);
  };
  const connect = () => {
    if (stopped) return;
    socket = new WebSocket(`ws://127.0.0.1:8188/ws?clientId=${encodeURIComponent(clientId)}`, {
      handshakeTimeout: 5000,
      maxPayload: 1024 * 1024,
    });
    socket.on('error', () => {}); // HTTP history and the engine guard remain authoritative if WS disconnects.
    socket.on('message', (raw, binary) => {
      if (binary) return;
      try {
        const message = raw.toString();
        if (message.length > 1024 * 1024) return;
        const event = JSON.parse(message);
        if (promptId) accept(event);
        else if (pending.length < 64) pending.push(event);
      } catch {}
    });
    socket.on('close', () => {
      if (!stopped) retry = setTimeout(connect, 2000);
    });
  };
  connect();
  return {
    setPromptId(id) {
      promptId = id;
      for (const event of pending.splice(0)) accept(event);
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      socket?.terminate();
    },
  };
}

/** Redistribute the last short tail: every H3 input remains 2.5–6 seconds, on 24 fps boundaries. */
export function characterSegments(seconds: number): number[] {
  const frames = Math.round(seconds * 24);
  const count = Math.ceil(frames / (6 * 24));
  return Array.from({ length: count }, (_, index) => Math.floor(frames / count) + (index < frames % count ? 1 : 0)).map(
    (count) => count / 24
  );
}
