# Gema: Project Plan

| | |
|---|---|
| Document | Project plan, version 1.0 |
| Date | 25 December 2026 |
| Status | Phase 0 complete; Phase 1 runs in the iOS Simulator with demo data; not yet verified with a WhatsApp account or on an iPhone |
| Working name | Gema (final name to be decided; candidates in §13) |
| Companion documents | `HANDOUT.md` (current state and next steps), `docs/research.md` (model selection evidence) |

---

## 1. Purpose

Gema is a personal mobile client for WhatsApp. It is meant to be faster and lighter than the official app, to make an entire chat history searchable by meaning as well as by keyword, and to suggest replies in the owner's own voice.

It is a single-user tool for the owner's own account. It is not a product for distribution through the App Store.

## 2. Objectives

| # | Objective | Measure of success |
|---|---|---|
| O1 | Faster than WhatsApp for everyday reading and replying | Performance budgets in §4.2 are met on the owner's iPhone |
| O2 | Find anything ever said, shared or sent | Keyword and meaning-based search over text, images, voice notes, video and documents |
| O3 | Reply with less typing | Autofill suggestions are accepted often enough to be worth showing (measured in Phase 4) |
| O4 | Answer questions about past conversations | "Ask your chats" answers with citations to the source messages, and says so when the answer is not there |
| O5 | Minimal, intuitive and beautiful interface | Owner review against the design principles in §6 |

## 3. Scope

**In scope:**
- An iPhone app.
- A server linked to one WhatsApp account as a companion device.
- Personal chats and groups.
- Text, media, reactions, replies, edits, deletions and receipts.
- Search.
- AI autofill and question answering.
- An MCP endpoint so Claude Code can search the chats.

**Out of scope:**
- Voice and video calls (the WhatsApp library does not support them).
- Status (stories), Channels, Communities administration and payments.
- Public App Store distribution.
- Multiple accounts.
- Android, which Expo makes possible later but nobody has committed to.

## 4. Requirements

### 4.1 Functional

| ID | Requirement | Phase |
|---|---|---|
| F1 | Link the server to WhatsApp by pairing code (from the app) or QR code (from a terminal) | 1 |
| F2 | Import the history the phone shares on linking, and keep in sync afterwards | 1 |
| F3 | Chat list: pinned first, archived folder, unread counts, mute state, previews | 1 |
| F4 | Conversation view: text, day and time separators, sender runs, group sender names, quotes, reactions, edited and deleted states, delivery receipts | 1 |
| F5 | Send text, optionally quoting a message; failed sends can be retried | 1 |
| F6 | Opening a chat sends read receipts; reading on the phone clears the badge in the app | 1 |
| F7 | Keyword search, answered instantly from the phone and merged with server results | 1 |
| F8 | View photos, video, voice notes and documents; send photos | 2 |
| F9 | Meaning-based search across every message and media type, with filters (person, chat, date, type) | 3 |
| F10 | Autofill: grey suggested text while typing, plus 2–3 suggested replies | 4 |
| F11 | Ask your chats: questions answered from the history, with message citations | 4 |
| F12 | Push notifications for new messages | 5 |
| F13 | MCP endpoint exposing search and read tools | 6 |
| F14 | Import a phone backup for complete history | 6 |
| F15 | Reply, react and edit from the app | 6 |

### 4.2 Performance budgets (non-functional)

| Measure | Budget |
|---|---|
| App launch to chat list visible, from disk | ≤ 500 ms |
| Tapping send to the bubble appearing | ≤ 1 frame (optimistic) |
| Incoming message to on screen, app in foreground | ≤ 1.5 s median |
| Scrolling a long conversation | No dropped frames at 120 Hz |
| Keyword search, first results | ≤ 100 ms (on the phone) |
| Grey suggested text while typing | ≤ 1 s median |
| Suggested replies to a new message | Ready before the chat is opened (computed when the message arrives) |
| Ask your chats | ≤ 15 s |

### 4.3 Privacy and security

