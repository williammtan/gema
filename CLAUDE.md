# Gema

Personal WhatsApp client: a Go server (`server/`) linked to WhatsApp as a companion device, and an Expo iPhone app (`app/`).

- Read `HANDOUT.md` first (current state and next tasks), then `PLAN.md` (requirements, architecture, phases).
- Expo work: follow `app/AGENTS.md`. Use `npx @expo/agent-cli` for installs, docs, typecheck, lint and `smoke --ios`. Verify UI changes with Simulator screenshots before calling them done.
- Server: `gofmt`, `go vet ./...` and `go test ./...` must pass.
- The repo is public. Never commit tokens, API keys, `.env` files, databases or media. Use a spare WhatsApp number for testing.
- After finishing a phase or a significant task, update the status in `PLAN.md` §8 and the state in `HANDOUT.md`.
