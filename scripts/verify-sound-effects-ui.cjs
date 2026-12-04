// Runs the built renderer in a hidden Electron window with deterministic IPC fixtures.
const { app, BrowserWindow, contextBridge } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const catalog = require('../resources/sound-effects-models.json');

if (process.type === 'renderer') {
  const noop = () => () => {};
  let mode = 'ready';
  const getStatus = async () => {
    if (mode === 'status-error') throw new Error('Cannot check model cache');
    return {
      root: 'G:\\models\\audio',
      outputDirectory: 'D:\\sounds',
      models: catalog.models.map((m) => ({ ...m, state: m.gated ? 'gated' : 'ready', environmentInstalled: true })),
    };
  };
  contextBridge.exposeInMainWorld('voicy', {
    testSetMode: (value) => {
      mode = value;
    },
    onDictationState: noop,
    getDictationState: async () => ({ status: 'idle' }),
    onAppNavigate: noop,
    onUpdateStatus: noop,
    getUpdateStatus: async () => ({ state: 'idle' }),
    onJobUpdate: noop,
    listJobs: async () => [],
    getSoundEffectsStatus: getStatus,
    installSoundEffectsModel: getStatus,
    generateSoundEffects: async () => {
      throw new Error('MMAudio needs Repair download');
    },
  });
} else {
  app.setPath('userData', path.resolve(__dirname, '../tmp/sound-effects-ui-userdata'));
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1600,
      height: 1100,
      webPreferences: { preload: __filename, sandbox: false, contextIsolation: true },
    });
    try {
      await win.loadFile(process.env.VOICY_UI_RENDERER || path.join(__dirname, '../out/renderer/index.html'), {
        hash: 'sound-effects',
      });
      await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        let count = 0;
        const poll = () => {
          if (document.querySelectorAll('[aria-pressed]').length >= 3) resolve();
          else if (++count > 100) reject(new Error('Model cards did not render'));
          else setTimeout(poll, 20);
        }; poll();
      })`);
      const sizes = [1600, 1100, 760];
      for (const width of sizes) {
        win.setSize(width, 1100);
        await win.webContents.executeJavaScript(
          'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'
        );
        const report = await win.webContents.executeJavaScript(`(() => {
          const cards = [...document.querySelectorAll('[aria-label="Sound effects model"] button')];
          return cards.map(card => ({
            title: card.querySelector('strong').textContent,
            height: card.getBoundingClientRect().height,
            overflow: card.scrollHeight > card.clientHeight + 1,
            contained: [...card.children].every(child => child.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom),
          }));
        })()`);
        console.log(JSON.stringify({ width, cards: report }));
        if (process.env.VOICY_UI_SCREENSHOT && width === 1600) {
          fs.writeFileSync(
            path.resolve(process.env.VOICY_UI_SCREENSHOT),
            (await win.webContents.capturePage()).toPNG()
          );
        }
        if (report.length !== 3 || report.some((card) => card.overflow || !card.contained)) {
          throw new Error('Model card content overlaps following controls');
        }
        const choicesAligned = await win.webContents.executeJavaScript(`
          [...document.querySelectorAll('fieldset label')].every(label =>
            getComputedStyle(label).display === 'flex' && getComputedStyle(label).alignItems === 'center'
          )
        `);
        if (!choicesAligned) throw new Error('Batch checkboxes are separated from their labels');
      }
      await win.webContents.executeJavaScript(`(async () => {
        const waitFor = async (predicate) => {
          for (let i = 0; i < 100; i++) {
            if (predicate()) return;
            await new Promise(r => setTimeout(r, 20));
          }
          throw new Error('Timed out waiting for UI state');
        };
        const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text));
        const cards = [...document.querySelectorAll('[aria-label="Sound effects model"] button')];
        cards[1].click();
        await waitFor(() => button('Generate with AudioGen'));
        if (!document.querySelector('label input:not([type])').disabled) {
          throw new Error('AudioGen negative prompt should be disabled');
        }
        cards[2].click();
        await waitFor(() => button('Generate with Stable Audio'));
        if (!button('Generate with Stable Audio').disabled) throw new Error('Gated model can generate');
        cards[0].click();
        const prompt = document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt, 'Door creaking');
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
        await waitFor(() => button('Generate with MMAudio') && !button('Generate with MMAudio').disabled);
        button('Generate with MMAudio').click();
        await waitFor(() => document.querySelector('[role="alert"]'));
        if (!document.querySelector('[role="alert"]').textContent.includes('Repair download')) {
          throw new Error('Generation failure has no actionable error');
        }
        if (!document.body.textContent.includes('Could not complete the request')) {
          throw new Error('Output still reports Ready after a failure');
        }
        button('Repair download').click();
        await waitFor(() => !document.querySelector('[role="alert"]') && !button('Refresh status').disabled);
        window.voicy.testSetMode('status-error');
        button('Refresh status').click();
        await waitFor(() => document.querySelector('[role="alert"]'));
        if (!document.querySelector('[role="alert"]').textContent.includes('Cannot check model cache')) {
          throw new Error('Status failure is hidden');
        }
      })()`);
      console.log('PASS: responsive cards, inline checkboxes, model capabilities, repair and error handling.');
      app.exit(0);
    } catch (error) {
      console.error(error.message);
      app.exit(1);
    }
  });
}
