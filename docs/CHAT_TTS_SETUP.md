# Twitch chat read-aloud setup

Voicy receives chat from `hot_bot` and generates speech locally with F5-TTS. The model and voice reference never leave the streaming PC.

## 1. Deploy the bot relay

Copy the updated `hot_bot` files to the VPS, then install and restart it:

```bash
cd ~/hot_bot
npm install
openssl rand -hex 32
```

Put the generated value in the bot's `.env`:

```env
CHAT_RELAY_HOST=127.0.0.1
CHAT_RELAY_PORT=8787
CHAT_RELAY_TOKEN=the-generated-secret
```

Restart the existing PM2 process with refreshed environment variables:

```bash
pm2 restart hot_bot --update-env
pm2 logs hot_bot
```

The log should contain `CHAT RELAY Listening on ws://127.0.0.1:8787`.

## 2. Add TLS at the VPS proxy

Do not expose the unencrypted relay port directly. Example Nginx location inside the existing HTTPS virtual host:

```nginx
location /chat-relay {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 60s;
}
```

Reload Nginx after validating its configuration. The Voicy relay URL is then:

```text
wss://your-domain.example/chat-relay
```

## 3. Configure Voicy

Open **Chat TTS** in Voicy and enter:

- the `wss://` relay URL;
- the same relay token;
- `.venv-f5\\Scripts\\python.exe` when running Voicy in development;
- the full absolute path to that environment's `python.exe` when running the installed app (for example `C:\\Users\\you\\Voicy\\.venv-f5\\Scripts\\python.exe`);
- a clean 5–12 second voice reference recording;
- the exact words spoken in that recording.

Save, use **Test F5-TTS voice**, then enable chat read-aloud. The first test downloads the F5-TTS model checkpoint and can take several minutes. Subsequent messages reuse the loaded CUDA model.

The generated WAV is played through the Windows default output device. OBS will hear it when Desktop Audio captures that device; use a virtual audio cable if the stream and monitoring mixes must be separated.
