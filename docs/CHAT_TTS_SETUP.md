# Chat TTS integration

Chat TTS is an optional bridge between a chat source and Voicy's local speech worker. Voicy is the WebSocket client and
speech renderer; it does not include a Twitch bot, a relay server, or any bot credentials.

The **TTS model** choice also supports Qwen3-TTS 1.7B CustomVoice. The relay contract is the same for both engines.

Open **Audio → Chat TTS** for the speech controls and **Models** for installed/upstream revisions, source checks,
pinning, verified updates, repair and rollback. Qwen CustomVoice, F5-TTS v1 Base and the F5 Vocos vocoder have separate
selections. New managed snapshots use `G:\COMFY_MODELS\voicy-models`; existing caches remain discoverable. In-flight speech
finishes before an idle worker switches to a changed selection. Python package upgrades remain separate from model-weight
updates. See [Model repositories](MODEL_REPOSITORIES.md).

You can use your own bot, a small standalone relay, or another chat source. The only contract is the WebSocket message
format below.

## What runs where

- **Your relay or bot** runs wherever you choose. It owns the Twitch connection (if you use Twitch), chat OAuth/client
  credentials, moderation rules, and the relay secret.
- **Voicy** connects to the relay, authenticates with the separate shared relay token, and sends chat text to the local
  F5-TTS worker. It never needs your bot's Twitch OAuth token or client secret.
- **F5-TTS** runs on the same Windows PC as Voicy. The voice reference and generated audio stay on that PC.

## 1. Build or connect your own relay

The relay should:

1. Accept WebSocket connections over TLS as `wss://` when it is remote. Voicy allows `ws://` only for a loopback
   development server.
2. Require the first client message to be an authentication message.
3. Compare the relay token with a value held in the relay's environment or secret manager.
4. Reply with `authenticated` after a successful check and broadcast normalized chat messages to authenticated clients.

Keep the relay token separate from Twitch OAuth credentials. Generate a dedicated random value, for example:

```bash
openssl rand -hex 32
```

Store it only on the relay and in Voicy's **Chat TTS → Shared relay token** field. Never put it in source code or commit
it to Git.

### Message contract

Voicy sends:

```json
{ "type": "auth", "token": "your-relay-token" }
```

The relay should answer with:

```json
{ "type": "authenticated" }
```

On failure, answer with an error and close the connection:

```json
{ "type": "error", "message": "Unauthorized" }
```

When your bot receives a message, broadcast either `chat` or `chat_message`:

```json
{
  "type": "chat",
  "id": "provider-message-id",
  "displayName": "ViewerName",
  "user": "viewer_login",
  "text": "Hello from chat"
}
```

`text` is required. `id`, `displayName`, and `user` are optional; a stable `id` is recommended so Voicy can ignore a
duplicate delivery. Voicy trims and limits the text according to **Maximum message characters**, and can prepend the
display name when **Say the chatter's name** is enabled.

### Minimal Node relay skeleton

This is only the transport layer. Call `publishChatMessage` from your own Twitch or chat event handler; the Voicy repo
does not contain that bot code.

```js
import WebSocket, { WebSocketServer } from 'ws';

const relayToken = process.env.CHAT_RELAY_TOKEN;
if (!relayToken) throw new Error('Set CHAT_RELAY_TOKEN in the relay environment');

const clients = new Set();
const authenticatedClients = new Set();
const wss = new WebSocketServer({ port: 8787, host: '127.0.0.1' });

wss.on('connection', (socket) => {
  clients.add(socket);
  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      socket.close();
      return;
    }

    if (message.type !== 'auth' || message.token !== relayToken) {
      socket.send(JSON.stringify({ type: 'error', message: 'Unauthorized' }));
      socket.close();
      return;
    }

    authenticatedClients.add(socket);
    socket.send(JSON.stringify({ type: 'authenticated' }));
  });
  socket.on('close', () => {
    clients.delete(socket);
    authenticatedClients.delete(socket);
  });
});

export function publishChatMessage({ id, displayName, user, text }) {
  const payload = JSON.stringify({ type: 'chat', id, displayName, user, text });
  for (const socket of authenticatedClients) {
    if (socket.readyState === WebSocket.OPEN) socket.send(payload);
  }
}
```

Put the relay behind an HTTPS reverse proxy and expose only the TLS endpoint. For an Nginx proxy, the WebSocket
location needs upgrade headers and a long read timeout:

```nginx
location /chat-relay {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 60s;
}
```

The Voicy URL becomes:

```text
wss://your-domain.example/chat-relay
```

## 2. Prepare the local F5-TTS environment

