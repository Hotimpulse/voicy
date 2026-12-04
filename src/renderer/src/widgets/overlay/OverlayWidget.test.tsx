import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { OverlayWidget } from './OverlayWidget';

const fixture = vi.hoisted(() => ({
  move: vi.fn(async () => undefined),
  start: vi.fn(async () => undefined),
  stop: vi.fn(async () => undefined),
  menu: vi.fn(async () => undefined),
}));

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()],
}));

type Handlers = Record<string, (event: unknown) => void>;
let listeners: Map<string, Set<(event: unknown) => void>>;
beforeEach(() => {
  vi.clearAllMocks();
  listeners = new Map();
  vi.stubGlobal('window', {
    voicy: {
      moveOverlayBy: fixture.move,
      startDictation: fixture.start,
      stopDictation: fixture.stop,
      showAppMenu: fixture.menu,
      getConfig: async () => ({ audio: { muted: false } }),
    },
    addEventListener: (name: string, listener: (event: unknown) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    },
    removeEventListener: (name: string, listener: (event: unknown) => void) => listeners.get(name)?.delete(listener),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function mic() {
  const root = OverlayWidget() as ReactElement<Handlers & { children: ReactElement<Handlers> }>;
  const button = root.props.children;
  const capture = { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() };
  const wrapper = { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() };
  const target = { closest: () => capture };
  const event = (x: number, y: number, button = 0) => ({
    button,
    detail: 1,
    pointerId: 1,
    screenX: x,
    screenY: y,
    target,
    currentTarget: wrapper,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  });
  const emit = (name: string, data: unknown) => {
    for (const handler of listeners.get(name) ?? []) handler(data);
  };
  return { root, button, event, emit, capture, wrapper };
}

describe('microphone drag and click gestures', () => {
  it('drags from the mic button itself without starting or stopping dictation', () => {
    const { root, button, event, emit, capture, wrapper } = mic();
    root.props.onPointerDown(event(100, 100));
    emit('pointermove', event(125, 115));
    emit('pointerup', event(125, 115));
    button.props.onClick(event(125, 115));
    expect(fixture.move.mock.calls).toEqual([[25, 15]]);
    expect(capture.setPointerCapture).toHaveBeenCalledWith(1);
    expect(wrapper.setPointerCapture).not.toHaveBeenCalled();
    expect(fixture.start).not.toHaveBeenCalled();
    expect(fixture.stop).not.toHaveBeenCalled();
  });

  it('keeps a normal click and small hand movement as a click', () => {
    const { root, button, event, emit } = mic();
    root.props.onPointerDown(event(100, 100));
    emit('pointermove', event(102, 101));
    emit('pointerup', event(102, 101));
    button.props.onClick(event(102, 101));
    expect(fixture.move).not.toHaveBeenCalled();
    expect(fixture.start).toHaveBeenCalledOnce();
  });

  it('leaves right-click available for the menu without moving or activating the mic', async () => {
    const { root, event, emit } = mic();
    root.props.onPointerDown(event(100, 100, 2));
    emit('pointermove', event(125, 115, 2));
    emit('pointerup', event(125, 115, 2));
    root.props.onContextMenu(event(125, 115, 2));
    await Promise.resolve();
    expect(fixture.menu).toHaveBeenCalledOnce();
    expect(fixture.move).not.toHaveBeenCalled();
    expect(fixture.start).not.toHaveBeenCalled();
  });

  it('cleans up after dragging and allows the next normal click', () => {
    const { root, button, event, emit } = mic();
    root.props.onPointerDown(event(100, 100));
    emit('pointermove', event(125, 115));
    emit('pointerup', event(125, 115));
    button.props.onClick(event(125, 115));
    emit('pointermove', event(150, 150));
    expect(fixture.move).toHaveBeenCalledOnce();
    root.props.onPointerDown(event(125, 115));
    emit('pointerup', event(125, 115));
    button.props.onClick(event(125, 115));
    expect(fixture.start).toHaveBeenCalledOnce();
  });

  it('keeps keyboard activation available after a cancelled drag', () => {
    const { root, button, event, emit } = mic();
    root.props.onPointerDown(event(100, 100));
    emit('pointermove', event(125, 115));
    emit('pointercancel', event(125, 115));
    button.props.onClick({ ...event(125, 115), detail: 0 });
    expect(fixture.start).toHaveBeenCalledOnce();
  });
});
