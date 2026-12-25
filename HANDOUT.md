# Handout: state of Gema and what to do next

Written 25 December 2026, at the end of the first build session (on a Linux VM). Updated the same day after the first run in the iOS Simulator on the Mac. Read this first, then `PLAN.md`.

## 1. Where things stand

| Area | State |
|---|---|
| Plan | `PLAN.md` v1.0, approved direction. AI model chosen: **GPT-6 Luna** (`gpt-6-luna`). Evidence: `docs/research.md` |
| Server (`server/`) | Written, `go vet` clean, unit test passes (`store_test.go`: sync, paging, trigram search, edits). API smoke-tested in `-offline` mode: auth, status, bootstrap, changes, search, WebSocket upgrade. **Never linked to a real WhatsApp account**, so history sync, sending, receipts and media are untested against WhatsApp |
| App (`app/`) | All Phase 1 screens written. `npx @expo/agent-cli typecheck` and `lint` pass; `npx expo export --platform ios --no-bytecode` bundles (2.7 MB). Runs in the iOS 27.2 Simulator through Expo Go against the demo server; every screen was viewed in light and dark mode, except the pairing code itself, which needs a real WhatsApp request. `smoke --ios` passes. **Not yet run on a real iPhone** |
| Data | None exists anywhere. No account has been linked |
| Network | Tailscale not set up yet |

## 2. File map

```
PLAN.md                  formal plan: requirements, architecture, phases, risks, decisions
HANDOUT.md               this file
CLAUDE.md                short instructions for coding agents
docs/research.md         model-selection evidence (autofill, ask-your-chats, data policies)
deploy/gema-server.service  systemd user unit (Linux)
server/
  main.go                flags, whatsmeow setup, linking (QR or pairing code), -print-connect, -offline
  store.go               SQLite schema, seq-stamped writes, reads, changes paging, FTS5 search
  ingest.go              WhatsApp events → rows: messages, history sync, receipts, names, archive/pin/mute
  api.go                 HTTP API, auth middleware, WebSocket hub, send, read receipts, media cache
  store_test.go          store tests
app/                     Expo SDK 58 (see app/AGENTS.md for Expo tooling rules)
  src/app/_layout.tsx    root stack, theme, keyboard provider, boot: init DB, load config, start sync
  src/app/index.tsx      chat list with native search; welcome and link prompts
  src/app/chat/[jid].tsx conversation: FlashList v2 + KeyboardChatScrollView, runs, separators, receipts
  src/app/connect.tsx    scan the server's QR code or enter the URL and token; settings and disconnect
  src/app/link.tsx       link WhatsApp by pairing code
  src/app/archived.tsx   archived chats
  src/components/        avatar, chat-row, chat-list (list plus search results), bubble, composer
  src/lib/db.ts          phone SQLite schema, FTS5, applyBatch, queries, change notifications
  src/lib/sync.ts        bootstrap, changes paging, WebSocket, optimistic send, mark read, load older
  src/lib/api.ts, config.ts (keychain), theme.ts, format.ts, types.ts
```

## 3. Setting up on the Mac

1. Install the tools:
   ```bash
   brew install go node          # Go ≥ 1.27, Node ≥ 22
   xcode-select --install        # plus Xcode from the App Store for the iOS Simulator
   ```
2. Get the code:
   ```bash
   git clone https://github.com/williammtan/gema ~/wa && cd ~/wa
   ```
3. Start the server:
   ```bash
   cd server && go build -o gema-server . && ./gema-server -addr 127.0.0.1:7777
   ```
   - Data goes in `~/.local/share/wa` (change it with `-data`). A token is created there on first run.
   - With no linked device it prints QR codes. Scan one with the phone (WhatsApp → Settings → Linked devices), or restart with `-pair <number with country code>` to get a pairing code. The app's Link screen can also do pairing.
   - Use a **spare number** first (PLAN §13 D2).
4. Print the app's connection code:
   ```bash
   ./gema-server -print-connect http://127.0.0.1:7777
   ```
   - In the Simulator, choose Connect and enter the URL and token by hand. The Simulator shares the Mac's localhost.
   - For the real iPhone, use the Mac's Tailscale or LAN address.
5. Run the app:
   ```bash
   cd app && npm install
   npx @expo/agent-cli dev --ios      # Simulator with Expo Go
   npx @expo/agent-cli smoke --ios    # bundles, launches, checks for errors, saves a screenshot
   ```
   - The owner's iPhone: install Expo Go, run `npx expo start`, and scan the QR code. For the server, use Tailscale (`tailscale serve --bg 7777` on the server machine).

### Demo mode (no WhatsApp account needed)