- **P1.** Message content is stored only on hardware the owner controls (the server and the phone) and sent to an AI provider only to fulfil a request the owner made.
- **P2.** AI providers are used only under terms that prohibit training on the data. For the chosen provider, OpenAI, API data is not used for training by default and abuse logs are kept for up to 30 days.
- **P3.** The server is never exposed to the public internet. The phone reaches it over Tailscale; the service binds to localhost and is published to the tailnet only.
- **P4.** Every API request needs a 192-bit bearer token. The phone keeps it in the iOS keychain.
- **P5.** Secrets (the token, API keys) and data (`*.db`, media) are never committed. `.gitignore` enforces this.

## 5. Architecture

```
iPhone app (Expo)                 private network            server (Go)
┌──────────────────────┐        (Tailscale)        ┌──────────────────────────────────────┐
│ SQLite copy + FTS5   │ ◄── HTTPS + WebSocket ──► │ whatsmeow ◄──► WhatsApp ◄──► phone   │
│ screens read only    │                           │ app.db: chats, messages, contacts,   │
│ from local disk      │                           │   reactions, FTS5 (trigram), seq log │
└──────────────────────┘                           │ media cache                          │
                                                   │ indexer: EmbeddingGemma 2 (Phase 3)  │
                                                   │ AI: GPT-6 Luna (Phase 4)             │
                                                   │ MCP endpoint (Phase 6)               │
                                                   └──────────────────────────────────────┘
```

### 5.1 Components

| Component | Location | Technology |
|---|---|---|
| Server | `server/` | Go 1.27, `go.mau.fi/whatsmeow`, `modernc.org/sqlite` (pure Go, FTS5), `coder/websocket` |
| Mobile app | `app/` | Expo SDK 58, React Native 0.88, Expo Router, expo-sqlite, FlashList v2, react-native-keyboard-controller, expo-image, expo-camera, expo-secure-store |
| Deployment | `deploy/` | systemd user unit (Linux); launchd agent on macOS (to be written) |

### 5.2 Sync protocol

Every row the server writes gets a global, increasing sequence number (`seq`):
1. **First run:** the app calls `GET /api/bootstrap`. It returns every chat, the newest 40 messages of each, all contacts and reactions, and the current `seq`.
2. **After that:** the app holds a WebSocket at `GET /api/ws`. Whenever the server's `seq` moves, it pushes `{seq, status}`. The app pages `GET /api/changes?since=<seq>` until `more` is false, and applies each page in one transaction.
3. **Older messages** come from `GET /api/chats/{jid}/messages?before=<ts>`, page by page, as the user scrolls up.
4. **Sending is optimistic.** The app writes the message locally with its own WhatsApp-format ID, then posts it. The server sends it under the same ID, so no reconciliation is needed.

### 5.3 Server API

| Method and path | Purpose |
|---|---|
| `GET /api/status` | Linked, connected, account, history progress, `seq` |
| `GET /api/bootstrap?per_chat=N` | Full first download |
| `GET /api/changes?since=S&limit=L` | Everything written after `S`, paged |
| `GET /api/chats` | Chats with previews |
| `GET /api/chats/{jid}/messages?before=T&limit=L` | Older messages, up to and including time `T`; clients drop repeats by ID |
| `POST /api/chats/{jid}/read` | Read receipts and clearing the badge |
| `POST /api/send` `{chat, text, quoted_id?, id?}` | Send text |
| `GET /api/search?q=&chat=&limit=` | Keyword search (FTS5 trigram; LIKE for queries under 3 characters) |
| `GET /api/media/{jid}/{id}` | Download once from WhatsApp, then serve from the cache |
| `POST /api/link/pair` `{phone}` | Get a pairing code |
| `GET /api/ws` | Live change notifications |

All endpoints need `Authorization: Bearer <token>`. The WebSocket also accepts `?token=`.

### 5.4 Data model (server `app.db`; the phone mirrors it without `seq` and `raw`)