The current worker starts `F5TTS_v1_Base` with `device="cuda"`. Use a Windows Python environment with the F5-TTS
package and a compatible CUDA-enabled PyTorch installation. Follow the upstream installation instructions for the
versions that match your GPU: [SWivid/F5-TTS](https://github.com/SWivid/F5-TTS).

Create an isolated environment outside the repository if you want to keep it local:

```powershell
py -3.11 -m venv .venv-f5
.\.venv-f5\Scripts\Activate.ps1
python -m pip install --upgrade pip
```

Install F5-TTS and its CUDA/PyTorch dependencies using the upstream instructions. Voicy does not install them for you.
In development, the default path is `.venv-f5\Scripts\python.exe`. In an installed build, choose the full absolute
path to `python.exe` in **Chat TTS**.

Choose a clean 5–12 second reference recording. Voicy uses the configured local whisper.cpp runtime and Whisper model to
transcribe it, then lets you correct the words before saving. The reference audio stays on your PC.

## 3. Configure Voicy

Open **Chat TTS** and enter:

- **VPS relay URL** — your `wss://` endpoint; use `ws://localhost:port` only for local development;
- **Shared relay token** — the dedicated token from your relay, not a Twitch OAuth token;
- **Python executable** — the F5-TTS environment's `python.exe`;
- **Reference audio** — choosing a file starts local transcription; review and correct the **Exact reference transcript**;
- optional voice speed, username prefix, and maximum message length.

Enter a **Voice name** and click **Save voice to list**. Voicy copies the recording into its local data folder and makes
that voice active. Select any previously saved voice from **Saved voices** to load its recording, transcript, and speed.
Editing a loaded voice and clicking **Update saved voice** updates it. If transcription cannot run, you can still enter
the transcript manually and save the voice. Voice transcription requires the whisper.cpp runtime, a downloaded model,
and ffmpeg (configured under Video subtitles).

Click **Save and connect** for the remaining chat settings. Then use **Test F5-TTS voice** before enabling **Twitch chat read-aloud**. **Export WAV**
lets you verify the voice and save a sample without waiting for a live message. The first synthesis may download model
files and can take several minutes; later messages reuse the loaded worker.

## Credential and privacy boundary

- Voicy stores the shared relay token in the Windows credential-backed `safeStorage` file and exposes only a
  saved/not-saved status to the renderer.
- The token is used only for the relay authentication message. It is not written to `config.json`, the F5-TTS request,
  generated WAV files, or the repository.
- The F5-TTS child process receives the normal runtime/CUDA environment with credential-shaped variables removed; it
  does not inherit your relay, Twitch, OpenAI, or other bot secrets.
- Twitch OAuth tokens, client secrets, bot source, moderation rules, and provider credentials stay with your relay.
- Do not commit `.env` files, relay tokens, Twitch credentials, voice recordings, or generated audio.

## Qwen3-TTS 1.7B CustomVoice

Select **Qwen3-TTS 1.7B CustomVoice** in Chat TTS to use one of its nine built-in speakers, a language, and an optional
style instruction. This model does **not** clone an uploaded recording. F5-TTS remains available for the saved reference
voices. Qwen's separate **1.7B Base** checkpoint is the one that accepts reference audio and a transcript for cloning.
[Qwen model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice#released-models-description-and-download).

Create a separate Python environment and install `qwen-tts` there. Qwen recommends Python 3.12; the package also declares
support for Python 3.11. Install a CUDA-enabled PyTorch build compatible with your GPU first, then install `qwen-tts`.
For example, from the repository folder with a compatible Python already installed:

```powershell
python -m venv .venv-qwen
.\.venv-qwen\Scripts\python.exe -m pip install --upgrade pip
# Install CUDA-enabled PyTorch and torchaudio using the command for your system from pytorch.org.
.\.venv-qwen\Scripts\python.exe -m pip install qwen-tts
```

Choose that environment's `python.exe` in **Qwen Python executable**. The installed Voicy app needs its full absolute
path. The model cache defaults to Voicy's app data folder on C:. You can choose a different **Model cache folder** on
another drive. Allow at least 6 GB free there. The first test downloads approximately
4.52 GB of model and tokenizer files; later runs reuse them. The model also requires free space for Python and
PyTorch, which are separate from the model download. Voicy sets `HF_HOME` for the Qwen worker to the selected folder.
The worker uses CUDA with bfloat16 and PyTorch SDPA attention, so it does not require FlashAttention 2.
[Qwen setup and Python API](https://github.com/QwenLM/Qwen3-TTS#quickstart),
[model files](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice/tree/main).

## Troubleshooting

- **The URL is rejected:** use `wss://` for a remote relay. `ws://` is accepted only for `localhost`, `127.0.0.1`, or
  `::1` during development. Do not put a username or password in the URL.
- **Authentication fails:** confirm the relay compares the dedicated `CHAT_RELAY_TOKEN` and sends
  `{"type":"authenticated"}`. Do not reuse a Twitch OAuth token as the relay token.
- **The worker will not start:** check the selected Python path, F5-TTS installation, NVIDIA driver, and CUDA/PyTorch
  compatibility. The current worker is CUDA-oriented and has no CPU fallback.
- **The relay connects but nothing is spoken:** confirm the bot broadcasts JSON with `type: "chat"` or
  `type: "chat_message"` and a non-empty `text` field.
- **OBS cannot hear it:** Voicy plays through the Windows default output device. Capture that device with Desktop Audio,
  or route it through a virtual audio cable if monitoring and stream output must be separate.
