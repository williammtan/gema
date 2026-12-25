package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, a.status()) })
	mux.HandleFunc("GET /api/bootstrap", a.bootstrap)
	mux.HandleFunc("GET /api/changes", a.changes)
	mux.HandleFunc("GET /api/chats", a.chats)
	mux.HandleFunc("GET /api/chats/{jid}/messages", a.messages)
	mux.HandleFunc("POST /api/chats/{jid}/read", a.markRead)
	mux.HandleFunc("POST /api/send", a.send)
	mux.HandleFunc("GET /api/search", a.search)
	mux.HandleFunc("GET /api/media/{jid}/{id}", a.media)
	mux.HandleFunc("POST /api/link/pair", a.pairPhone)
	mux.HandleFunc("GET /api/ws", a.ws)
	if a.web == "" {
		return a.auth(mux)
	}
	root := http.NewServeMux()
	root.Handle("/api/", a.auth(mux))
	root.Handle("/", webApp(a.web))
	return root
}

func (a *App) auth(next http.Handler) http.Handler {
	want := []byte("Bearer " + a.token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := r.Header.Get("Authorization")
		if got == "" && r.URL.Query().Get("token") != "" {
			got = "Bearer " + r.URL.Query().Get("token")
		}
		if subtle.ConstantTimeCompare([]byte(got), want) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type Bootstrap struct {
	Status    Status      `json:"status"`
	Chats     []*Chat     `json:"chats"`
	Messages  []*Message  `json:"messages"`
	Contacts  []*Contact  `json:"contacts"`
	Reactions []*Reaction `json:"reactions"`
	Seq       int64       `json:"seq"`
}

// bootstrap gives a new client every chat, the newest messages of each, and
// the seq to sync from afterwards.
func (a *App) bootstrap(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	seq := a.db.Seq()
	per := intParam(r, "per_chat", 40, 1, 500)
	b := Bootstrap{Status: a.status(), Seq: seq}
	var err error
	if b.Chats, err = a.db.Chats(ctx); err == nil {
		if b.Messages, err = a.db.RecentPerChat(ctx, per); err == nil {
			if b.Contacts, err = a.db.Contacts(ctx, 0); err == nil {
				b.Reactions, err = a.db.Reactions(ctx, 0)
			}
		}
	}
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, b)
}

func (a *App) changes(w http.ResponseWriter, r *http.Request) {
	since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	c, err := a.db.ChangesSince(r.Context(), since, intParam(r, "limit", 2000, 1, 10000))
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, c)
}

func (a *App) chats(w http.ResponseWriter, r *http.Request) {
	chats, err := a.db.Chats(r.Context())
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, chats)
}

func (a *App) messages(w http.ResponseWriter, r *http.Request) {
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	ms, err := a.db.Messages(r.Context(), r.PathValue("jid"), before, intParam(r, "limit", 50, 1, 500))
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, ms)
}

var msgIDRe = regexp.MustCompile(`^[0-9A-F]{16,64}$`)

type sendReq struct {
	Chat     string `json:"chat"`
	Text     string `json:"text"`
	QuotedID string `json:"quoted_id"`
	ID       string `json:"id"` // optional: the client's own ID, so its optimistic copy matches
}

func (a *App) send(w http.ResponseWriter, r *http.Request) {
	var req sendReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Text) == "" {
		http.Error(w, "need chat and text", http.StatusBadRequest)
		return
	}
	jid, err := types.ParseJID(req.Chat)
	if err != nil {
		http.Error(w, "bad chat", http.StatusBadRequest)
		return
	}
	id := strings.ToUpper(req.ID)
	if !msgIDRe.MatchString(id) {
		id = a.cli.GenerateMessageID()
	}
	ctx := r.Context()
	msg := &waE2E.Message{}
	if req.QuotedID != "" {
		q, raw, err := a.db.Message(ctx, req.Chat, req.QuotedID)
		if err != nil {
			http.Error(w, "quoted message not found", http.StatusBadRequest)
			return
		}
		var qm waE2E.Message
		_ = proto.Unmarshal(raw, &qm)
		msg.ExtendedTextMessage = &waE2E.ExtendedTextMessage{
			Text:        proto.String(req.Text),
			ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String(q.ID), Participant: proto.String(q.Sender), QuotedMessage: &qm},
		}
	} else {
		msg.Conversation = proto.String(req.Text)
	}
	m := &Message{Chat: jid.String(), ID: id, Sender: a.me().String(), FromMe: true, TS: time.Now().UnixMilli(),
		Kind: "text", Text: req.Text, QuotedID: req.QuotedID}
	raw, _ := proto.Marshal(msg)
	err = a.db.Tx(ctx, func(t *Tx) error {
		if err := t.EnsureChat(m.Chat, jid.Server == types.GroupServer); err != nil {
			return err
		}
		if _, err := t.PutMessage(m, raw); err != nil {
			return err
		}
		return t.SetUnread(m.Chat, 0)
	})
	if err != nil {
		httpError(w, err)
		return
	}
	if a.demo {
		go a.demoReply(m.Chat, id, req.Text)
		writeJSON(w, m)
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		_, err := a.cli.SendMessage(ctx, jid, msg, whatsmeow.SendRequestExtra{ID: id})
		_ = a.db.Tx(ctx, func(t *Tx) error {
			if err != nil {
				a.log.Warnf("send %s: %v", id, err)
				return t.ForceStatus(m.Chat, id, -1)
			}
			return t.SetStatus(m.Chat, []string{id}, 1)
		})
	}()
	writeJSON(w, m)
}

