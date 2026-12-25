# Gema

A personal, minimal and fast WhatsApp client for iPhone. Everything is searchable, and replies can be suggested in your own voice.

- **`server/`**: Go. Links to your WhatsApp account as a companion device ([whatsmeow](https://github.com/tulir/whatsmeow)), keeps every chat in SQLite with full-text search, and serves the app over a small API with live updates.
- **`app/`**: Expo (React Native). Keeps its own copy of your chats so it opens instantly, syncs changes over a WebSocket, and sends optimistically.

Status: early development; see [`PLAN.md`](PLAN.md) and [`HANDOUT.md`](HANDOUT.md).

> Gema is an unofficial client, not affiliated with WhatsApp or Meta. Linking unofficial clients is against WhatsApp's terms and can get a number banned. Use it for your own account, at your own risk, and never for bulk or unsolicited messaging.

## Quick start

```bash
# server
cd server && go build -o gema-server . && ./gema-server        # prints a QR code to link WhatsApp
./gema-server -print-connect http://<server-address>:7777      # code for the app to scan

# app
cd app && npm install && npx expo start                        # open in Expo Go
```
