const { app, BrowserWindow, contextBridge } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../tmp/model-repositories-check');
const old = 'a'.repeat(40),
  latest = 'b'.repeat(40);

if (process.type === 'renderer') {
  const noop = () => () => {};
  const listeners = new Set();
  let mode = 'ready',
    finish,
    reject,
    jobs = [];
  const models = [
    {
      id: 'qwen-tts',
      title: 'Qwen3-TTS CustomVoice · 1.7B',
      domain: 'Speech',
      repository: 'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
      sourceUrl: 'https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
      provider: 'huggingface',
      installed: true,
      state: 'unchecked',
      current: { path: 'C:/existing/cache', revision: old, managed: false },
      canUpdate: true,
      canRollback: false,
      note: 'Tracks this CustomVoice repository. New model families published in a different repository are separate models.',
    },
    {
      id: 'f5-tts',
      title: 'F5-TTS v1 Base',
      domain: 'Speech',
      repository: 'SWivid/F5-TTS',
      sourceUrl: 'https://huggingface.co/SWivid/F5-TTS',
      provider: 'huggingface',
      installed: true,
      state: 'current',
      current: { path: 'C:/existing/f5', revision: old },
      latestRevision: old,
      checkedAt: new Date().toISOString(),
      canUpdate: true,
      canRollback: false,
    },
    {
      id: 'facefusion-engine',
      title: 'FaceFusion engine',
      domain: 'Video',
      repository: 'facefusion/facefusion',
      sourceUrl: 'https://github.com/facefusion/facefusion',
      provider: 'github',
      installed: true,
      state: 'update-available',
      current: { path: 'G:/COMFY_MODELS', revision: '3.9.2' },
      latestRevision: '3.10.0',
      canUpdate: false,
      canRollback: false,
      note: 'Engine upgrades require a compatible Voicy release.',
    },
    {
      id: 'whisper-base',
      title: 'Whisper · Base',
      domain: 'Transcription',
      repository: 'ggerganov/whisper.cpp',
      sourceUrl: 'https://huggingface.co/ggerganov/whisper.cpp',
      provider: 'huggingface',
      installed: false,
      state: 'not-installed',
      canUpdate: true,
      canRollback: false,
    },
  ];
  const library = () => ({ root: 'G:\\COMFY_MODELS\\voicy-models', models });
  const emit = (job) => {
    jobs = [job];
    for (const listener of listeners) listener(job);
  };
  contextBridge.exposeInMainWorld('voicy', {
    onDictationState: noop,
    getDictationState: async () => ({ status: 'idle' }),
    onAppNavigate: noop,
    onUpdateStatus: noop,
    getUpdateStatus: async () => ({ state: 'idle' }),
    listJobs: async () => jobs,
    onJobUpdate: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    testSetMode: (next) => {
      mode = next;
    },
    testFinish: () => finish?.(),
    listModelRepositories: async () => library(),
    checkModelRepositories: async () => {
      models[0].checkedAt = new Date().toISOString();
      models[0].latestRevision = latest;
      models[0].latestModified = '2026-12-03T10:00:00Z';
      models[0].changedFiles = 2;
      models[0].totalBytes = 4500000000;
      models[0].state = mode === 'error' ? 'error' : 'update-available';
      models[0].error = mode === 'error' ? 'Source network unavailable. Try again.' : undefined;
      return library();
    },
    updateModelRepository: async (id, revision) => {
      if (id !== 'qwen-tts' || revision !== latest) throw new Error('Wrong model revision passed to updater');
      const job = {
        id: 'model-update',
        feature: 'model-repositories',
        operation: 'Update model',
        state: 'running',
        status: 'Downloading verified snapshot',
        progress: 35,
        createdAt: new Date().toISOString(),
      };
      emit(job);
      await new Promise((resolve, fail) => {
        finish = resolve;
        reject = fail;
      });
      models[0].current = {
        path: 'G:/COMFY_MODELS/voicy-models/qwen-tts/snapshots/' + latest,
        revision,
        managed: true,
      };
      models[0].state = 'current';
      models[0].canRollback = true;
      models[0].rollbackRevision = old;
      emit({ ...job, state: 'completed', status: 'Complete', progress: 100 });
      return library();
    },
    rollbackModelRepository: async () => {
      models[0].current = { path: 'C:/existing/cache', revision: old, managed: false };
      models[0].state = 'update-available';
      return library();
    },
    cancelJob: async () => {
      const job = jobs[0];
      emit({ ...job, state: 'cancelled', status: 'Cancelled' });
      reject?.(new Error('Download cancelled; previous model retained'));
      return true;
    },
  });
} else {
  fs.mkdirSync(root, { recursive: true });
  app.setPath('userData', path.join(root, 'ui-userdata'));
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1500,
      height: 1100,
      webPreferences: { preload: __filename, sandbox: false, contextIsolation: true },
    });
    const errors = [];
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error' && !/frame-ancestors/.test(event.message)) errors.push(event.message);
    });
    const evaluate = (fn) => win.webContents.executeJavaScript(`(${fn.toString()})()`);
    try {
      await win.loadFile(path.resolve(__dirname, '../out/renderer/index.html'), { hash: 'models' });
      await evaluate(async () => {
        window.waitFor = async (test) => {
          for (let i = 0; i < 200; i++) {
            if (test()) return;
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error('Models UI timed out');
        };
        window.qwen = () => document.querySelector('[data-model-id="qwen-tts"]');
        window.button = (text, parent = document) =>
          [...parent.querySelectorAll('button')].find(
            (item) => item.textContent.trim() === text && item.getClientRects().length
          );
        await waitFor(() => qwen() && !button('Check source', qwen()).disabled);
        if (!button('Update model', qwen()).disabled) throw new Error('An unchecked model can update');
        if (!document.querySelector('a[href="#models"][aria-label="Models"]'))
          throw new Error('Models is absent from navigation');
        if (document.querySelector('[data-model-id="whisper-base"]'))
          throw new Error('Installed filter shows missing models');
        button('Check all sources').click();
        await waitFor(() => !button('Update model', qwen()).disabled);
      });
      for (const width of [1500, 1100, 840]) {
        win.setSize(width, 1100);
        await evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const report = await evaluate(() => ({
          width: innerWidth,
          overflow: [...document.querySelectorAll('article[data-model-id],button,input,select')]
            .filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > innerWidth + 1)
            .map((el) => el.textContent.slice(0, 40)),
          rowCount: document.querySelectorAll('article[data-model-id]').length,
        }));
        console.log(JSON.stringify(report));
        if (report.overflow.length || report.rowCount !== 3) throw new Error('Model controls overflow');
        if (width === 1500)
          fs.writeFileSync(path.join(root, 'models-ui.png'), (await win.webContents.capturePage()).toPNG());
      }
      await evaluate(async () => {
        const engine = document.querySelector('[data-model-id="facefusion-engine"]');
        if (button('Update model', engine) || !engine.textContent.includes('Integration update'))
          throw new Error('Engine can update without a compatibility integration');
        button('Update model', qwen()).click();
        await waitFor(() => button('Cancel'));
        location.hash = 'docs/models';
        await waitFor(() => document.querySelector('#docs-topic-title')?.textContent.includes('Model versions'));
        location.hash = 'models';
        await waitFor(() => button('Cancel'));
        window.voicy.testFinish();
        await waitFor(() => button('Verify / repair', qwen()));
        if (!qwen().textContent.includes('Up to date') || !button('Roll back', qwen()))
          throw new Error('Update did not expose current version and rollback');
        button('Roll back', qwen()).click();
        await waitFor(() => button('Update model', qwen()));
        if (!qwen().textContent.includes('aaaaaaaaaaaa')) throw new Error('Rollback lost previous revision');
        window.voicy.testSetMode('error');
        button('Check source', qwen()).click();
        await waitFor(() => qwen().querySelector('[role="alert"]'));
        if (!qwen().textContent.includes('Source network unavailable')) throw new Error('Source failure is hidden');
        window.voicy.testSetMode('ready');
        button('Check source', qwen()).click();
        await waitFor(() => !qwen().querySelector('[role="alert"]'));
        button('Update model', qwen()).click();
        await waitFor(() => button('Cancel'));
        button('Cancel').click();
        await waitFor(() => document.querySelector('[role="alert"]')?.textContent.includes('cancelled'));
        if (!qwen().textContent.includes('aaaaaaaaaaaa')) throw new Error('Cancellation replaced active revision');
        const filter = document.querySelector('[aria-label="Filter models"]');
        filter.value = 'all';
        filter.dispatchEvent(new Event('change', { bubbles: true }));
        await waitFor(() => document.querySelector('[data-model-id="whisper-base"]'));
        const search = document.querySelector('[aria-label="Search model repositories"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Qwen');
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await waitFor(() => document.querySelectorAll('article[data-model-id]').length === 1);
      });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(
        'PASS: responsive Models page, revision checks, fixed-revision updates, preserved jobs, rollback, cancellation, errors, search and filters.'
      );
      app.exit(0);
    } catch (error) {
      console.error(error.stack || error);
      console.error(errors.join('\n'));
      console.error(await evaluate(() => document.body.innerText.slice(0, 2000)));
      fs.writeFileSync(path.join(root, 'models-ui-failure.png'), (await win.webContents.capturePage()).toPNG());
      app.exit(1);
    }
  });
}
