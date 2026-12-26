import type { JSX } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileUp,
  FolderPlus,
  ImagePlus,
  KeyRound,
  LayoutTemplate,
  LoaderCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Type,
  Wand2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { ThumbnailLayer, ThumbnailProject } from '../../../../shared/types';
import { useThumbnailUiStore } from './model/thumbnailStore';
import { exportProjectPng, loadGoogleFont, readImageFile } from './lib/imageTools';
import { ImageStudio } from './ui/ImageStudio';
import { thumbnailImageModelLabel } from '../../../../shared/imageModels';
import { FaceStudio } from './ui/FaceStudio';
import { ProjectRail } from './ui/ProjectRail';
import { ThumbnailCanvas } from './ui/ThumbnailCanvas';
import { useJobs } from '../../shared/model/useJobs';
import styles from './ThumbnailPage.module.scss';

interface ThumbnailTemplate {
  id: string;
  title: string;
  description: string;
  text: Pick<ThumbnailLayer, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'color'>;
  subject: Pick<ThumbnailLayer, 'x' | 'y' | 'width' | 'height' | 'rotation'>;
  arrow: Pick<ThumbnailLayer, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'arrowStyle'>;
}

const templates: ThumbnailTemplate[] = [
  {
    id: 'reaction-right',
    title: 'THIS CHANGED EVERYTHING',
    description: 'Big title · subject right',
    text: { x: 6, y: 12, width: 53, height: 42, rotation: -2, color: '#ffffff' },
    subject: { x: 66, y: 8, width: 31, height: 76, rotation: 0 },
    arrow: { x: 52, y: 42, width: 22, height: 22, rotation: 8, arrowStyle: 'curved' },
  },
  {
    id: 'reaction-left',
    title: "DON'T MAKE THIS MISTAKE",
    description: 'Subject left · straight arrow',
    text: { x: 45, y: 13, width: 50, height: 37, rotation: 1, color: '#ffdd48' },
    subject: { x: 5, y: 9, width: 32, height: 75, rotation: 0 },
    arrow: { x: 35, y: 45, width: 22, height: 20, rotation: 2, arrowStyle: 'straight' },
  },
  {
    id: 'center-punch',
    title: 'WATCH THIS FIRST',
    description: 'Centered punch · burst arrow',
    text: { x: 19, y: 10, width: 62, height: 27, rotation: 0, color: '#ffffff' },
    subject: { x: 34, y: 35, width: 34, height: 63, rotation: 0 },
    arrow: { x: 66, y: 39, width: 23, height: 23, rotation: 28, arrowStyle: 'burst' },
  },
  {
    id: 'loop-callout',
    title: 'THE SECRET IS HERE',
    description: 'Loop callout · lower subject',
    text: { x: 7, y: 9, width: 56, height: 26, rotation: -1, color: '#ffdd48' },
    subject: { x: 61, y: 36, width: 34, height: 60, rotation: 0 },
    arrow: { x: 40, y: 36, width: 30, height: 28, rotation: -14, arrowStyle: 'loop' },
  },
];

const headlinePresets = ['I TRIED IT', 'NOBODY TELLS YOU THIS', 'STOP SCROLLING', 'THE REAL TRUTH', 'DO THIS NOW'];
const arrowPresets: Array<{ style: NonNullable<ThumbnailLayer['arrowStyle']>; label: string; glyph: string }> = [
  { style: 'curved', label: 'Curved', glyph: '↗' },
  { style: 'straight', label: 'Straight', glyph: '➜' },
  { style: 'loop', label: 'Loop', glyph: '⤴' },
  { style: 'burst', label: 'Burst', glyph: '➤' },
];

type ThumbnailHistoryEntry =
  | { type: 'layer'; projectId: string; layerId: string; previous: ThumbnailLayer }
  | { type: 'layers'; projectId: string; previous: ThumbnailLayer[] };

function formatHeadline(title: string): string {
  return title.replace(/\s+(?=\S+$)/, '\n');
}

