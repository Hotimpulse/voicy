// Deterministic built-renderer checks. No user media or live app configuration is changed.
const { app, BrowserWindow, contextBridge } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const catalog = require('../resources/sound-effects-models.json');
const root = path.resolve(__dirname, '../tmp/face-swap-check');

if (process.type === 'renderer') {
  const noop = () => () => {};
  const source = fs.readFileSync(path.resolve(__dirname, '../src/shared/defaultConfig.ts'), 'utf8');
  const config = Function(`return (${source.slice(source.indexOf('= {') + 2, source.lastIndexOf('}') + 1)})`)();
  const settings = {
    root: 'G:\\COMFY_MODELS',
    outputDirectory: 'G:\\COMFY_MODELS\\Outputs\\voicy\\face-swap',
    pythonPath: 'python',
  };
  let mode = 'ready';
  let jobs = [];
  let listener = () => {};
  let complete;
  const status = async () => ({
    settings,
    version: '3.9.2',
    installed: true,
    cudaAvailable: mode !== 'no-cuda',
    diagnostic: mode === 'no-cuda' ? 'CUDA is unavailable. Install / repair.' : 'RTX 3090 · CUDA ready',
    models: ['hyperswap_1a_256', 'hyperswap_1b_256', 'hyperswap_1c_256', 'inswapper_128_fp16'].map((id) => ({
      id,
      ready: id === 'hyperswap_1a_256' || id === 'inswapper_128_fp16',
    })),
  });
  const change = (job) => {
    jobs = [job];
    listener(job);
  };
  contextBridge.exposeInMainWorld('voicy', {
    testSetMode: (next) => {
      mode = next;
    },
    testFinish: () => {
      complete?.();
    },
    onDictationState: noop,
    getDictationState: async () => ({ status: 'idle' }),
    onAppNavigate: noop,
    onUpdateStatus: noop,
    getUpdateStatus: async () => ({ state: 'idle' }),
    onJobUpdate: (callback) => {
      const previous = listener;
      listener = (job) => {
        previous(job);
        callback(job);
      };
      return () => {};
    },
    listJobs: async () => jobs,
    cancelJob: async () => {
      mode = 'cancel';
      complete?.();
      return true;
    },
    getFaceSwapSettings: async () => settings,
    saveFaceSwapSettings: async (next) => Object.assign(settings, next),
    getFaceSwapStatus: status,
    installFaceSwapModel: status,
    pickFaceSwapFile: async (kind) => path.join(root, kind === 'source' ? 'source.jpg' : 'target.mp4'),
    getMediaUrl: async (file) => pathToFileURL(file).href,
    showInFolder: async (file) => file,
    generateFaceSwap: async (request) => {
      if (mode === 'error') throw new Error('Reference face is absent. Choose another start time.');
      const job = {
        id: 'preview-job',
        feature: 'face-swap',
        operation: 'Preview',
        state: 'running',
        status: 'Swapping on CUDA',
        createdAt: new Date().toISOString(),
      };
      change(job);
      await new Promise((resolve) => {
        complete = resolve;
      });
      change({ ...job, state: mode === 'cancel' ? 'cancelled' : 'completed', status: 'Complete' });
      if (mode === 'cancel') throw new Error('Face swap cancelled.');
      return {
        outputPath: path.join(root, 'target.mp4'),
        metadataPath: path.join(root, 'output.json'),
        preview: request.preview,
      };
    },
    getConfig: async () => config,
    patchConfig: async ({ key, value }) => {
      config[key] = { ...config[key], ...value };
      return config;
    },
    onRoughCutProgress: noop,
    onVideoSubtitleProgress: noop,
    onMusicLoopProgress: noop,
    listLmStudioModels: async () => [],
    getSoundEffectsStatus: async () => ({
      ...settings,
      models: catalog.models.map((m) => ({ ...m, state: m.gated ? 'gated' : 'ready', environmentInstalled: true })),
    }),
    listVoiceVariants: async () => [],
    getChatTtsCredentialsStatus: async () => ({ hasRelayToken: false }),
    getChatTtsStatus: async () => ({ state: 'disabled', message: 'Disabled', connected: false, queueLength: 0 }),
    onChatTtsStatus: noop,
  });
} else {
  app.setPath('userData', path.join(root, 'ui-userdata'));
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1600,
      height: 1100,
      webPreferences: { preload: __filename, sandbox: false, contextIsolation: true },
    });
    const failures = [];
    win.webContents.on('console-message', (details) => {
      if (
        details.level === 'error' &&
        !/Not allowed to load local resource|ERR_FILE_NOT_FOUND|frame-ancestors/.test(details.message)
      )
        failures.push(details.message);
    });
    const evaluate = (fn) => win.webContents.executeJavaScript(`(${fn.toString()})()`);
    try {
      await win.loadFile(path.resolve(__dirname, '../out/renderer/index.html'), { hash: 'video/face-swap' });
      await evaluate(async () => {
        window.waitFor = async (predicate) => {
          for (let i = 0; i < 200; i++) {
            if (predicate()) return;
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error('UI state timed out');
        };
        window.button = (text) =>
          [...document.querySelectorAll('button')].find(
            (item) => item.textContent.trim() === text && item.getClientRects().length
          );
        await waitFor(() => button('Install / repair') && !button('Install / repair').disabled);
        const sidebar = document.querySelector('nav[aria-label="Voicy sections"]');
        if (sidebar.querySelectorAll('a').length !== 8) throw new Error('Sidebar still lists separate media tools');
        if (!button('Preview 3 seconds').disabled) throw new Error('Missing media can render');
        button('Choose portrait').click();
        await waitFor(() => button('Change portrait'));
        button('Choose video').click();
        await waitFor(() => button('Change video'));
        await waitFor(() => !button('Preview 3 seconds').disabled);
      });
      for (const width of [1600, 1100, 840]) {
        win.setSize(width, 1100);
        await evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const report = await evaluate(() => {
          const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
          const cards = [...document.querySelectorAll('[aria-label="Face swap model"] button')];
          const overflows = [...document.querySelectorAll('input, select, button, [aria-label="Face swap model"]')]
            .filter(visible)
            .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
            .map((el) => el.textContent.slice(0, 60));
          return {
            width: innerWidth,
            overflows,
            cards: cards.length,
            clippedCards: cards.filter((el) => el.scrollHeight > el.clientHeight + 1).length,
          };
        });
        console.log(JSON.stringify(report));
        if (report.overflows.length || report.clippedCards || report.cards !== 4)
          throw new Error('Face swap controls overflow');
        if (width === 1600)
          fs.writeFileSync(path.join(root, 'face-swap-ui.png'), (await win.webContents.capturePage()).toPNG());
      }
      await evaluate(async () => {
        const input = [...document.querySelectorAll('label')]
          .find((el) => el.textContent.includes('Start time (seconds)'))
          .querySelector('input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '1.2');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        button('Preview 3 seconds').click();
        await waitFor(() => button('Cancel job'));
        location.hash = 'video/rough-cut';
        await waitFor(() => document.querySelector('a[href="#video/rough-cut"][aria-current]'));
        location.hash = 'video/video-subtitles';
        await waitFor(() => document.querySelector('a[href="#video/video-subtitles"][aria-current]'));
        location.hash = 'video/face-swap';
        await waitFor(() => button('Cancel job'));
        if (input.value !== '1.2' || !button('Change portrait'))
          throw new Error('Switching tabs lost input or a running job');
        window.voicy.testFinish();
        await waitFor(() => button('Show exported video'));
        window.voicy.testSetMode('error');
        button('Preview 3 seconds').click();
        await waitFor(() => document.querySelector('[role="alert"]'));
        if (!document.querySelector('[role="alert"]').textContent.includes('Reference face'))
          throw new Error('Render error is hidden');
        window.voicy.testSetMode('no-cuda');
        document.querySelector('[aria-label="Refresh engine status"]').click();
        await waitFor(() => button('Preview 3 seconds').disabled);
        window.voicy.testSetMode('ready');
        document.querySelector('[aria-label="Refresh engine status"]').click();
        await waitFor(() => !button('Preview 3 seconds').disabled);
        button('Preview 3 seconds').click();
        await waitFor(() => button('Cancel job'));
        button('Cancel job').click();
        await waitFor(() => document.querySelector('[role="alert"]')?.textContent.includes('cancelled'));
        location.hash = 'music-loop';
        await waitFor(() => document.querySelector('nav[aria-label="Audio tools"]'));
        if (!document.querySelector('a[href="#audio/music-loop"][aria-current]'))
          throw new Error('Legacy music link did not open Audio');
        location.hash = 'audio/sound-effects';
        await waitFor(() => document.querySelector('a[href="#audio/sound-effects"][aria-current]'));
        location.hash = 'audio/chat-tts';
        await waitFor(() => document.querySelector('a[href="#audio/chat-tts"][aria-current]'));
        location.hash = 'video';
        await waitFor(() => button('Change portrait'));
        if (input.value !== '1.2') throw new Error('Switching domains lost the face swap draft');
      });
      if (failures.length) throw new Error(failures.join('\n'));
      console.log(
        'PASS: responsive model cards, grouped media navigation, legacy links, preserved drafts and jobs, preview completion, cancellation and CUDA/error states.'
      );
      app.exit(0);
    } catch (error) {
      console.error(error.stack || error);
      console.error(failures.join('\n'));
      console.error(await evaluate(() => document.body.innerText.slice(0, 3000)));
      fs.writeFileSync(path.join(root, 'ui-failure.png'), (await win.webContents.capturePage()).toPNG());
      app.exit(1);
    }
  });
}
