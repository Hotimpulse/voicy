const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createElectronFrameworkSupport } = require('app-builder-lib/out/electron/ElectronFramework');
const electronGet = require('app-builder-lib/out/util/electronGet');
const { Platform } = require('app-builder-lib');
(async () => {
  const projectDir = path.resolve(__dirname, '..');
  const config = structuredClone(require(path.join(projectDir, 'package.json')).build);
  const electron = require('electron/package.json');
  const localDist = path.join(projectDir, 'node_modules', 'electron', 'dist');
  const localVersion = fs.readFileSync(path.join(localDist, 'version'), 'utf8').trim();
  if (localVersion !== electron.version) throw new Error('Installed Electron version mismatch');
  const executable = fs.openSync(path.join(localDist, 'electron.exe'), 'r');
  const header = Buffer.alloc(64);
  const machineBytes = Buffer.alloc(2);
  try {
    fs.readSync(executable, header, 0, header.length, 0);
    fs.readSync(executable, machineBytes, 0, machineBytes.length, header.readUInt32LE(0x3c) + 4);
  } finally {
    fs.closeSync(executable);
  }
  const machine = machineBytes.readUInt16LE(0);
  if (machine !== 0x8664) throw new Error('Installed Electron is not Windows x64');
  console.log(`Installed Electron ${localVersion}, Windows x64 is available.`);
  electronGet.downloadElectronArtifactZip = async () => {
    throw new Error('FAIL: packaging requests an Electron download despite an installed matching runtime.');
  };
  const temporaryPrefix = path.resolve(os.tmpdir(), 'voicy-electron-reuse-');
  const temporaryRoot = fs.mkdtempSync(temporaryPrefix);
  try {
    const packager = {
      config,
      projectDir,
      platform: Platform.WINDOWS,
      appInfo: { type: 'module' },
      info: { getWorkspaceRoot: async () => projectDir },
      getElectronSrcDir: (dir) => dir,
      getElectronDestinationDir: (dir) => dir,
    };
    const framework = await createElectronFrameworkSupport(config, packager);
    const output = path.join(temporaryRoot, 'win-unpacked');
    await framework.prepareApplicationStageDirectory({
      packager,
      appOutDir: output,
      platformName: 'win32',
      arch: 'x64',
    });
    if (!fs.existsSync(path.join(output, 'electron.exe'))) throw new Error('Electron was not staged');
    console.log('PASS: Electron staging completes without a download.');
  } finally {
    if (!path.resolve(temporaryRoot).startsWith(temporaryPrefix)) {
      throw new Error('Refusing to remove a directory outside the test temporary prefix');
    }
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