export function ThumbnailPage(): JSX.Element {
  const client = useQueryClient();
  const [imageStudioOpen, setImageStudioOpen] = useState(false);
  const history = useRef(new Map<string, ThumbnailHistoryEntry[]>());
  const pendingTitles = useRef(new Map<string, Promise<string[]>>());
  const latestSave = useRef(new Map<string, ThumbnailProject>());
  const [removeBgMessage, setRemoveBgMessage] = useState<string>();
  const [installingRmbg, setInstallingRmbg] = useState(false);
  const [huggingFaceToken, setHuggingFaceToken] = useState('');
  const [rmbgInstallStartedAt, setRmbgInstallStartedAt] = useState<number>();
  const [now, setNow] = useState(() => Date.now());
  const jobs = useJobs();
  const {
    activeProjectId,
    selectedLayerId,
    selectedLayerIds,
    faceStudioOpen,
    setActiveProject,
    setSelectedLayer,
    selectLayer,
    setFaceStudioOpen,
  } = useThumbnailUiStore();
  const projectsQuery = useQuery({
    queryKey: ['thumbnail-projects'],
    queryFn: () => window.voicy.listThumbnailProjects(),
  });
  const credentialsQuery = useQuery({
    queryKey: ['thumbnail-credentials'],
    queryFn: () => window.voicy.getThumbnailCredentialsStatus(),
  });
  const save = useMutation({
    mutationFn: (project: ThumbnailProject) => window.voicy.saveThumbnailProject(project),
    onSuccess: (saved, submitted) => {
      // An earlier save can finish after a newer optimistic edit.
      if (latestSave.current.get(saved.id) !== submitted) return;
      client.setQueryData<ThumbnailProject[]>(['thumbnail-projects'], (items = []) =>
        items
          .map((item) => (item.id === saved.id ? saved : item))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
    },
    onSettled: (_, __, submitted) => {
      if (latestSave.current.get(submitted.id) === submitted) latestSave.current.delete(submitted.id);
    },
  });
  const create = useMutation({
    mutationFn: () => window.voicy.createThumbnailProject(),
    onSuccess: (project) => {
      client.setQueryData<ThumbnailProject[]>(['thumbnail-projects'], (items = []) => [project, ...items]);
      setActiveProject(project.id);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => {
      pendingTitles.current.delete(id);
      latestSave.current.delete(id);
      return window.voicy.deleteThumbnailProject(id);
    },
    onSuccess: (_, id) => {
      const next = (client.getQueryData<ThumbnailProject[]>(['thumbnail-projects']) ?? []).filter(
        (project) => project.id !== id
      );
      client.setQueryData(['thumbnail-projects'], next);
      if (activeProjectId === id) setActiveProject(next[0]?.id);
    },
  });
  const projects = projectsQuery.data ?? [];
  useEffect(() => {
    if (!projectsQuery.isLoading && projects.length === 0 && !create.isPending) void create.mutateAsync();
  }, [create, projects.length, projectsQuery.isLoading]);
  const project = projects.find((item) => item.id === activeProjectId) ?? projects[0];
  const selectedLayer = project?.layers.find((layer) => layer.id === selectedLayerId);
  const rmbgInstallJob = jobs.find(
    (job) =>
      job.feature === 'thumbnail' &&
      job.operation === 'install-rmbg-2.0' &&
      (job.state === 'queued' || job.state === 'running')
  );
  const rmbgElapsedSeconds = rmbgInstallStartedAt ? Math.floor((now - rmbgInstallStartedAt) / 1000) : 0;
  const rmbgElapsed = `${Math.floor(rmbgElapsedSeconds / 60)}:${String(rmbgElapsedSeconds % 60).padStart(2, '0')}`;
  useEffect(() => {
    if (!installingRmbg) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [installingRmbg]);
  const update = (next: ThumbnailProject): void => {
    latestSave.current.set(next.id, next);
    client.setQueryData<ThumbnailProject[]>(['thumbnail-projects'], (items = []) =>
      items.map((item) => (item.id === next.id ? next : item))
    );
    void save.mutateAsync(next);
  };
  const remember = (entry: ThumbnailHistoryEntry): void => {
    const entries = history.current.get(entry.projectId) ?? [];
    history.current.set(entry.projectId, [...entries.slice(-49), entry]);
  };
  const updateLayer = (layerId: string, patch: Partial<ThumbnailLayer>): void => {
    if (!project) return;
    update({
      ...project,
      layers: project.layers.map((layer) => (layer.id === layerId ? { ...layer, ...patch } : layer)),
    });
  };
  const commitLayerPatches = (patches: Record<string, Partial<ThumbnailLayer>>): void => {
    if (!project || !Object.keys(patches).length) return;
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    update({
      ...project,
      layers: project.layers.map((layer) => (patches[layer.id] ? { ...layer, ...patches[layer.id] } : layer)),
    });
  };
  const commitLayerTransform = (layerId: string, patch: Partial<ThumbnailLayer>): void => {
    if (project?.layers.some((item) => item.id === layerId)) commitLayerPatches({ [layerId]: patch });
  };
  const toggleLayer = (layerId: string): void => {
    if (!project) return;
    const layer = project.layers.find((item) => item.id === layerId);
    if (layer) commitLayerTransform(layerId, { visible: !layer.visible });
  };
  const moveLayerInStack = (layerId: string, direction: 'forward' | 'backward'): void => {
    if (!project) return;
    const currentIndex = project.layers.findIndex((layer) => layer.id === layerId);
    const nextIndex = currentIndex + (direction === 'forward' ? 1 : -1);
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= project.layers.length) return;
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    const layers = [...project.layers];
    [layers[currentIndex], layers[nextIndex]] = [layers[nextIndex], layers[currentIndex]];
    update({ ...project, layers });
  };
  const moveSelectedLayersInStack = (direction: 'forward' | 'backward'): void => {
    if (!project) return;
    const selection = new Set(selectedLayerIds);
    if (!selection.size) return;
    const layers = [...project.layers];
    if (direction === 'forward') {
      for (let index = layers.length - 2; index >= 0; index -= 1)
        if (selection.has(layers[index].id) && !selection.has(layers[index + 1].id))
          [layers[index], layers[index + 1]] = [layers[index + 1], layers[index]];
    } else {
      for (let index = 1; index < layers.length; index += 1)
        if (selection.has(layers[index].id) && !selection.has(layers[index - 1].id))
          [layers[index], layers[index - 1]] = [layers[index - 1], layers[index]];
    }
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    update({ ...project, layers });
  };
  const reorderLayer = (sourceId: string, targetId: string, placeAfter: boolean): void => {
    if (!project || sourceId === targetId) return;
    const visualLayers = project.layers.slice().reverse();
    const sourceIndex = visualLayers.findIndex((layer) => layer.id === sourceId);
    if (sourceIndex < 0) return;
    const [moved] = visualLayers.splice(sourceIndex, 1);
    const targetIndex = visualLayers.findIndex((layer) => layer.id === targetId);
    if (targetIndex < 0 || !moved) return;
    visualLayers.splice(targetIndex + (placeAfter ? 1 : 0), 0, moved);
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    update({ ...project, layers: visualLayers.reverse() });
  };
  useEffect(() => {
    if (!project) return;
    const rows = Array.from(document.querySelectorAll<HTMLElement>(`.${styles.layers} > .${styles.layerRow}`));
    const dragState: { sourceId?: string } = {};
    const clearDragState = (): void => {
      dragState.sourceId = undefined;
      rows.forEach((row) => row.classList.remove(styles.dragging, styles.dragOverLayer));
    };
    const listeners = rows.map((row, visualIndex) => {
      const layer = project.layers[project.layers.length - visualIndex - 1];
      if (!layer) return undefined;
      row.dataset.layerId = layer.id;
      row.draggable = true;
      row.querySelectorAll('button').forEach((button) => {
        button.draggable = false;
      });
      const onDragStart = (event: globalThis.DragEvent): void => {
        dragState.sourceId = layer.id;
        event.dataTransfer?.setData('text/plain', layer.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        row.classList.add(styles.dragging);
      };
      const onDragOver = (event: globalThis.DragEvent): void => {
        if (!dragState.sourceId || dragState.sourceId === layer.id) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        row.classList.add(styles.dragOverLayer);
      };
      const onDragLeave = (): void => row.classList.remove(styles.dragOverLayer);
      const onDrop = (event: globalThis.DragEvent): void => {
        event.preventDefault();
        const sourceId = event.dataTransfer?.getData('text/plain') || dragState.sourceId;
        if (sourceId) {
          const bounds = row.getBoundingClientRect();
          reorderLayer(sourceId, layer.id, event.clientY > bounds.top + bounds.height / 2);
        }
        clearDragState();
      };
      const onDragEnd = (): void => clearDragState();
      row.addEventListener('dragstart', onDragStart);
      row.addEventListener('dragover', onDragOver);
      row.addEventListener('dragleave', onDragLeave);
      row.addEventListener('drop', onDrop);
      row.addEventListener('dragend', onDragEnd);
      return { row, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd };
    });
    return () => {
      listeners.forEach((listener) => {
        if (!listener) return;
        listener.row.removeEventListener('dragstart', listener.onDragStart);
        listener.row.removeEventListener('dragover', listener.onDragOver);
        listener.row.removeEventListener('dragleave', listener.onDragLeave);
        listener.row.removeEventListener('drop', listener.onDrop);
        listener.row.removeEventListener('dragend', listener.onDragEnd);
      });
    };
  }, [project, reorderLayer]);
  const centerSelectedLayers = (): void => {
    if (!project) return;
    const layers = project.layers.filter((layer) => selectedLayerIds.includes(layer.id));
    if (!layers.length) return;
    const minX = Math.min(...layers.map((layer) => layer.x));
    const minY = Math.min(...layers.map((layer) => layer.y));
    const maxX = Math.max(...layers.map((layer) => layer.x + layer.width));
    const maxY = Math.max(...layers.map((layer) => layer.y + layer.height));
    const deltaX = 50 - (minX + maxX) / 2;
    const deltaY = 50 - (minY + maxY) / 2;
    commitLayerPatches(
      Object.fromEntries(layers.map((layer) => [layer.id, { x: layer.x + deltaX, y: layer.y + deltaY }]))
    );
  };
  const undo = (): void => {
    if (!project) return;
    const entries = history.current.get(project.id) ?? [];
    const entry = entries.at(-1);
    if (!entry) return;
    history.current.set(project.id, entries.slice(0, -1));
    if (entry.type === 'layer')
      update({
        ...project,
        layers: project.layers.map((layer) => (layer.id === entry.layerId ? entry.previous : layer)),
      });
    else update({ ...project, layers: entry.previous });
  };
  const handleUndoShortcut = (event: React.KeyboardEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement;
    if (target.matches("input, textarea, select, [contenteditable='true']")) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      centerSelectedLayers();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo();
      return;
    }
    if (event.key === ']') {
      event.preventDefault();
      moveSelectedLayersInStack('forward');
    }
    if (event.key === '[') {
      event.preventDefault();
      moveSelectedLayersInStack('backward');
    }
  };
  const addImages = async (event: ChangeEvent<HTMLInputElement>, asBackground = false): Promise<void> => {
    if (!project) return;
    const files = Array.from(event.target.files ?? []);
    let images: string[];
    try {
      images = await Promise.all(files.map(readImageFile));
    } catch (error) {
      setRemoveBgMessage(error instanceof Error ? error.message : 'Could not load the image.');
      event.target.value = '';
      return;
    }
    setRemoveBgMessage(undefined);
    const layers = images.map((imageDataUrl, index): ThumbnailLayer =>
      asBackground && index === 0
        ? {
            id: crypto.randomUUID(),
            kind: 'background',
            name: 'Uploaded background',
            visible: true,
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            rotation: 0,
            imageDataUrl,
          }
        : {
            id: crypto.randomUUID(),
            kind: 'image',
            name: files[index].name,
            visible: true,
            x: 16 + index * 6,
            y: 16 + index * 4,
            width: 32,
            height: 55,
            rotation: 0,
            imageDataUrl,
          }
    );
    update({ ...project, layers: [...project.layers, ...layers] });
    setSelectedLayer(layers[0]?.id);
    event.target.value = '';
  };
  const ingestScript = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (!project || !file) return;
    update({ ...project, script: await file.text() });
    event.target.value = '';
  };
  const generateTitles = async (): Promise<void> => {
    if (!project?.script.trim()) return;
    const request = window.voicy.generateThumbnailTitles(project.script, project.titleProvider ?? 'local');
    pendingTitles.current.set(project.id, request);
    try {
      const titles = await request;
      if (pendingTitles.current.get(project.id) !== request) return;
      const current = client
        .getQueryData<ThumbnailProject[]>(['thumbnail-projects'])
        ?.find((item) => item.id === project.id);
      if (!current || current.script !== project.script || current.titleProvider !== project.titleProvider) return;
      update({ ...current, titles });
    } finally {
      if (pendingTitles.current.get(project.id) === request) pendingTitles.current.delete(project.id);
    }
  };
  const applyTitle = (title: string): void => {
    if (!project) return;
    const textLayer = project.layers.find((layer) => layer.kind === 'text');
    const next = {
      ...project,
      selectedTitle: title,
      layers: textLayer
        ? project.layers.map((layer) =>
            layer.id === textLayer.id ? { ...layer, text: title.replace(/\s+(?=\S+$)/, '\n') } : layer
          )
        : project.layers,
    };
    update(next);
  };
  const applyTemplate = (template: ThumbnailTemplate): void => {
    if (!project) return;
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    const textLayer = project.layers.find((layer) => layer.kind === 'text');
    const arrowLayer = project.layers.find((layer) => layer.kind === 'arrow');
    const subjectLayer = project.layers.find((layer) => layer.kind === 'face' || layer.kind === 'image');
    const text = textLayer ?? {
      id: crypto.randomUUID(),
      kind: 'text' as const,
      name: 'Template headline',
      visible: true,
      ...template.text,
      text: '',
      fontFamily: 'Montserrat',
    };
    const arrow = arrowLayer ?? {
      id: crypto.randomUUID(),
      kind: 'arrow' as const,
      name: 'Template arrow',
      visible: true,
      ...template.arrow,
      color: '#ff664f',
    };
    const layers = project.layers.map((layer) => {
      if (layer.id === text.id)
        return { ...layer, ...template.text, text: formatHeadline(template.title), visible: true };
      if (layer.id === arrow.id) return { ...layer, ...template.arrow, visible: true };
      if (layer.id === subjectLayer?.id) return { ...layer, ...template.subject };
      return layer;
    });
    if (!textLayer) layers.push({ ...text, text: formatHeadline(template.title) });
    if (!arrowLayer) layers.push(arrow);
    update({ ...project, selectedTitle: template.title, layers });
    setSelectedLayer(text.id);
  };
  const addArrow = (style: NonNullable<ThumbnailLayer['arrowStyle']>): void => {
    if (!project) return;
    remember({ type: 'layers', projectId: project.id, previous: project.layers });
    const layer: ThumbnailLayer = {
      id: crypto.randomUUID(),
      kind: 'arrow',
      name: `${style[0].toUpperCase()}${style.slice(1)} arrow`,
      visible: true,
      x: 58,
      y: 32,
      width: 22,
      height: 22,
      rotation: 0,
      arrowStyle: style,
      color: '#ff664f',
    };
    update({ ...project, layers: [...project.layers, layer] });
    setSelectedLayer(layer.id);
  };
  const removeBackground = async (): Promise<void> => {
    if (!selectedLayer?.imageDataUrl) return;
    setRemoveBgMessage('RMBG 2.0 is separating the subject locally…');
    try {
      const imageDataUrl = await window.voicy.removeThumbnailBackground(selectedLayer.imageDataUrl);
      commitLayerTransform(selectedLayer.id, { imageDataUrl });
      setRemoveBgMessage('Background removed with RMBG 2.0.');
    } catch (error) {
      setRemoveBgMessage(error instanceof Error ? error.message : 'Could not remove this background.');
    }
  };
  const installRmbg = async (): Promise<void> => {
    if (
      !window.confirm(
        'Install RMBG 2.0 Python dependencies into the Python environment configured in Settings → Chat TTS? This may download several GB.'
      )
    )
      return;
    setInstallingRmbg(true);
    setRmbgInstallStartedAt(Date.now());
    setNow(Date.now());
    setRemoveBgMessage('Starting RMBG 2.0 setup…');
    try {
      await window.voicy.installThumbnailRmbg();
      setRemoveBgMessage('RMBG 2.0 dependencies installed. Try Remove BG again.');
    } catch (error) {
      setRemoveBgMessage(error instanceof Error ? error.message : 'Could not install RMBG 2.0 dependencies.');
    } finally {
      setInstallingRmbg(false);
      setRmbgInstallStartedAt(undefined);
    }
  };
  const saveHuggingFaceToken = async (): Promise<void> => {
    try {
      await window.voicy.saveThumbnailHuggingFaceToken(huggingFaceToken);
      setHuggingFaceToken('');
      await credentialsQuery.refetch();
      setRemoveBgMessage('Hugging Face access token saved securely. Try Remove BG again.');
    } catch (error) {
      setRemoveBgMessage(error instanceof Error ? error.message : 'Could not save the Hugging Face token.');
    }
  };
  const exportPng = async (copy = false): Promise<void> => {
    if (!project) return;
    const blob = await exportProjectPng(project);
    if (copy && 'ClipboardItem' in window) await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    else {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${project.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'thumbnail'}.png`;
      anchor.click();
      URL.revokeObjectURL(url);
    }
  };
  if (projectsQuery.isLoading)
    return (
      <main className={styles.loading}>
        <LoaderCircle className={styles.spin} size={22} /> Preparing your local thumbnail studio…
      </main>
    );
  if (!project) return <main className={styles.loading}>Creating your first thumbnail project…</main>;
  return (
    <main className={styles.shell} onKeyDown={handleUndoShortcut}>
      <ProjectRail
        projects={projects}
        activeId={project.id}
        onCreate={() => void create.mutateAsync()}
        onSelect={setActiveProject}
        onDelete={(id) => void remove.mutateAsync(id)}
      />
      <section className={styles.main}>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>Project</span>
            <input
              className={styles.projectName}
              value={project.name}
              onChange={(event) => update({ ...project, name: event.target.value })}
              aria-label="Project name"
            />
          </div>
          <div className={styles.headerActions}>
            <button type="button" onClick={() => void exportPng(true)} title="Copy PNG to clipboard">
              <Copy size={17} /> Copy PNG
            </button>
            <button className={styles.export} type="button" onClick={() => void exportPng()}>
              <Download size={17} /> Export PNG
            </button>
          </div>
        </header>
        <ThumbnailCanvas
          project={project}
          selectedLayerIds={selectedLayerIds}
          onSelectLayer={selectLayer}
          onCommitLayerPatches={commitLayerPatches}
        />
        <section className={styles.templates}>
          <div className={styles.sectionTitle}>
            <LayoutTemplate size={17} />
            <div>
              <h2>Layouts</h2>
            </div>
          </div>
          <div className={styles.templateList}>
            {templates.map((template, index) => (
              <button
                key={template.id}
                type="button"
                title={template.description}
                data-template={index}
                onClick={() => applyTemplate(template)}
              >
                <strong>{template.title}</strong>
                <small>{template.description}</small>
              </button>
            ))}
          </div>
          <div className={styles.presetShelf}>
            <span>Headline ideas</span>
            {headlinePresets.map((title) => (
              <button key={title} type="button" onClick={() => applyTitle(title)}>
                {title}
              </button>
            ))}
          </div>
          <div className={styles.presetShelf}>
            <span>Arrows</span>
            {arrowPresets.map((arrow) => (
              <button
                key={arrow.style}
                type="button"
                onClick={() => addArrow(arrow.style)}
                title={`Add ${arrow.label.toLowerCase()} arrow`}
              >
                <b>{arrow.glyph}</b>
                {arrow.label}
              </button>
            ))}
          </div>
        </section>
        <section className={styles.assetBar}>
          <button type="button" onClick={() => setImageStudioOpen(true)}>
            <Sparkles size={18} />
            <span>Generate image</span>
            <small>Choose a local model</small>
          </button>
          <label>
            <FolderPlus size={18} />
            <span>Upload assets</span>
            <small>Drop multiple images</small>
            <input
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => void addImages(event)}
            />
          </label>
          <label>
            <ImagePlus size={18} />
            <span>Background</span>
            <small>Set the scene</small>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => void addImages(event, true)}
            />
          </label>
          <button type="button" onClick={() => setFaceStudioOpen(true)}>
            <Sparkles size={18} />
            <span>Face studio</span>
            <small>Make your reactions</small>
          </button>
          <button
            type="button"
            onClick={() =>
              update({
                ...project,
                layers: [
                  ...project.layers,
                  {
                    id: crypto.randomUUID(),
                    kind: 'text',
                    name: 'New title',
                    visible: true,
                    x: 12,
                    y: 58,
                    width: 54,
                    height: 18,
                    rotation: 0,
                    text: 'YOUR TITLE',
                    color: '#ffffff',
                  },
                ],
              })
            }
          >
            <Type size={18} />
            <span>Add headline</span>
            <small>Bold and quick</small>
          </button>
        </section>
      </section>
      <aside className={styles.inspector}>
        <section>
          <div className={styles.sectionTitle}>
            <h2>Sizes</h2>
          </div>
          <div className={styles.sizeGrid}>
            {[
              [1280, 720],
              [1920, 1080],
            ].map(([width, height]) => (
              <button
                key={width}
                className={project.width === width && project.height === height ? styles.activeSize : ''}
                type="button"
                onClick={() => update({ ...project, width, height })}
              >
                {width} × {height}
              </button>
            ))}
            <button className={project.width !== 1280 && project.width !== 1920 ? styles.activeSize : ''} type="button">
              Custom
            </button>
          </div>
          <div className={styles.customSize}>
            <input
              type="number"
              value={project.width}
              onChange={(event) => update({ ...project, width: Math.max(64, Number(event.target.value) || 64) })}
            />
            <span>×</span>
            <input
              type="number"
              value={project.height}
              onChange={(event) => update({ ...project, height: Math.max(64, Number(event.target.value) || 64) })}
            />
          </div>
        </section>
        <section>
          <div className={styles.sectionTitle}>
            <Wand2 size={17} />
            <h2>Script to titles</h2>
          </div>
          <div className={styles.titleTools}>
            <select
              value={project.titleProvider ?? 'local'}
              onChange={(event) => update({ ...project, titleProvider: event.target.value as 'local' | 'lm-studio' })}
            >
              <option value="local">Local quick titles</option>
              <option value="lm-studio">LM Studio model</option>
            </select>
            <label title="Import a text script">
              <FileUp size={16} /> Import .txt
              <input type="file" accept="text/plain,.txt" onChange={(event) => void ingestScript(event)} />
            </label>
          </div>
          <textarea
            value={project.script}
            onChange={(event) => update({ ...project, script: event.target.value })}
            placeholder="Paste or import a script…"
          />
          {project.titleProvider === 'lm-studio' && (
            <p className={styles.providerHint}>Uses the model and local server configured in Settings → Summaries.</p>
          )}
          <button
            className={styles.generateTitles}
            type="button"
            onClick={() => void generateTitles()}
            disabled={!project.script.trim()}
          >
            <Wand2 size={16} /> Generate 10
          </button>
          <div className={styles.titleList}>
            {project.titles.map((title, index) => (
              <button
                key={title}
                className={project.selectedTitle === title ? styles.selectedTitle : ''}
                type="button"
                onClick={() => applyTitle(title)}
              >
                <span>{index + 1}</span>
                {title}
              </button>
            ))}
          </div>
        </section>
        <section>
          <div className={styles.sectionTitle}>
            <div>
              <h2>Layers</h2>
              <small className={styles.layerHint}>Top of the list sits in front.</small>
            </div>
            <div className={styles.layerHeaderActions}>
              <button
                className={styles.miniButton}
                type="button"
                onClick={() => void installRmbg()}
                disabled={installingRmbg}
              >
                {installingRmbg ? `Installing ${rmbgElapsed}` : 'Install RMBG'}
              </button>
              <button
                className={styles.miniButton}
                type="button"
                onClick={() => void removeBackground()}
                disabled={!selectedLayer?.imageDataUrl || installingRmbg}
              >
                Remove BG
              </button>
            </div>
          </div>
          {!credentialsQuery.data?.hasHuggingFaceToken && (
            <div className={styles.rmbgAccess}>
              <strong>First-time RMBG access</strong>
              <p>
                <a href="https://huggingface.co/briaai/RMBG-2.0" target="_blank" rel="noreferrer">
                  Open the model page
                </a>
                , sign in, accept its non-commercial terms, then paste a Hugging Face <em>read</em> token here.
              </p>
              <div>
                <input
                  type="password"
                  value={huggingFaceToken}
                  onChange={(event) => setHuggingFaceToken(event.target.value)}
                  placeholder="hf_…"
                  autoComplete="off"
                />
                <button type="button" onClick={() => void saveHuggingFaceToken()} disabled={!huggingFaceToken.trim()}>
                  Save token
                </button>
              </div>
            </div>
          )}
          {removeBgMessage && <p className={styles.removeBgMessage}>{removeBgMessage}</p>}
          {installingRmbg && (
            <p className={styles.rmbgNotice} role="status">
              {rmbgInstallJob?.status ?? 'Waiting for the Python installer…'} Elapsed: {rmbgElapsed}. The button will
              become available when setup finishes or reports an error.
            </p>
          )}
          <p className={styles.rmbgNotice}>
            RMBG 2.0 runs locally with CUDA when available. It is licensed for non-commercial use unless you obtain a
            BRIA commercial license.
          </p>
          <div className={styles.layers}>
            {project.layers
              .slice()
              .reverse()
              .map((layer, visualIndex) => {
                const stackIndex = project.layers.length - visualIndex - 1;
                const canMoveForward = stackIndex < project.layers.length - 1;
                const canMoveBackward = stackIndex > 0;
                return (
                  <div
                    key={layer.id}
                    className={`${styles.layerRow} ${selectedLayerIds.includes(layer.id) ? styles.selectedLayer : ''}`}
                  >
                    <button
                      className={styles.layerSelect}
                      type="button"
                      onClick={(event) => selectLayer(layer.id, event.shiftKey)}
                    >
                      <span className={styles.layerIcon}>
                        {layer.kind === 'text' ? 'T' : layer.kind === 'arrow' ? '↗' : '◈'}
                      </span>
                      <span>
                        <strong>{layer.name}</strong>
                        {layer.generation && <small>{thumbnailImageModelLabel(layer.generation.model)}</small>}
                        <small>
                          Layer {project.layers.length - stackIndex} · {layer.visible ? 'Visible' : 'Hidden'}
                        </small>
                      </span>
                    </button>
                    <div className={styles.layerActions}>
                      <button
                        type="button"
                        className={styles.visibility}
                        onClick={() => toggleLayer(layer.id)}
                        title={layer.visible ? 'Hide layer' : 'Show layer'}
                      >
                        {layer.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => moveLayerInStack(layer.id, 'forward')}
                        disabled={!canMoveForward}
                        title="Bring forward"
                      >
                        <ChevronUp size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveLayerInStack(layer.id, 'backward')}
                        disabled={!canMoveBackward}
                        title="Send backward"
                      >
                        <ChevronDown size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
          {selectedLayer && (
            <>
              <div className={styles.layerEditor}>
                <label>
                  X
                  <input
                    type="number"
                    value={Math.round(selectedLayer.x)}
                    onChange={(event) => updateLayer(selectedLayer.id, { x: Number(event.target.value) })}
                  />
                </label>
                <label>
                  Y
                  <input
                    type="number"
                    value={Math.round(selectedLayer.y)}
                    onChange={(event) => updateLayer(selectedLayer.id, { y: Number(event.target.value) })}
                  />
                </label>
                <button
                  type="button"
                  title="Remove layer"
                  onClick={() => {
                    remember({ type: 'layers', projectId: project.id, previous: project.layers });
                    update({ ...project, layers: project.layers.filter((layer) => layer.id !== selectedLayer.id) });
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {selectedLayer.kind === 'text' && (
                <div className={styles.fontEditor}>
                  <label>
                    Font
                    <select
                      value={selectedLayer.fontFamily ?? 'Montserrat'}
                      onChange={(event) => updateLayer(selectedLayer.id, { fontFamily: event.target.value })}
                    >
                      <option>Montserrat</option>
                      <option>Impact</option>
                      <option>Arial Black</option>
                      <option>Segoe UI</option>
                    </select>
                  </label>
                  <label>
                    Google Fonts URL
                    <input
                      placeholder="Paste a Google Fonts URL"
                      onBlur={(event) => {
                        const family = loadGoogleFont(event.target.value);
                        if (family) updateLayer(selectedLayer.id, { fontFamily: family });
                      }}
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </section>
        <section className={styles.credentials}>
          <div>
            <KeyRound size={16} />
            <span>
              {credentialsQuery.data?.hasOpenAiKey ? 'OpenAI key secured' : 'Local models · API key optional'}
            </span>
          </div>
          <button type="button" onClick={() => setFaceStudioOpen(true)}>
            Manage
          </button>
        </section>
      </aside>
      {imageStudioOpen && (
        <ImageStudio
          model={project.imageModel === 'qwen-image-2.1-int8' ? 'qwen-image-2.1-int8' : 'minimax-h3-image-int8'}
          onModelChange={(imageModel) => update({ ...project, imageModel })}
          onClose={() => setImageStudioOpen(false)}
          onGenerated={(layer) => {
            update({ ...project, layers: [...project.layers, layer] });
            setSelectedLayer(layer.id);
            setImageStudioOpen(false);
          }}
        />
      )}
      {faceStudioOpen && (
        <FaceStudio
          model={project.imageModel ?? 'minimax-h3-image-int8'}
          onModelChange={(imageModel) => update({ ...project, imageModel })}
          hasApiKey={Boolean(credentialsQuery.data?.hasOpenAiKey)}
          onClose={() => setFaceStudioOpen(false)}
          onSaveKey={async (key) => {
            await window.voicy.saveThumbnailOpenAiKey(key);
            await credentialsQuery.refetch();
          }}
          onGenerated={(layers) => {
            update({ ...project, layers: [...project.layers, ...layers] });
            setSelectedLayer(layers[0]?.id);
            setFaceStudioOpen(false);
          }}
        />
      )}
    </main>
  );
}