- **chats:** `jid, name, is_group, last_ts, unread, archived, pinned, muted_until, seq`.
- **messages:** `chat, id, sender, from_me, ts (ms), kind, text, quoted_id, media (JSON), status, edited, deleted, raw (protobuf), seq`.
  - `kind` is one of: text, image, video, audio, document, sticker, location, contact, poll, event, invite, view_once.
  - `status` for own messages: 0 pending, 1 sent, 2 delivered, 3 read, −1 failed.
- **contacts:** `jid, name, seq`.
- **reactions:** `chat, msg_id, sender, emoji, ts, seq`. An empty emoji means the reaction was removed.
- **messages_fts:** FTS5 index of `text`, trigram tokenizer, kept current by triggers.

Identities: WhatsApp's hidden-user addresses (`@lid`) are mapped to phone-number addresses when the mapping is known, so each person has one chat.

## 6. Design principles

1. **Two places only:** chats and search. Search is the native pull-down search bar on the chat list.
2. **Monochrome with one accent** (indigo `#3D5AFE` in light mode, `#8C9BFF` in dark). Own bubbles are ink in light mode and inverted in dark mode. No borders, few icons, generous spacing.
3. **Typography does the work:** the system font, large titles, and quiet secondary text.
4. **Nothing waits on the network:** every screen reads from the phone's database.
5. **Native feel:** native stack headers, SF Symbols, the keyboard tracked frame by frame, and haptics on send.
6. **Not WhatsApp's look or branding.**

## 7. Technology decisions

| Decision | Choice | Rationale |
|---|---|---|
| WhatsApp access | whatsmeow (Go), as a linked device | The best-maintained library for WhatsApp's multi-device protocol; no Meta approval needed |
| App framework | Expo (React Native) first; native Swift reconsidered after Phase 4 on the Mac | Fast iteration and over-the-air updates; fast enough when built local-first |
| Phone storage | expo-sqlite with FTS5 | Opens instantly; keyword search works offline |
| Server storage | SQLite with WAL, one writer and a pool of readers | One file, no operations overhead, ample for one account |
| Network | Tailscale | Private, free, no exposed ports |
| Embeddings | EmbeddingGemma 2 (Apache 2.0) | One vector space for text, image, audio and video; runs locally |
| AI model | **GPT-6 Luna** (`gpt-6-luna`) for autofill and ask-your-chats; to be confirmed by the Phase 4 evaluation | On the cost-quality frontier for both tasks; about $0.11 per 1,000 suggestions and $2.14 per 1,000 questions. Evidence in `docs/research.md` |
| Distribution | Expo Go during development; TestFlight internal testing from Phase 5 | No Apple review for internal testers |

## 8. Delivery plan

| Phase | Deliverables | Acceptance criteria | Status |
|---|---|---|---|
| **0. Foundations** | Repo, server core, phone data layer, sync protocol, design system | Server tests pass; app type-checks, lints and bundles | **Complete** |
| **1. Core chat** | All Phase 1 screens; server running as a service; Tailscale; linked account; app on the iPhone through Expo Go | F1–F7 work end to end; budgets in §4.2 for launch, send, receive and search are met; reads stay in sync with the phone | **Works in the Simulator with demo data; WhatsApp account and iPhone still to verify.** Simulator, development build, 12,000 messages on the phone: chat list query 6 ms, keyword search 4–8 ms |
| **2. Media** | Photo viewer, video and voice-note playback, documents, sending photos, cache size limit, expired-media retry through the phone | F8; the cache stays within its configured size | Not started |
| **3. Search by meaning** | Throughput benchmark; embedding pipeline (text, then images, audio, video, documents); vector store; hybrid ranking with reciprocal rank fusion; filters; background backfill throttled for burstable CPUs | F9; a set of 30 known-answer queries finds the right message in the top 5 at least 80% of the time | Not started |
| **4. AI** | Model-agnostic AI layer (provider and model as configuration); autofill (grey text plus precomputed replies); ask-your-chats with search tools and citations; evaluation sets of 200–500 autofill turns and 50–100 questions from the owner's chats | F10 and F11; the latency budgets are met; GPT-6 Luna is confirmed against at least two alternatives on the owner's own evaluation | Not started |
| **5. Ship to phone** | Name and icon; EAS build; TestFlight; push notifications; database backups | The app installs from TestFlight; a push arrives within 5 s of the message | Not started |
| **6. Extras** | MCP endpoint; backup import; reply, react and edit; group info | F13–F15 | Not started |
| **7. Platform review** | Move the server to the Mac mini; decide between Expo and native Swift | A decision is recorded in this plan | Not started |

