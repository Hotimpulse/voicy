# Downloader

Open **Downloader** from the top navigation, app menu, or tray menu. Paste a public video URL and press **Check**,
or use **Paste & check**. Normal URL pastes also start inspection. yt-dlp provides the available formats for YouTube,
X, Instagram, Facebook, TikTok, and other supported public sites.

Choose a video and an audio format for video with sound. Choose **No audio** for silent footage, or **No video**
for MP3. Platforms exposing only one combined format support all three modes. Saved quality preferences select
the highest available quality at or below the target, with the lowest known quality as fallback. Preferences
also apply to batch downloads; changing them does not override a manually selected format.

Voicy downloads a small local preview and converts it to an Electron-compatible MP4. Enable **Download a time range**,
drag the Start and End sliders, or enter `HH:MM:SS` timestamps (fractional seconds are accepted). **Play range**
plays from the start and pauses at the end. Downloads remain available if the preview fails. Clips are extracted
from downloaded local media, avoiding unreliable seeking in expiring remote URLs. Video clips use H.264/AAC;
audio clips use MP3. Silent video retains only its video stream.

**Recent videos** takes the first N entries from a channel feed or playlist in its listed order. Use a channel's
newest-first videos feed for recent uploads. It reports unavailable entries while preserving successful files
and their history. Active inspection, preview, setup, and download jobs can be cancelled in Activity or the top bar.
Changing tabs keeps the work and results; previews pause when leaving Downloader.

## Setup and storage

- **Install engine / Update engine** installs the official standalone yt-dlp release into Voicy's user-data folder.
  Each executable is checked against its official SHA-256 release digest or checksum before being installed.
  If neither Node 22+ nor Deno 2.3+ is present, setup also installs a managed Deno runtime for YouTube's JavaScript
  challenges. See the [official yt-dlp runtime guide](https://github.com/yt-dlp/yt-dlp/wiki/EJS).
- A custom yt-dlp executable can be selected instead. Otherwise, Voicy prefers its managed executable and then PATH.
- FFmpeg must be installed on PATH or selected with **Choose FFmpeg**. Its path is shared with Video Subs, Rough Cut,
  and Music Loop. FFmpeg handles stream merges, local preview conversion, silent-video exports, and clip/MP3 processing.
- The default output is `Downloads/Voicy`. A different output folder can be chosen in Downloader settings.
- Completed downloads are recorded in `userData/downloader/history.json`. Existing files are preserved by adding a
  numbered suffix. Temporary sources are removed after success, failure, or cancellation. History retains 500 entries;
  hiding or reopening the app does not discard them. History never deletes completed files.
- Login-only, private, and age-restricted pages may fail; browser cookies and account credentials are not collected.

## Windows icon

The old build disabled electron-builder's executable resource editing, leaving Electron's icon embedded in `Voicy.exe`.
`scripts/brand-windows.cjs` now writes the microphone icon and Voicy metadata during packaging. This avoids the native
editor's macOS symlinks, which fail on Windows without symlink privileges. The packaged ICO is also copied outside
`app.asar` for the windows and tray. `app.voicy.desktop` remains the application identity.

After installing the rebuilt app, an existing taskbar pin may retain Windows' cached icon. Unpin the old shortcut
and pin the rebuilt Voicy app if needed. Verify the actual executable with:

```powershell
./scripts/verify-windows-icon.ps1
```

## Verification

```powershell
npm test
npm run build
# Optional end-to-end media check: requires yt-dlp, ffmpeg, and ffprobe on PATH.
$env:VOICY_DOWNLOADER_SMOKE = '1'
npx vitest run src/main/downloader/mediaDownloader.integration.test.ts
```

The integration check serves a generated local video, verifies the downloaded file, checks a silent clip and an MP3
with ffprobe, prepares a playable preview, and checks history and temporary-file cleanup. It does not contact a public
video service. Live site compatibility depends on current yt-dlp extractors; update the engine when a site changes.
