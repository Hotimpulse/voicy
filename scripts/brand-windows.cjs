const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

// electron-builder 25's native resource editor extracts macOS symlinks on Windows.
// Brand the unsigned executable directly so builds need no symlink/admin privilege.
module.exports = async function brandWindows({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'win32') return;
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import('resedit');
  const info = packager.appInfo;
  const path = join(appOutDir, `${info.productFilename}.exe`);
  const executable = NtExecutable.from(await readFile(path), { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const icon = Data.IconFile.from(await readFile(join(packager.projectDir, 'build', 'icon.ico')));
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  for (const group of groups.length ? groups : [{ id: 1, lang: 1033 }]) {
    Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      icon.icons.map((item) => item.data)
    );
  }
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (!versions.length) versions.push(Resource.VersionInfo.createEmpty());
  for (const version of versions) {
    version.setFileVersion(info.shortVersion || info.version);
    version.setProductVersion(info.version);
    const languages = version.getAllLanguagesForStringValues();
    for (const language of languages.length ? languages : [{ lang: 1033, codepage: 1200 }]) {
      version.setStringValues(language, {
        ProductName: info.productName,
        FileDescription: info.description || info.productName,
        CompanyName: info.companyName || 'Voicy',
        InternalName: info.productFilename,
        OriginalFilename: `${info.productFilename}.exe`,
        LegalCopyright: info.copyright,
      });
    }
    version.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(executable);
  await writeFile(path, Buffer.from(executable.generate()));
};
