// Run after npm run build. Exercise the real sandboxed preload and renderer with isolated IPC fixtures.
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// On Windows Chromium can hold locks until after Electron's quit event.
// Only the parent owns the profile, and cleanup happens after the child exits.
if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'voicy-ui-'));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(require('electron'), [__filename, profile], {
      env,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 90000,
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return;
}

const { app, BrowserWindow, ipcMain } = require('electron');
function fail(error) {
  console.error(error);
  app.exit(1);
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
app.disableHardwareAcceleration();
app.setPath('userData', process.argv[2]);
const controls = { activationMode: 'toggle', muted: true };
let starts = 0;
ipcMain.handle('config:get', () => ({
  activationMode: controls.activationMode,
  audio: { muted: controls.muted },
  summaries: { lmStudioBaseUrl: '', model: '' },
}));
ipcMain.handle('dictation:state', () => ({ status: 'idle' }));
ipcMain.handle('dictation:start', () => {
  starts++;
});
ipcMain.handle('jobs:list', () => []);
ipcMain.handle('update:status', () => ({ state: 'idle' }));

let win;
const run = (js) => win.webContents.executeJavaScript(js);
async function until(check, description) {
  const end = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Timed out waiting for ' + description);
    await delay(25);
  }
}
const visible = (selector) =>
  until(() => run(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`), selector);
const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
const edit = (selector, value) =>
  run(`(() => {
  const field = document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
  field.dispatchEvent(new Event('input', { bubbles: true }));
})()`);

async function overlay() {
  await visible('.voicy-island.muted');
  controls.muted = false;
  win.webContents.send('dictation:controls', controls);
  await visible('.voicy-island:not(.muted)');
  await click('.mic-action');
  await until(() => starts === 1, 'recording after unmute');
}

let project = {
  id: 'one',
  name: 'Initial',
  script: 'Original',
  titleProvider: 'lm-studio',
  width: 1280,
  height: 720,
  layers: [],
  titles: [],
  updatedAt: '2026-01-01',
};
const answers = [];
ipcMain.handle('thumbnail:list', () => [project]);
ipcMain.handle('thumbnail:credentials-status', () => ({}));
ipcMain.handle('thumbnail:save', (_, next) => (project = next));
ipcMain.handle('thumbnail:generate-titles', () => new Promise((resolve) => answers.push(resolve)));

async function thumbnailEdits() {
  const script = 'textarea[placeholder^="Paste or import"]';
  const generate = () =>
    run(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('Generate 10')).click()`);
  await visible(script);
  await generate();
  await until(() => answers.length === 1, 'first title request');
  await edit(script, 'Edited');
  await until(() => project.script === 'Edited', 'saved edit');
  await generate();
  await until(() => answers.length === 2, 'second title request');
  await edit('[aria-label="Project name"]', 'Renamed');
  await until(() => project.name === 'Renamed', 'project rename');
  answers[1](['Current title']);
  await until(() => project.titles.length, 'generated titles');
  assert.equal(project.name, 'Renamed');
  answers[0](['Stale title']);
  // Let the older IPC reply reach the renderer, then check its next save as well.
  await run('voicy.listThumbnailProjects()');
  await edit('[aria-label="Project name"]', 'Final name');
  await until(() => project.name === 'Final name', 'edit after stale reply');
  assert.equal(project.script, 'Edited');
  assert.deepEqual(project.titles, ['Current title']);
}

let filename = 'example.txt';
ipcMain.handle('recordings:list-all', () => [{ id: filename, name: filename, createdAt: '2026-01-01' }]);
ipcMain.handle('recordings:read', () => 'Saved text');
ipcMain.handle('summaries:list-models', () => []);
ipcMain.handle('recordings:rename', (_, id, next) => {
  assert.equal(id, filename);
  filename = next;
  return { id: next, name: next };
});

async function cancelEdit() {
  await visible('[title="Edit file"]');
  await click('[title="Edit file"]');
  await visible('.summary-editor');
  await edit('.summary-editor', 'Discard this');
  await run(
    `[...document.querySelectorAll('.viewer-actions button')].find(b => b.innerText.trim() === 'Cancel').click()`
  );
  await visible('.summary-viewer pre');
  assert.equal(await run("document.querySelector('.summary-viewer pre').textContent"), 'Saved text');
}

async function renameRecording() {
  await visible('[title="Rename file"]');
  await click('[title="Rename file"]');
  await visible('[aria-label="New file name"]');
  await edit('[aria-label="New file name"]', 'Встреча.txt');
  await click('dialog button[type="submit"]');
  await until(
    () => run(`document.querySelector('.summary-row strong')?.textContent === 'Встреча.txt'`),
    'renamed recording'
  );
  assert.equal(filename, 'Встреча.txt');
}

app
  .whenReady()
  .then(async () => {
    win = new BrowserWindow({
      width: 1600,
      height: 1000,
      show: false,
      webPreferences: { preload: join(__dirname, '../out/preload/index.js'), backgroundThrottling: false },
    });
    let failures = 0;
    for (const [hash, test] of [
      ['overlay', overlay],
      ['thumbnail', thumbnailEdits],
      ['summaries', cancelEdit],
      ['summaries', renameRecording],
    ]) {
      try {
        await win.loadFile(join(__dirname, '../out/renderer/index.html'), { hash });
        await test();
        console.log('PASS', test.name);
      } catch (error) {
        failures++;
        console.error('FAIL', test.name, error);
      }
    }
    app.exit(failures ? 1 : 0);
  })
  .catch(fail);