## 9. AI model selection (summary)

The full evidence is in `docs/research.md`.

**Autofill.** No public benchmark measures "sounds like the owner." The proxies used were LMArena (human preference, style-controlled), SEA-HELM (Indonesian) and Artificial Analysis (speed).
- GPT-6 Luna with no reasoning costs about $0.11 per 1,000 calls and scores 1441 on LMArena. It is the best value on the frontier.
- Stronger options: Gemini 3.5 Flash-Lite ($0.38, 1455), GPT-6.1 Terra ($0.93, 1474), Gemini Helium ($1.39, 1497).

**Ask your chats.** The proxies were FACTS Search (multi-hop question answering with a search tool) and FACTS Grounding (faithfulness to retrieved text).
- GPT-6 Luna costs $2.14 per 1,000 questions and scores 86.8 on Search and 76.7 on Grounding.
- It is the weakest frontier model at abstaining. Phase 4 must test "not in the chats" questions explicitly.
- Stronger options: GPT-6.1 Terra ($20.70, best Grounding at 84.2), Gemini Helium ($28.80), Gemini Neon ($57.60).

**Decision:** GPT-6 Luna for both tasks. Use the Responses API, because function calling on Chat Completions is limited to reasoning effort `none`.

## 10. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| WhatsApp bans the linked number | Low | High | Personal use only; no bulk sending; start with a spare number |
| Phone offline for more than ~14 days logs out the companion device | Medium | Medium | Status line in the app; relink is one pairing code |
| WhatsApp protocol changes break whatsmeow | Medium | High | Update whatsmeow regularly; it is actively maintained |
| The VM has 3.8 GB of free disk and a burstable CPU | High | Medium | Thumbnails only until the move to the Mac mini; throttled indexing |
| GPT-6 Luna answers when it should abstain | Medium | Medium | Abstention cases in the Phase 4 evaluation; swap the model through configuration |
| Expo Go lacks push notifications | Certain | Low | Push arrives with the EAS build in Phase 5 |
| Duplicate chats when a hidden-user (`@lid`) mapping arrives late | Medium | Low | Add a merge pass (Phase 1 bug-fix work) |

## 11. Environments

| Environment | Server | App | Visual verification |
|---|---|---|---|
| Linux VM (current) | Runs; not linked yet | Type-checks and bundles (Hermes bytecode needs `--no-bytecode` on ARM Linux) | None; depends on screenshots from the owner |
| Mac mini (next) | Runs locally or as a launchd agent | iOS Simulator plus Expo Go on the iPhone | Full: `npx @expo/agent-cli smoke --ios` takes screenshots |

## 12. Costs

| Item | Cost |
|---|---|
| Tailscale, Expo free plan, open-source libraries | $0 |
| Apple Developer Program (Phase 5) | $99 per year |
| GPT-6 Luna at 300 suggestions and 20 questions a day | About $2 per month |
| EmbeddingGemma 2 | $0 (runs locally) |

## 13. Open decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Final name | Sapa, Coo, Quip, Wren, Kabar, Kata, Hum, Pip | Sapa |
| D2 | Which number to link first | Spare or main | Spare, until Phase 1 is verified |
| D3 | Where the server lives | VM now, Mac mini later | Move to the Mac mini in Phase 7, or earlier if disk runs out |
| D4 | Repository licence | None (all rights reserved), MIT, or AGPL | Owner to choose |
