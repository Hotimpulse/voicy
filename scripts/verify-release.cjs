const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const project = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
}
const pkg = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(project, 'package-lock.json'), 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Stable releases require a three-part version.');
if (lock.version !== version || lock.packages?.['']?.version !== version) {
  throw new Error('package.json and both package-lock.json versions must match.');
}
const tag = option('--tag') || process.env.RELEASE_TAG;
if (tag && tag !== `v${version}`) throw new Error(`Expected tag v${version}, got ${tag}.`);
const notes = path.join(project, 'docs', 'releases', `v${version}.md`);
if (!fs.existsSync(notes) || !fs.readFileSync(notes, 'utf8').trim()) throw new Error(`Missing release notes: ${notes}`);
console.log(`PASS: package, lockfile, release notes${tag ? ', and tag' : ''} match v${version}.`);

const artifacts = option('--artifacts');
if (artifacts) {
  const directory = path.resolve(project, artifacts);
  const installerName = `Voicy-${version}-Setup.exe`;
  const installer = path.join(directory, installerName);
  const blockmap = `${installer}.blockmap`;
  const metadataPath = path.join(directory, 'latest.yml');
  for (const file of [installer, blockmap, metadataPath]) {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.size)
      throw new Error(`Missing or empty release artifact: ${file}`);
  }
  const metadata = fs.readFileSync(metadataPath, 'utf8');
  const field = (name) =>
    metadata
      .match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))?.[1]
      ?.trim()
      .replace(/^['"]|['"]$/g, '');
  if (field('version') !== version || field('path') !== installerName)
    throw new Error('latest.yml points to another version or installer.');
  if (!metadata.includes(`url: ${installerName}`)) throw new Error('latest.yml is missing the installer file entry.');
  const actualHash = crypto.createHash('sha512').update(fs.readFileSync(installer)).digest('base64');
  if (field('sha512') !== actualHash) throw new Error('latest.yml SHA-512 does not match the installer.');
  const recordedSize = metadata.match(/^\s+size:\s*(\d+)$/m)?.[1];
  if (Number(recordedSize) !== fs.statSync(installer).size)
    throw new Error('latest.yml installer size does not match.');
  console.log(`PASS: ${installerName}, blockmap, version, size, and updater SHA-512 verified.`);
}