// markRead sends read receipts for a chat's unread messages and clears its badge.
func (a *App) markRead(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	chatID := r.PathValue("jid")
	chat, err := types.ParseJID(chatID)
	if err != nil {
		http.Error(w, "bad chat", http.StatusBadRequest)
		return
	}
	var unread int
	_ = a.db.r.QueryRowContext(ctx, `SELECT unread FROM chats WHERE jid = ?`, chatID).Scan(&unread)
	if unread > 0 && !a.demo {
		ms, err := a.db.queryMessages(ctx, `SELECT `+msgCols+` FROM messages WHERE chat = ? AND from_me = 0 ORDER BY ts DESC LIMIT ?`, chatID, unread)
		if err == nil {
			bySender := map[string][]types.MessageID{}
			for _, m := range ms {
				bySender[m.Sender] = append(bySender[m.Sender], m.ID)
			}
			for s, ids := range bySender {
				sender, _ := types.ParseJID(s)
				if err := a.cli.MarkRead(ctx, ids, time.Now(), chat, sender); err != nil {
					a.log.Warnf("mark read in %s: %v", chatID, err)
				}
			}
		}
	}
	if err := a.db.Tx(ctx, func(t *Tx) error { return t.SetUnread(chatID, 0) }); err != nil {
		httpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *App) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	hits, err := a.db.Search(r.Context(), q.Get("q"), q.Get("chat"), intParam(r, "limit", 50, 1, 500))
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, hits)
}

// media downloads a message's file from WhatsApp once and serves it from disk after that.
func (a *App) media(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	m, raw, err := a.db.Message(ctx, r.PathValue("jid"), r.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (m.Media == nil || len(raw) == 0)) {
		http.NotFound(w, r)
		return
	} else if err != nil {
		httpError(w, err)
		return
	}
	sum := sha256.Sum256([]byte(m.Chat + "/" + m.ID))
	path := filepath.Join(a.dataDir, "media", hex.EncodeToString(sum[:16]))
	if m.Media.Mime != "" {
		w.Header().Set("Content-Type", m.Media.Mime)
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	if _, err := os.Stat(path); err == nil {
		http.ServeFile(w, r, path)
		return
	}
	var msg waE2E.Message
	if err := proto.Unmarshal(raw, &msg); err != nil {
		httpError(w, err)
		return
	}
	data, err := a.cli.DownloadAny(ctx, &msg)
	if err != nil {
		a.log.Warnf("download %s/%s: %v", m.Chat, m.ID, err)
		http.Error(w, "media is no longer available", http.StatusGone)
		return
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		a.log.Warnf("caching media: %v", err)
	}
	_, _ = w.Write(data)
}

func (a *App) pairPhone(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Phone string `json:"phone"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Phone == "" {
		http.Error(w, "need phone", http.StatusBadRequest)
		return
	}
	if a.cli.Store.ID != nil {
		http.Error(w, "already linked", http.StatusConflict)
		return
	}
	phone := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, req.Phone)
	code, err := a.cli.PairPhone(r.Context(), phone, true, whatsmeow.PairClientChrome, "Chrome (Linux)")
	if err != nil {
		httpError(w, err)
		return
	}
	writeJSON(w, map[string]string{"code": code})
}

// ---- live updates ----

// Hub tells connected apps when there is something new to pull. Each client
// only ever needs the latest seq and status, so slow clients just skip ahead.
type Hub struct {
	mu      sync.Mutex
	clients map[*hubClient]struct{}
	seq     atomic.Int64
	status  atomic.Pointer[Status]
}

type hubClient struct{ wake chan struct{} }

func NewHub() *Hub { return &Hub{clients: map[*hubClient]struct{}{}} }

func (h *Hub) Seq(seq int64) {
	h.seq.Store(seq)
	h.wakeAll()
}

func (h *Hub) Status(s Status) {
	h.status.Store(&s)
	h.wakeAll()
}

func (h *Hub) wakeAll() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		select {
		case c.wake <- struct{}{}:
		default:
		}
	}
}

func (a *App) ws(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(r.Context())
	c := &hubClient{wake: make(chan struct{}, 1)}
	a.hub.mu.Lock()
	a.hub.clients[c] = struct{}{}
	a.hub.mu.Unlock()
	defer func() {
		a.hub.mu.Lock()
		delete(a.hub.clients, c)
		a.hub.mu.Unlock()
	}()
	c.wake <- struct{}{}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ping.C:
			if err := conn.Ping(ctx); err != nil {
				return
			}
		case <-c.wake:
			st := a.status()
			b, _ := json.Marshal(map[string]any{"seq": a.db.Seq(), "status": st})
			wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			err := conn.Write(wctx, websocket.MessageText, b)
			cancel()
			if err != nil {
				return
			}
		}
	}
}

// ---- helpers ----

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func httpError(w http.ResponseWriter, err error) {
	http.Error(w, err.Error(), http.StatusInternalServerError)
}

func intParam(r *http.Request, name string, def, lo, hi int) int {
	n, err := strconv.Atoi(r.URL.Query().Get(name))
	if err != nil {
		return def
	}
	return min(max(n, lo), hi)
}
