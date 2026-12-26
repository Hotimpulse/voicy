import type { JSX } from 'react';
import {
  Bot,
  Check,
  Clipboard,
  Edit3,
  Eye,
  FileText,
  FolderOpen,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppConfig, LmStudioModel, RecordingTextFile } from '../../../../shared/types';

export function SummariesPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [models, setModels] = useState<LmStudioModel[]>([]);
  const [files, setFiles] = useState<RecordingTextFile[]>([]);
  const [fileText, setFileText] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [viewerTitle, setViewerTitle] = useState('');
  const [viewerText, setViewerText] = useState('');
  const [draft, setDraft] = useState<string>();
  const editing = draft !== undefined;
  const [renameId, setRenameId] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const renameDialog = useRef<HTMLDialogElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('Ready');
  const transcriptViewport = useRef<HTMLDivElement>(null);

  const refreshFiles = useCallback(async (): Promise<RecordingTextFile[]> => {
    const nextFiles = await window.voicy.listAllRecordings();
    const entries = await Promise.all(
      nextFiles.map(async (file) => [file.id, await window.voicy.readRecording(file.id)] as const)
    );
    setFiles(nextFiles);
    setFileText(Object.fromEntries(entries));
    return nextFiles;
  }, []);

  const filteredFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return files;
    return files.filter((file) => {
      const text = fileText[file.id] ?? '';
      return file.name.toLowerCase().includes(query) || text.toLowerCase().includes(query);
    });
  }, [files, fileText, search]);
  const transcriptVirtualizer = useVirtualizer({
    count: filteredFiles.length,
    getScrollElement: () => transcriptViewport.current,
    estimateSize: () => 66,
    overscan: 5,
  });

  useEffect(() => {
    if (!window.voicy) return;
    void Promise.all([window.voicy.getConfig(), refreshFiles()]).then(([nextConfig]) => {
      setConfig(nextConfig);
      void refreshModels();
    });
  }, [refreshFiles]);

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    setConfig(await window.voicy.patchConfig({ key: 'summaries', value: next.summaries }));
  };

  const refreshModels = async (): Promise<void> => {
    try {
      const nextModels = await window.voicy.listSummaryModels();
      setModels(nextModels);
      setMessage(nextModels.length ? 'LM Studio connected' : 'No LM Studio models found');
    } catch (error) {
      setModels([]);
      setMessage(error instanceof Error ? error.message : 'Could not reach LM Studio');
    }
  };

  const viewFile = async (id: string, edit = false): Promise<void> => {
    const text = await window.voicy.readRecording(id);
    setSelectedId(id);
    setViewerTitle(id);
    setViewerText(text);
    setDraft(edit ? text : undefined);
  };

  const generateSummary = async (id: string): Promise<void> => {
    setBusyId(id);
    setMessage('Summarizing');
    try {
      const result = await window.voicy.generateSummary(id);
      await refreshFiles();
      setSelectedId(result.file.id);
      setViewerTitle(result.file.name);
      setViewerText(result.text);
      setDraft(undefined);
      setMessage('Summary saved');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Summary failed');
    } finally {
      setBusyId('');
    }
  };

  const copyFile = async (id: string): Promise<void> => {
    await window.voicy.copyRecording(id);
    setMessage('Copied to clipboard');
  };

  const saveFile = async (): Promise<void> => {
    if (!selectedId || draft === undefined) return;
    const file = await window.voicy.writeRecording(selectedId, draft);
    await refreshFiles();
    setViewerTitle(file.name);
    setViewerText(draft);
    setDraft(undefined);
    setMessage('File saved');
  };

  const openRename = (id: string): void => {
    const input = renameInput.current;
    if (!input) return;
    setRenameId(id);
    setRenameError('');
    input.value = id;
    renameDialog.current?.showModal();
    input.focus();
    input.setSelectionRange(0, id.length - 4);
  };

  const renameFile = async (): Promise<void> => {
    const nextName = renameInput.current?.value.trim();
    if (!nextName || renaming) return;
    setRenaming(true);
    try {
      const file = await window.voicy.renameRecording(renameId, nextName);
      if (selectedId === renameId) {
        setSelectedId(file.id);
        setViewerTitle(file.name);
      } else if (
        file.summaryId &&
        !isSummaryFile(renameId) &&
        selectedId === renameId.replace(/\.txt$/i, '_summary.txt')
      ) {
        setSelectedId(file.summaryId);
        setViewerTitle(file.summaryId);
      }
      renameDialog.current?.close();
      await refreshFiles();
      setMessage('File renamed');
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Rename failed';
      if (renameDialog.current?.open) setRenameError(reason);
      else setMessage(reason);
    } finally {
      setRenaming(false);
    }
  };

  const deleteFile = async (id: string): Promise<void> => {
    const fileType = isSummaryFile(id) ? 'summary' : 'transcript and its summary';
    if (!window.confirm(`Delete ${fileType} "${id}"?`)) return;
    await window.voicy.deleteRecording(id);
    await refreshFiles();
    if (selectedId === id || (!isSummaryFile(id) && selectedId === id.replace(/\.txt$/i, '_summary.txt'))) {
      setSelectedId('');
      setViewerTitle('');
      setViewerText('');
      setDraft(undefined);
    }
    setMessage('File deleted');
  };

  if (!config) {
    return (
      <main className="settings-shell">
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading summaries</h2>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="settings-shell">
      <header className="settings-header">
        <div>
          <h1>Summaries</h1>
        </div>
      </header>

      <dialog
        className="panel rename-dialog"
        ref={renameDialog}
        aria-labelledby="rename-title"
        onCancel={(event) => {
          if (renaming) event.preventDefault();
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void renameFile();
          }}
        >
          <h2 id="rename-title" className="panel-title">
            Rename file
          </h2>
          <label>
            New file name
            <input ref={renameInput} aria-label="New file name" required pattern=".*\S.*" disabled={renaming} />
          </label>
          {renameError && <p role="alert">{renameError}</p>}
          <div className="rename-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={renaming}
              onClick={() => renameDialog.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="primary-button" disabled={renaming}>
              Rename
            </button>
          </div>
        </form>
      </dialog>
      <section className="summary-layout">
        <div className="summary-main">
          <section className="panel">
            <div className="panel-title">
              <Bot size={18} />
              <h2>LM Studio</h2>
            </div>
            <label>
              Local server
              <input
                value={config.summaries.lmStudioBaseUrl}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    summaries: { ...config.summaries, lmStudioBaseUrl: event.target.value },
                  })
                }
              />
            </label>
            <label>
              Summary model
              <select
                value={config.summaries.model}
                onChange={(event) =>
                  void updateConfig({ ...config, summaries: { ...config.summaries, model: event.target.value } })
                }
              >
                <option value="">Choose a loaded LM Studio model</option>
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.id}
                  </option>
                ))}
              </select>
            </label>
            <button className="secondary-button" type="button" onClick={() => void refreshModels()}>
              <RefreshCw size={17} />
              <span>Refresh models</span>
            </button>
            <div className="saved-row">
              <Bot size={16} />
              <span>{message}</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-title">
              <FileText size={18} />
              <h2>Transcript Library</h2>
            </div>
            <label>
              Search files
              <div className="inline-field">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search names and transcript text"
                />
                <button type="button" className="icon-button" title="Search">
                  <Search size={17} />
                </button>
              </div>
            </label>
            <button
              className="secondary-button"
              type="button"
              onClick={() => void window.voicy.revealRecordingsFolder()}
            >
              <FolderOpen size={17} />
              <span>Open recordings folder</span>
            </button>
            <div className="recording-list virtual-list" ref={transcriptViewport}>
              {filteredFiles.length ? (
                <div className="virtual-list-canvas" style={{ height: transcriptVirtualizer.getTotalSize() }}>
                  {transcriptVirtualizer.getVirtualItems().map((virtualRow) => {
                    const recording = filteredFiles[virtualRow.index];
                    return (
                      <div
                        className="virtual-list-row"
                        data-index={virtualRow.index}
                        ref={transcriptVirtualizer.measureElement}
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                        key={recording.id}
                      >
                        <div className={`summary-row ${selectedId === recording.id ? 'selected' : ''}`}>
                          <div>
                            <strong>{recording.name}</strong>
                            <span>
                              {isSummaryFile(recording.id) ? 'Summary' : 'Transcript'} ·{' '}
                              {new Date(recording.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <button
                            className="icon-button"
                            type="button"
                            onClick={() => void viewFile(recording.id)}
                            title="View file"
                          >
                            <Eye size={17} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            onClick={() => void viewFile(recording.id, true)}
                            title="Edit file"
                          >
                            <Edit3 size={17} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            onClick={() => void copyFile(recording.id)}
                            title="Copy file"
                          >
                            <Clipboard size={17} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            onClick={() => void window.voicy.showInFolder(recording.path)}
                            title="Show in folder"
                          >
                            <FolderOpen size={17} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            onClick={() => openRename(recording.id)}
                            title="Rename file"
                          >
                            <FileText size={17} />
                          </button>
                          <button
                            className="icon-button danger-button"
                            type="button"
                            onClick={() => void deleteFile(recording.id)}
                            title="Delete file"
                          >
                            <Trash2 size={17} />
                          </button>
                          {!isSummaryFile(recording.id) ? (
                            <button
                              className="icon-button"
                              type="button"
                              onClick={() => void generateSummary(recording.id)}
                              disabled={busyId === recording.id}
                              title="Generate summary"
                            >
                              {busyId === recording.id ? <RefreshCw size={17} /> : <Wand2 size={17} />}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-recordings">
                  <FileText size={18} />
                  <span>{search ? 'No matching files.' : 'No transcript files yet.'}</span>
                </div>
              )}
            </div>
          </section>
        </div>

        <aside className="panel summary-viewer">
          <div className="panel-title">
            {viewerText ? <Check size={18} /> : <FileText size={18} />}
            <h2>{viewerTitle || 'Viewer'}</h2>
          </div>
          <div className="viewer-actions">
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => setDraft(viewerText)}
              disabled={!selectedId || editing}
            >
              <Edit3 size={17} />
              <span>Edit</span>
            </button>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => void saveFile()}
              disabled={!selectedId || !editing}
            >
              <Save size={17} />
              <span>Save</span>
            </button>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => setDraft(undefined)}
              disabled={!editing}
            >
              <X size={17} />
              <span>Cancel</span>
            </button>
          </div>
          {editing ? (
            <textarea className="summary-editor" value={draft} onChange={(event) => setDraft(event.target.value)} />
          ) : (
            <pre>{viewerText || 'Select a transcript or generate a summary.'}</pre>
          )}
        </aside>
      </section>
    </main>
  );
}

function isSummaryFile(id: string): boolean {
  return id.toLowerCase().endsWith('_summary.txt');
}
