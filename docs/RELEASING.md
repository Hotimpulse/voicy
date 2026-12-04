# Releasing Voicy and updating installed users

Voicy uses Electron Builder and Electron Updater with the public GitHub Releases repository
[Hotimpulse/voicy](https://github.com/Hotimpulse/voicy/releases). The current release line is **v0.3.1**.

## Prepare one version

1. Update `package.json` and both root versions in `package-lock.json`. `npm version <version> --no-git-tag-version --ignore-scripts` keeps them synchronized without creating a tag prematurely.
2. Add `docs/releases/v<version>.md`; update `CHANGELOG.md`, README, feature/architecture docs and the relevant progress report.
3. Run the checks and build the Windows release:

   ```powershell
   node scripts/verify-release.cjs --tag v0.3.1
   npm run lint
   npm test
   python -m unittest discover -s resources -p "test_*.py"
   npm run dist:win:release
   node scripts/verify-release.cjs --tag v0.3.1 --artifacts release
   ```

   Use the version being released in place of `v0.3.1`. Optional renderer checks use isolated Electron fixtures in
   `scripts/verify-models-ui.cjs`, `verify-media-workspaces-ui.cjs` and `verify-sound-effects-ui.cjs`; clear
   `ELECTRON_RUN_AS_NODE` before invoking them. Real GPU/model inference is verified locally, rather than downloading
   large weights into hosted CI.

4. Review the intended source/docs diff. Keep `tmp`, debug profiles/logs, model weights, Python environments, generated
   media and credentials outside Git. Commit with the repository's configured human author.
5. Commit and push the source and matching tag, preserving remote history:

   ```powershell
   git tag -a v0.3.1 -m "Voicy v0.3.1"
   git push --atomic origin main refs/tags/v0.3.1
   ```

Do not move a published tag or reuse its version for different application binaries. The historical `v0.2.1` tag contained
package version `0.2.0`; the new verification rejects that mismatch.

## Actions publication

`.github/workflows/release.yml` runs for version tags and:

1. installs locked dependencies on Windows and checks tag/package/lockfile/notes consistency;
2. runs formatting, Vitest and the standard-library Python regression suite;
3. builds the installer using the installed matching Electron runtime;
4. verifies the generated installer, blockmap and `latest.yml`, including version, filename, byte size and installer SHA-512;
5. uploads the build artifact, then creates a draft GitHub Release from the versioned notes;
6. uploads the exact three expected public assets and only then marks the release stable/latest.

The public assets are:

- `Voicy-<version>-Setup.exe`;
- `Voicy-<version>-Setup.exe.blockmap`;
- `latest.yml`.

The publisher refuses to replace live assets when rerunning an already published version. A failed draft upload can be
retried while the release is still a draft. Inspect the failed job before retrying; retain the exact tag/commit. A new
application change requires a new version/tag rather than silently replacing binaries under an old published release.

After publication, verify the workflow succeeded, the release is stable/latest, all three uploaded assets have nonzero
sizes, and the public updater metadata names the same version/installer/checksum. The release page and workflow are
the authoritative delivery records. Update the progress report with those links after verification.

## Installed users

The updater checks the stable GitHub Release at startup and periodically afterward. The upper-right arrow appears when a
newer semantic version is available. Clicking it downloads and verifies the installer against the release metadata, closes
Voicy, runs NSIS and relaunches the new version. Builds predating the updater need a manual installer first.

Settings, transcripts, local credentials, model caches and generated outputs live outside the installation bundle. The
installer contains app code/catalogs/workers; model weights and Python environments are installed separately. Preserve
those locations during testing and upgrades. See [Architecture](ARCHITECTURE.md) for the persistence map.

Windows builds remain unsigned. Authenticode signing is separate future release work.
