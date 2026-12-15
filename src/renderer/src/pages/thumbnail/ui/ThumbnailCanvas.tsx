import type { JSX } from 'react';
import { Maximize2, Move, MousePointer2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ThumbnailLayer, ThumbnailProject } from '../../../../../shared/types';
import styles from './ThumbnailCanvas.module.scss';

interface ThumbnailCanvasProps {
  project: ThumbnailProject;
  selectedLayerIds: string[];
  onSelectLayer: (id: string, additive?: boolean) => void;
  onCommitLayerPatches: (patches: Record<string, Partial<ThumbnailLayer>>) => void;
}

type InteractionMode = 'move' | 'scale' | 'rotate';

interface GroupBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Interaction {
  layers: ThumbnailLayer[];
  bounds: GroupBounds;
  mode: InteractionMode;
  startX: number;
  startY: number;
  centerX: number;
  centerY: number;
  startAngle: number;
  startDistance: number;
  patches: Record<string, Partial<ThumbnailLayer>>;
}
interface LayerContextMenu {
  ids: string[];
  left: number;
  top: number;
}

export function ThumbnailCanvas({
  project,
  selectedLayerIds,
  onSelectLayer,
  onCommitLayerPatches,
}: ThumbnailCanvasProps): JSX.Element {
  const stage = useRef<HTMLDivElement>(null);
  const groupControls = useRef<HTMLDivElement | null>(null);
  const layerNodes = useRef(new Map<string, HTMLDivElement>());
  const interaction = useRef<Interaction | undefined>(undefined);
  const [contextMenu, setContextMenu] = useState<LayerContextMenu | null>(null);
  const selectedLayers = project.layers.filter((layer) => layer.visible && selectedLayerIds.includes(layer.id));
  const selectedBounds = selectedLayers.length ? getGroupBounds(selectedLayers) : undefined;

  const beginInteraction = (
    event: React.PointerEvent<HTMLElement>,
    layers: ThumbnailLayer[],
    mode: InteractionMode
  ): void => {
    const stageNode = stage.current;
    if (!stageNode || !layers.length) return;
    const bounds = stageNode.getBoundingClientRect();
    const groupBounds = getGroupBounds(layers);
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    stageNode.focus();
    setContextMenu(null);
    const centerX = bounds.left + ((groupBounds.x + groupBounds.width / 2) / 100) * bounds.width;
    const centerY = bounds.top + ((groupBounds.y + groupBounds.height / 2) / 100) * bounds.height;
    interaction.current = {
      layers,
      bounds: groupBounds,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      centerX,
      centerY,
      startAngle: angleBetween(event.clientX, event.clientY, centerX, centerY),
      startDistance: Math.max(1, distanceBetween(event.clientX, event.clientY, centerX, centerY)),
      patches: {},
    };
  };

  const beginLayerInteraction = (event: React.PointerEvent<HTMLDivElement>, layer: ThumbnailLayer): void => {
    const selected = selectedLayerIds.filter((id) => project.layers.some((candidate) => candidate.id === id));
    const ids = event.shiftKey
      ? Array.from(new Set([...selected, layer.id]))
      : selected.includes(layer.id)
        ? selected
        : [layer.id];
    onSelectLayer(layer.id, event.shiftKey);
    beginInteraction(
      event,
      project.layers.filter((candidate) => ids.includes(candidate.id)),
      'move'
    );
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = interaction.current;
    const stageBounds = stage.current?.getBoundingClientRect();
    if (!active || !stageBounds) return;
    event.preventDefault();
    const patches = calculatePatches(active, event.clientX, event.clientY, stageBounds, event.shiftKey);
    active.patches = patches;
    for (const layer of active.layers) {
      const node = layerNodes.current.get(layer.id);
      if (node) applyLayerStyle(node, { ...layer, ...patches[layer.id] });
    }
    const controlBounds = getGroupBounds(active.layers.map((layer) => ({ ...layer, ...patches[layer.id] })));
    if (groupControls.current) applyGroupBoundsStyle(groupControls.current, controlBounds);
  };

  const finishInteraction = (): void => {
    const active = interaction.current;
    interaction.current = undefined;
    if (active && Object.keys(active.patches).length) onCommitLayerPatches(active.patches);
  };

  const openContextMenu = (event: React.MouseEvent<HTMLDivElement>, layer: ThumbnailLayer): void => {
    const stageNode = stage.current;
    if (!stageNode) return;
    const bounds = stageNode.getBoundingClientRect();
    event.preventDefault();
    event.stopPropagation();
    stageNode.focus();
    const ids = selectedLayerIds.includes(layer.id) ? selectedLayerIds : [layer.id];
    if (!selectedLayerIds.includes(layer.id)) onSelectLayer(layer.id);
    setContextMenu({
      ids,
      left: clamp(((event.clientX - bounds.left) / bounds.width) * 100, 0, 76),
      top: clamp(((event.clientY - bounds.top) / bounds.height) * 100, 0, 79),
    });
  };

  const applyContextTransform = (patch: Partial<ThumbnailLayer>): void => {
    if (!contextMenu) return;
    onCommitLayerPatches(Object.fromEntries(contextMenu.ids.map((id) => [id, patch])));
    setContextMenu(null);
  };

  return (
    <section className={styles.workspace}>
      <div className={styles.toolbar}>
        <span>
          <MousePointer2 size={15} /> Select
        </span>
        <span>
          <Move size={15} /> Shift-click to group · Ctrl/Cmd+F center · [ ] stack
        </span>
        <span className={styles.zoom}>
          <Maximize2 size={15} /> {Math.round(project.width / 20)}%
        </span>
      </div>
      <div className={styles.checkerboard}>
        <div
          ref={stage}
          tabIndex={0}
          className={styles.stage}
          style={{ aspectRatio: `${project.width}/${project.height}` }}
          onPointerMove={onPointerMove}
          onPointerUp={finishInteraction}
          onPointerCancel={finishInteraction}
          onPointerDown={() => setContextMenu(null)}
        >
          {project.layers.map((layer, index) =>
            layer.visible ? (
              <CanvasLayer
                key={layer.id}
                layer={layer}
                zIndex={index + 1}
                bindNode={(node) => {
                  if (node) layerNodes.current.set(layer.id, node);
                  else layerNodes.current.delete(layer.id);
                }}
                onPointerDown={(event) => beginLayerInteraction(event, layer)}
                onContextMenu={(event) => openContextMenu(event, layer)}
              />
            ) : null
          )}
          {selectedBounds ? (
            <GroupTransformControls
              bounds={selectedBounds}
              bindNode={(node) => {
                groupControls.current = node;
              }}
              onScalePointerDown={(event) => beginInteraction(event, selectedLayers, 'scale')}
              onRotatePointerDown={(event) => beginInteraction(event, selectedLayers, 'rotate')}
            />
          ) : null}
          {contextMenu ? (
            <div
              className={styles.contextMenu}
              style={{ left: `${contextMenu.left}%`, top: `${contextMenu.top}%` }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                onClick={() =>
                  applyContextTransform({
                    flipX: !project.layers.find((layer) => layer.id === contextMenu.ids[0])?.flipX,
                  })
                }
              >
                Flip horizontally
              </button>
              <button
                type="button"
                onClick={() =>
                  applyContextTransform({
                    flipY: !project.layers.find((layer) => layer.id === contextMenu.ids[0])?.flipY,
                  })
                }
              >
                Flip vertically
              </button>
              <button
                type="button"
                onClick={() => applyContextTransform({ rotation: 0, scale: 1, flipX: false, flipY: false })}
              >
                Reset transform
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function CanvasLayer({
  layer,
  zIndex,
  bindNode,
  onPointerDown,
  onContextMenu,
}: {
  layer: ThumbnailLayer;
  zIndex: number;
  bindNode: (node: HTMLDivElement | null) => void;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void;
}): JSX.Element {
  const className = layer.kind === 'background' ? styles.background : `${styles.layer} ${styles[layer.kind]}`;
  return (
    <div
      ref={bindNode}
      className={className}
      style={getLayerStyle(layer, zIndex)}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
    >
      {layer.kind === 'background' ? null : (
        <>
          {layer.imageDataUrl && <img src={layer.imageDataUrl} alt="" draggable={false} />}
          {layer.kind === 'text' && (
            <span style={{ color: layer.color, fontFamily: layer.fontFamily }}>{layer.text}</span>
          )}
          {layer.kind === 'arrow' && <span style={{ color: layer.color }}>{arrowCharacter(layer.arrowStyle)}</span>}
        </>
      )}
      {layer.kind === 'background' && layer.imageDataUrl ? (
        <div className={styles.backgroundImage} style={{ backgroundImage: `url(${layer.imageDataUrl})` }} />
      ) : null}
    </div>
  );
}

function GroupTransformControls({
  bounds,
  bindNode,
  onScalePointerDown,
  onRotatePointerDown,
}: {
  bounds: GroupBounds;
  bindNode: (node: HTMLDivElement | null) => void;
  onScalePointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onRotatePointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
}): JSX.Element {
  return (
    <div
      ref={bindNode}
      className={styles.groupControls}
      style={getGroupBoundsStyle(bounds)}
      aria-label="Selected layer transform controls"
    >
      <button
        data-control="handle"
        className={`${styles.scaleHandle} ${styles.topLeft}`}
        type="button"
        aria-label="Scale selection"
        onPointerDown={onScalePointerDown}
      />
      <button
        data-control="handle"
        className={`${styles.scaleHandle} ${styles.topRight}`}
        type="button"
        aria-label="Scale selection"
        onPointerDown={onScalePointerDown}
      />
      <button
        data-control="handle"
        className={`${styles.scaleHandle} ${styles.bottomLeft}`}
        type="button"
        aria-label="Scale selection"
        onPointerDown={onScalePointerDown}
      />
      <button
        data-control="handle"
        className={`${styles.scaleHandle} ${styles.bottomRight}`}
        type="button"
        aria-label="Scale selection"
        onPointerDown={onScalePointerDown}
      />
      <button
        data-control="handle"
        className={styles.rotateHandle}
        type="button"
        aria-label="Rotate selection; hold Shift to snap every 45 degrees"
        title="Drag to rotate · hold Shift to snap 45°"
        onPointerDown={onRotatePointerDown}
      >
        ↻
      </button>
    </div>
  );
}

function calculatePatches(
  active: Interaction,
  clientX: number,
  clientY: number,
  stageBounds: DOMRect,
  snapRotation: boolean
): Record<string, Partial<ThumbnailLayer>> {
  const centerX = active.bounds.x + active.bounds.width / 2;
  const centerY = active.bounds.y + active.bounds.height / 2;
  if (active.mode === 'move') {
    const deltaX = ((clientX - active.startX) / stageBounds.width) * 100;
    const deltaY = ((clientY - active.startY) / stageBounds.height) * 100;
    return Object.fromEntries(
      active.layers.map((layer) => [
        layer.id,
        { x: clamp(layer.x + deltaX, -20, 100), y: clamp(layer.y + deltaY, -20, 100) },
      ])
    );
  }
  if (active.mode === 'scale') {
    const factor = clamp(
      distanceBetween(clientX, clientY, active.centerX, active.centerY) / active.startDistance,
      0.15,
      4
    );
    return Object.fromEntries(
      active.layers.map((layer) => {
        const layerCenterX = layer.x + layer.width / 2;
        const layerCenterY = layer.y + layer.height / 2;
        const nextCenterX = centerX + (layerCenterX - centerX) * factor;
        const nextCenterY = centerY + (layerCenterY - centerY) * factor;
        return [
          layer.id,
          {
            x: nextCenterX - layer.width / 2,
            y: nextCenterY - layer.height / 2,
            scale: clamp((layer.scale ?? 1) * factor, 0.1, 4),
          },
        ];
      })
    );
  }
  let angle = normalizeAngle(angleBetween(clientX, clientY, active.centerX, active.centerY) - active.startAngle);
  if (snapRotation) angle = Math.round(angle / 45) * 45;
  const radians = (angle * Math.PI) / 180;
  return Object.fromEntries(
    active.layers.map((layer) => {
      const layerCenterX = layer.x + layer.width / 2 - centerX;
      const layerCenterY = layer.y + layer.height / 2 - centerY;
      const nextCenterX = centerX + layerCenterX * Math.cos(radians) - layerCenterY * Math.sin(radians);
      const nextCenterY = centerY + layerCenterX * Math.sin(radians) + layerCenterY * Math.cos(radians);
      return [
        layer.id,
        {
          x: nextCenterX - layer.width / 2,
          y: nextCenterY - layer.height / 2,
          rotation: normalizeAngle(layer.rotation + angle),
        },
      ];
    })
  );
}

function getGroupBounds(layers: ThumbnailLayer[]): GroupBounds {
  const bounds = layers.map((layer) => {
    const centerX = layer.x + layer.width / 2;
    const centerY = layer.y + layer.height / 2;
    const scale = Math.abs(layer.scale ?? 1);
    const radians = (layer.rotation * Math.PI) / 180;
    const halfWidth = (layer.width * scale) / 2;
    const halfHeight = (layer.height * scale) / 2;
    const extentX = Math.abs(Math.cos(radians)) * halfWidth + Math.abs(Math.sin(radians)) * halfHeight;
    const extentY = Math.abs(Math.sin(radians)) * halfWidth + Math.abs(Math.cos(radians)) * halfHeight;
    return { left: centerX - extentX, top: centerY - extentY, right: centerX + extentX, bottom: centerY + extentY };
  });
  const x = Math.min(...bounds.map((bound) => bound.left));
  const y = Math.min(...bounds.map((bound) => bound.top));
  const right = Math.max(...bounds.map((bound) => bound.right));
  const bottom = Math.max(...bounds.map((bound) => bound.bottom));
  return { x, y, width: right - x, height: bottom - y };
}
function applyLayerStyle(node: HTMLDivElement, layer: ThumbnailLayer): void {
  const scale = layer.scale ?? 1;
  node.style.left = `${layer.x}%`;
  node.style.top = `${layer.y}%`;
  node.style.width = `${layer.width}%`;
  node.style.height = `${layer.height}%`;
  node.style.transform = `rotate(${layer.rotation}deg) scale(${scale * (layer.flipX ? -1 : 1)}, ${scale * (layer.flipY ? -1 : 1)})`;
}
function applyGroupBoundsStyle(node: HTMLDivElement, bounds: GroupBounds): void {
  Object.assign(node.style, getGroupBoundsStyle(bounds));
}
function getLayerStyle(layer: ThumbnailLayer, zIndex?: number): React.CSSProperties {
  const scale = layer.scale ?? 1;
  return {
    left: `${layer.x}%`,
    top: `${layer.y}%`,
    width: `${layer.width}%`,
    height: `${layer.height}%`,
    zIndex,
    transform: `rotate(${layer.rotation}deg) scale(${scale * (layer.flipX ? -1 : 1)}, ${scale * (layer.flipY ? -1 : 1)})`,
  };
}
function getGroupBoundsStyle(bounds: GroupBounds): React.CSSProperties {
  return {
    left: `${bounds.x}%`,
    top: `${bounds.y}%`,
    width: `${bounds.width}%`,
    height: `${bounds.height}%`,
    zIndex: 200,
  };
}
function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
function distanceBetween(x: number, y: number, targetX: number, targetY: number): number {
  return Math.hypot(x - targetX, y - targetY);
}
function angleBetween(x: number, y: number, targetX: number, targetY: number): number {
  return (Math.atan2(y - targetY, x - targetX) * 180) / Math.PI;
}
function normalizeAngle(angle: number): number {
  const normalized = ((((angle + 180) % 360) + 360) % 360) - 180;
  return normalized === -180 ? 180 : normalized;
}
function arrowCharacter(style: ThumbnailLayer['arrowStyle']): string {
  return ({ curved: '↗', straight: '➜', loop: '⤴', burst: '➤' } as const)[style ?? 'curved'];
}
