# Navigation redesign

This page preserves the original design validation. For the shipped v0.3.0 domain workspaces and Models page, see
[current architecture](../ARCHITECTURE.md), [release notes](../releases/v0.3.0.md), and
[the latest progress report](../../progress/2026-12-04-local-models-and-release.md).

The left sidebar adapts the [shadcn React Aria sidebar](https://ui.shadcn.com/docs/components/aria/sidebar) to Voicy's CSS tokens. It has grouped links, active states, tooltips when collapsed, a persistent desktop preference, and a modal drawer for narrow windows. Ctrl+B toggles it outside text fields. Workspace views stay mounted after their first visit to preserve ongoing work.

Documentation uses `#docs/topic/section` links. Every tool has a guide and an Open tool link. Topics can be searched; section links and previous/next links work with browser history. Layouts respond to the available workspace width. Buttons and single-line fields use a shared 40 px height; text editors, sliders, and canvas geometry use their content sizes.

`navigation-reference.png` was generated with the built-in imagegen tool as a design reference. The working interface is implemented in React. The generation prompt is in `navigation-prompt.txt`.

Rendered results: [documentation](navigation-implemented.png) and [dictation](dictation-implemented.png).

## Dependency upgrade

Checked npm releases on October 3, 2026. All direct dependencies were updated to their latest stable versions, except `electron-vite`, which is pinned to `6.0.0-beta.5` for its declared Vite 8 support. Stable `electron-vite` 5 supports only Vite 5–7. Vite 8.3.2 supersedes the requested 8.3.1. The build configuration uses `rolldownOptions` and automatic dependency externalization. React 19 JSX/ref typings, TypeScript 7 side-effect imports, and resedit 3's ESM import are updated.

Use Node 22.12+, Node 24, or Node 26+ as specified in `package.json`. `npm ci` installs the locked versions. Electron 44 downloads its runtime on first use if it is absent.

`npm run build` and `npm test` pass (83 tests; one optional media integration test is skipped). `npm ls --depth=0` reports no invalid peers. The production dependency audit reports no vulnerabilities. The full audit reports eight high findings inherited from electron-builder's development dependency chain; npm's proposed remediation would downgrade electron-builder rather than upgrade to a patched latest release.

An Electron 44 renderer check covered all nine workspaces at widths of 1440, 1180, 900, and 600 px using mock data. All 36 checks passed for horizontal overflow and control heights. Topic links, section links, browser history, guide-to-tool navigation, sidebar collapse, and mobile drawer dismissal passed. The detailed layout results are in `layout-checks.json`. These checks do not exercise microphone recording or external AI/media services.

Windows directory packaging passed, and `verify-windows-icon.ps1` confirmed the custom icon and Voicy metadata in the packaged executable. No installer was published or installed.
