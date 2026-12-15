import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpRight,
  Boxes,
  Check,
  Clock,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { ModelRepository, ModelRepositoryLibrary } from '../../../../shared/modelRepositories';
import { useJobs } from '../../shared/model/useJobs';
import styles from './ModelsPage.module.scss';

const labels = {
  unchecked: 'Not checked',
  current: 'Up to date',
  'update-available': 'Update available',
  unknown: 'Version unverified',
  'not-installed': 'Not installed',
  error: 'Check failed',
};

export function ModelsPage() {
  const [library, setLibrary] = useState<ModelRepositoryLibrary>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('installed');
  const jobs = useJobs();
  const job = jobs.find((item) => item.feature === 'model-repositories' && ['running', 'queued'].includes(item.state));
  const busy = Boolean(job || pending);

  useEffect(() => {
    let active = true;
    setPending('Reading installed models');
    void window.voicy
      .listModelRepositories()
      .then((next) => {
        if (active) setLibrary(next);
      })
      .catch((failure) => {
        if (active) setError(failure.message ?? String(failure));
      })
      .finally(() => {
        if (active) setPending('');
      });
    return () => {
      active = false;
    };
  }, []);
  const perform = async (label: string, operation: () => Promise<ModelRepositoryLibrary>, success?: string) => {
    setPending(label);
    setError('');
    setNotice('');
    try {
      setLibrary(await operation());
      if (success) setNotice(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      // Check-all saves each completed source. Refresh after cancellation or a failed download.
      try {
        setLibrary(await window.voicy.listModelRepositories());
      } catch {
        /* Preserve the last visible inventory. */
      }
    } finally {
      setPending('');
    }
  };
  const models = library?.models ?? [];
  const updates = models.filter((model) => model.state === 'update-available');
  const visible = models.filter((model) => {
    if (filter === 'installed' && !model.installed && !model.current) return false;
    if (filter === 'updates' && model.state !== 'update-available') return false;
    if (filter === 'errors' && model.state !== 'error') return false;
    return `${model.title} ${model.repository} ${model.domain}`.toLowerCase().includes(query.toLowerCase());
  });
  return (
    <main className={`settings-shell ${styles.shell}`}>
      <header className={`settings-header ${styles.header}`}>
        <div>
          <h1>Models</h1>
          <p>Installed versions, original sources, and updates in one place.</p>
        </div>
        <button
          className={`primary-button compact-button ${styles.checkAll}`}
          disabled={busy}
          onClick={() => void perform('Checking model sources', () => window.voicy.checkModelRepositories())}
        >
          <RefreshCw size={17} />
          Check all sources
        </button>
      </header>
      <div className={styles.overview}>
        <span>
          <Boxes size={17} />
          <strong>{models.filter((model) => model.installed).length}</strong> installed
        </span>
        <span>
          <ArrowDownToLine size={17} />
          <strong>{updates.length}</strong> {updates.length === 1 ? 'update' : 'updates'}
        </span>
        <span>
          <Check size={17} />
          Updates are verified before selection
        </span>
      </div>
      <section className={styles.storage}>
        <div>
          <FolderOpen size={16} />
          <span>New snapshots</span>
          <code>{library?.root ?? 'G:\\COMFY_MODELS\\voicy-models'}</code>
        </div>
        <small>Existing caches are detected in place. Previous versions stay available for rollback.</small>
      </section>
      {error ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className={styles.notice} role="status">
          {notice}
        </div>
      ) : null}
      {busy ? (
        <div className={styles.progress} role="status" aria-live="polite">
          <strong>{job?.status || pending}</strong>
          <progress aria-label="Model repository progress" max="100" value={job?.progress} />
          {job ? (
            <button className="secondary-button compact-button" onClick={() => void window.voicy.cancelJob(job.id)}>
              <X size={15} />
              Cancel
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Search size={16} />
          <input
            type="search"
            aria-label="Search model repositories"
            placeholder="Search models or sources"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select aria-label="Filter models" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="installed">Installed models</option>
          <option value="all">All supported models</option>
          <option value="updates">Updates available</option>
          <option value="errors">Check failures</option>
        </select>
      </div>
      <div className={styles.list}>
        {visible.map((model) => (
          <ModelRow
            key={model.id}
            model={model}
            busy={busy}
            onCheck={() => void perform(`Checking ${model.title}`, () => window.voicy.checkModelRepositories(model.id))}
            onUpdate={() =>
              void perform(
                `Updating ${model.title}`,
                () => window.voicy.updateModelRepository(model.id, model.latestRevision!),
                `${model.title} is selected. It will be used by the next idle worker or new job.`
              )
            }
            onRollback={() =>
              void perform(
                `Rolling back ${model.title}`,
                () => window.voicy.rollbackModelRepository(model.id),
                `${model.title} was rolled back. Existing jobs can finish with the version they loaded.`
              )
            }
          />
        ))}
        {!visible.length && library ? (
          <div className={styles.empty}>
            <Boxes size={28} />
            <p>
              {query
                ? 'No matching models.'
                : filter === 'installed'
                  ? 'No installed models were detected. Choose All supported models to check or download one.'
                  : 'No models in this view.'}
            </p>
          </div>
        ) : null}
      </div>
      <p className={styles.footnote}>
        Checks read metadata from the linked original repositories. Updates follow the same model and variant; a new
        model family in another repository is separate. Engine packages, shared ComfyUI models and LM Studio models keep
        their own update workflows.
      </p>
    </main>
  );
}

function ModelRow({
  model,
  busy,
  onCheck,
  onUpdate,
  onRollback,
}: {
  model: ModelRepository;
  busy: boolean;
  onCheck: () => void;
  onUpdate: () => void;
  onRollback: () => void;
}) {
  const updateLabel = !model.installed
    ? 'Download revision'
    : model.state === 'current'
      ? model.current?.managed
        ? 'Verify / repair'
        : 'Pin this revision'
      : 'Update model';
  return (
    <article className={styles.row} data-model-id={model.id}>
      <div className={styles.title}>
        <div>
          <span className={styles.domain}>{model.domain}</span>
          <h2>{model.title}</h2>
        </div>
        <span className={styles.badge} data-state={model.state}>
          {labels[model.state]}
        </span>
      </div>
      <a className={styles.source} href={model.sourceUrl} target="_blank" rel="noreferrer">
        {model.repository}
        <ArrowUpRight size={13} />
      </a>
      <div className={styles.versions}>
        <div>
          <span>Installed revision</span>
          <code title={model.current?.revision}>
            {model.current?.revision
              ? short(model.current.revision)
              : model.installed
                ? 'Untracked local files'
                : 'Not installed'}
          </code>
        </div>
        <div>
          <span>Latest source revision</span>
          <code title={model.latestRevision}>
            {model.latestRevision ? short(model.latestRevision) : 'Check source'}
          </code>
        </div>
        <div>
          <span>
            <Clock size={12} />
            Last checked
          </span>
          <strong>{model.checkedAt ? new Date(model.checkedAt).toLocaleString() : 'Never'}</strong>
        </div>
      </div>
      {model.latestModified ? (
        <p className={styles.detail}>
          Source updated {new Date(model.latestModified).toLocaleDateString()}
          {typeof model.changedFiles === 'number' ? ` · ${model.changedFiles} model files changed` : ''}
          {model.totalBytes ? ` · ${(model.totalBytes / 1024 ** 3).toFixed(2)} GB snapshot` : ''}
        </p>
      ) : null}
      {model.error ? (
        <p className={styles.rowError} role="alert">
          {model.error}
        </p>
      ) : null}
      {model.note ? <p className={styles.detail}>{model.note}</p> : null}
      <div className={styles.actions}>
        <button className="secondary-button compact-button" disabled={busy} onClick={onCheck}>
          <RefreshCw size={15} />
          Check source
        </button>
        {model.canUpdate ? (
          <button className="primary-button compact-button" disabled={busy || !model.latestRevision} onClick={onUpdate}>
            <ArrowDownToLine size={15} />
            {updateLabel}
          </button>
        ) : (
          <span className={styles.manual}>Integration update required for activation</span>
        )}
        {model.canRollback ? (
          <button
            className="secondary-button compact-button"
            disabled={busy}
            onClick={onRollback}
            title={`Return to ${model.rollbackRevision || 'previous local files'}`}
          >
            <RotateCcw size={15} />
            Roll back
          </button>
        ) : null}
      </div>
      {model.current?.path ? (
        <details className={styles.path}>
          <summary>Local files{model.current.managed ? ' · managed snapshot' : ' · existing cache'}</summary>
          <code>{model.current.path}</code>
        </details>
      ) : null}
    </article>
  );
}
function short(revision: string): string {
  return /^[0-9a-f]{40}$/.test(revision) ? revision.slice(0, 12) : revision;
}