Demo mode shows made-up chats, and sending gets simulated receipts and a reply. It's the fastest way to see and design the UI:
```bash
cd app && npx expo export --platform web --output-dir dist
cd ../server && ./gema-server -demo -web ../app/dist -addr 127.0.0.1:7780 -data /tmp/gema-demo
# open http://localhost:7780/#token=<contents of /tmp/gema-demo/token>
```
- The browser build needs a secure context, because expo-sqlite uses SharedArrayBuffer. That means `localhost` or HTTPS; a plain-HTTP LAN address fails. From another machine, use `ssh -L 7780:localhost:7780 <server>`.
- In the Simulator or Expo Go, `-demo` without `-web` also works: point the app at the server.

## 4. Next tasks, in order (finishing Phase 1)

1. ~~**First run in the Simulator.**~~ Done 25 December 2026. Checked with demo data: connecting, sending with receipts, live replies, search, jumping to a result, older messages, and the keyboard. Taps were simulated by calling handlers, so touch and scrolling by hand are still to be tried.
2. **Link a spare number.** Watch the history sync logs, then check that chats, names, groups, previews, unread counts, archived and pinned all look right.
3. **Verify:**
   - Sending: optimistic bubble, then Sent, Delivered, Read.
   - Receiving live.
   - Read sync in both directions (app to phone, phone to app).
   - Search, including jumping to a result.
   - Loading older messages.
   - Keyboard behaviour in a chat.
4. **Fix the known gaps listed in §5** that show up.
5. **Measure the performance budgets** in PLAN §4.2 and record the results.
6. **Real iPhone:** Tailscale on the server machine and the iPhone, then run through Expo Go.
7. **Run the server as a service:** a launchd agent on macOS, or the systemd unit on Linux.
8. **Update PLAN §8** (Phase 1 status) and this handout. Commit.

## 5. Known gaps and risks in the v0 code

- **Duplicate chats:** `@lid` to phone-number mapping happens at write time only. A mapping that arrives late can leave a duplicate chat for one person; it needs a merge pass.
- **Read receipts for `@lid` chats:** `markRead` passes phone-number senders, which may be wrong for them.
- **Expired media:** returns 410. Asking the phone to re-upload (whatsmeow media retry) is not implemented. The media cache has no size cap. Both are Phase 2.
- **Server chat previews:** `Store.Chats()` runs one query per chat. Fine for hundreds of chats; batch it if slow.
- **Large accounts:** bootstrap sends 40 messages per chat for every chat. Lower `per_chat` if they are slow to bootstrap.
- **Search jump:** a result that is not on the phone downloads the chat's history back to it first (500 messages a request), with no progress indicator.
- **Same-second order:** WhatsApp timestamps are whole seconds and messages are sorted by `ts` only, so messages in the same second may show in the wrong order. Check with a real account.
- **Cold-start links:** in Expo Go, opening a chat link while the app is closed lands on the chat list; it works when the app is running. Probably an Expo Go quirk; recheck in the Phase 5 build, because notifications need it.
- **Not built yet:** long-press actions (reply, react, copy), photo viewer, voice-note playback, autofill, push notifications.
- **Untested against reality:** the history-sync device props in `main.go` (`RequireFullSync`, a 10-year day limit, 4 GB size limit). The phone may share less.
- **Hermes bytecode:** `hermesc` has no ARM Linux build, which is why exporting on Linux needs `--no-bytecode`. Not an issue on the Mac.
- **Web build (demo only):** it uses stand-ins for the keychain (`secure-store.web.ts`, localStorage) and the keyboard (`keyboard.web.tsx`). Icons use Material Symbols on web (`components/icon.tsx`). Web SQLite has no FTS5, so search falls back to `LIKE`. The web build was screenshot-tested in headless Chromium at 393×852, light and dark, with no page errors.

## 6. Decisions so far

| Decision | Choice |
|---|---|
| App framework | Expo first; native Swift reconsidered in Phase 7 |
| AI model | GPT-6 Luna for autofill and ask-your-chats. Use the Responses API. Keep the provider and model configurable. Confirm with the owner's own evaluation in Phase 4 |
| Embeddings | EmbeddingGemma 2, multimodal, local |
| Network | Tailscale; the server binds to localhost only |
| Look | Monochrome with one indigo accent; the native iOS feel; not WhatsApp's design |
| Repository | Public: https://github.com/williammtan/gema. Never commit tokens, keys, `.env` or databases. **The owner has not chosen a licence yet** |

## 7. Conventions

- Expo work follows `app/AGENTS.md`:
  - Use `npx @expo/agent-cli install|typecheck|lint|smoke`.
  - Read the local Expo docs (`docs:search`) before touching Expo APIs.
- **Server:** run `gofmt`, `go vet ./...` and `go test ./...` before committing.
- **App:** `npx @expo/agent-cli typecheck` and `lint` must pass.
- **Secrets:** the OpenAI key for Phase 4 goes in `server/.env` as `OPENAI_API_KEY`, which is gitignored. The phone never holds it.
