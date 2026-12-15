# Model repository versions

Local v0.3.3 also inventories the H3, SAM, acceleration and encoder repositories used by Character replacement. Their
installed revisions come from the verified shared ComfyUI setup manifest. These sources are monitored here; the compatible
weight/node set is installed through Character replacement → Local setup. See [the workflow guide](CHARACTER_REPLACEMENT.md).

Open **Models** in the sidebar. Existing caches are detected in place; new immutable snapshots default to
`G:\COMFY_MODELS\voicy-models`.

## Supported sources

| Source                                                       | In-app behavior                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Qwen3-TTS 1.7B CustomVoice                                   | Check, pin, update, repair and rollback of its weights/tokenizer files.                                 |
| F5-TTS v1 Base and Vocos                                     | Separate source/version selections for the speech model and vocoder.                                    |
| Whisper catalog variants                                     | Check/download selected GGML files and use their verified paths for transcription.                      |
| AudioGen medium, Stable Audio Open 1.0, MMAudio large 44k v2 | Update primary checkpoints; existing auxiliary encoders and runtime packages remain separately managed. |
| HyperSwap A/B/C and InSwapper FP16                           | Update the selected ONNX/hash pair used by the FaceFusion integration.                                  |
| RMBG 2.0 and FaceFusion engine                               | Track source changes; activation requires a compatible Voicy integration update.                        |

The catalog tracks the same repository and variant. A newly announced model family in another repository is separate;
this manager does not substitute it automatically. ComfyUI/LM Studio continue managing their own image/language models.

## Check and select

1. Use **Check source** or **Check all sources**. The row shows the installed commit, latest source commit, source link and
   check time. Individual failures remain visible. An untracked local file is verified before it is identified as a revision.
2. Compare the selected model files. A repository-only edit does not require redownloading unchanged weights.
3. Use **Download revision**, **Update model**, or **Pin this revision**. The displayed full commit remains fixed even if the
   branch changes during the download. Pinning makes an existing current cache reproducible.
4. Files download/resume into a separate snapshot. Source file sizes and SHA-256/Git blob digests are verified before the
   completed snapshot is selected through an atomic manifest update.
5. A new job or idle speech worker adopts the selection. Speech already in progress can finish with its loaded version.

The desktop manager uses the configured speech Python, falling back to `python` on PATH; its repository helper needs only
Python's standard library. Generation still needs the individual tool's environment and hardware setup.

## Repair and rollback

**Verify / repair** rechecks a managed snapshot and fetches damaged files. **Roll back** selects the retained previous local
version without downloading. Existing caches and previous snapshots are retained; there is no automatic garbage collection.
Cancel stops the owned download process. Partial files can remain for resuming, while selection stays unchanged until the
final activation write. If cancellation races completed activation, refresh the inventory to see the selected revision.

`%APPDATA%\Voicy\model-repositories.json` records selections, file metadata, previous versions and source-check history.
Missing/damaged selected snapshots fail explicitly rather than loading an unrelated cache.

Gated sources require access accepted on the original Hugging Face model page and the owner's saved read token. Authentication
is limited to the source host and stripped across download-host redirects. Model licences apply individually. Model updates
do not upgrade Python packages or execute downloaded repository code.

## Verification

`python -m unittest discover -s resources -p test_model_repositories.py` covers file selection, checksums/resume, immutable
revision activation, rollback, failure/cancellation, source errors, corrupt selections and authentication redirects. Vitest
covers the main-process interface and Whisper selection consumption. `scripts/verify-models-ui.cjs` exercises the built
renderer using isolated fixtures. Real Vocos snapshot loading and Qwen synthesis were checked on the local RTX 3090.
