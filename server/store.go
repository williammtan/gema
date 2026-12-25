package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	_ "modernc.org/sqlite"
)

// Store is the app's own database: chats, messages, contacts and reactions,
// each row stamped with a global, increasing seq so clients can sync deltas.
type Store struct {
	w        *sql.DB // the single writer connection
	r        *sql.DB // a small pool of readers (WAL lets them run during writes)
	mu       sync.Mutex
	seq      int64
	onChange func(seq int64)
}

const schema = `
CREATE TABLE IF NOT EXISTS chats (
	jid         TEXT PRIMARY KEY,
	name        TEXT NOT NULL DEFAULT '',
	is_group    INTEGER NOT NULL DEFAULT 0,
	last_ts     INTEGER NOT NULL DEFAULT 0,
	unread      INTEGER NOT NULL DEFAULT 0,
	archived    INTEGER NOT NULL DEFAULT 0,
	pinned      INTEGER NOT NULL DEFAULT 0,
	muted_until INTEGER NOT NULL DEFAULT 0,
	seq         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chats_seq ON chats(seq);

CREATE TABLE IF NOT EXISTS messages (
	chat      TEXT NOT NULL,
	id        TEXT NOT NULL,
	sender    TEXT NOT NULL,
	from_me   INTEGER NOT NULL,
	ts        INTEGER NOT NULL,
	kind      TEXT NOT NULL,
	text      TEXT,
	quoted_id TEXT,
	media     TEXT,
	status    INTEGER NOT NULL DEFAULT 0,
	edited    INTEGER NOT NULL DEFAULT 0,
	deleted   INTEGER NOT NULL DEFAULT 0,
	raw       BLOB,
	seq       INTEGER NOT NULL,
	PRIMARY KEY (chat, id)
);
CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages(chat, ts);
CREATE INDEX IF NOT EXISTS messages_seq ON messages(seq);

CREATE TABLE IF NOT EXISTS contacts (
	jid  TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	seq  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_seq ON contacts(seq);

CREATE TABLE IF NOT EXISTS reactions (
	chat   TEXT NOT NULL,
	msg_id TEXT NOT NULL,
	sender TEXT NOT NULL,
	emoji  TEXT NOT NULL,
	ts     INTEGER NOT NULL,
	seq    INTEGER NOT NULL,
	PRIMARY KEY (chat, msg_id, sender)
);
CREATE INDEX IF NOT EXISTS reactions_seq ON reactions(seq);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
	text, content='messages', content_rowid='rowid', tokenize='trigram remove_diacritics 1'
);
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
	INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
	INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF text ON messages BEGIN
	INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
	INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
END;
`

func OpenStore(path string) (*Store, error) {
	dsn := "file:" + path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(10000)&_pragma=synchronous(NORMAL)"
	w, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	w.SetMaxOpenConns(1)
	if _, err := w.Exec(schema); err != nil {
		return nil, fmt.Errorf("schema: %w", err)
	}
	r, err := sql.Open("sqlite", dsn+"&_pragma=query_only(1)")
	if err != nil {
		return nil, err
	}
	r.SetMaxOpenConns(4)
	s := &Store{w: w, r: r}
	err = w.QueryRow(`SELECT max(m) FROM (
		SELECT coalesce(max(seq),0) m FROM chats UNION ALL
		SELECT coalesce(max(seq),0) FROM messages UNION ALL
		SELECT coalesce(max(seq),0) FROM contacts UNION ALL
		SELECT coalesce(max(seq),0) FROM reactions)`).Scan(&s.seq)
	return s, err
}

func (s *Store) Seq() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.seq
}

// Tx runs fn in one write transaction. Every row it writes gets a fresh seq;
// listeners hear about the new high-water mark once it commits.
type Tx struct {
	*sql.Tx
	s       *Store
	next    int64
	changed bool
}

func (t *Tx) nextSeq() int64 {
	t.next++
	t.changed = true
	return t.next
}

func (s *Store) Tx(ctx context.Context, fn func(*Tx) error) error {
	s.mu.Lock()
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	t := &Tx{Tx: tx, s: s, next: s.seq}
	if err := fn(t); err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return err
	}
	if err := tx.Commit(); err != nil {
		s.mu.Unlock()
		return err
	}
	changed := t.changed
	if changed {
		s.seq = t.next
	}
	seq := s.seq
	s.mu.Unlock()
	if changed && s.onChange != nil {
		s.onChange(seq)
	}
	return nil
}

// ---- types sent to clients ----

type Chat struct {
	JID        string   `json:"jid"`
	Name       string   `json:"name"`
	IsGroup    bool     `json:"is_group"`
	LastTS     int64    `json:"last_ts"`
	Unread     int      `json:"unread"`
	Archived   bool     `json:"archived"`
	Pinned     bool     `json:"pinned"`
	MutedUntil int64    `json:"muted_until"`
	Seq        int64    `json:"seq"`
	Preview    *Message `json:"preview,omitempty"`
}

type Media struct {
	Mime     string  `json:"mime,omitempty"`
	Size     uint64  `json:"size,omitempty"`
	Seconds  uint32  `json:"seconds,omitempty"`
	W        uint32  `json:"w,omitempty"`
	H        uint32  `json:"h,omitempty"`
	FileName string  `json:"file_name,omitempty"`
	Pages    uint32  `json:"pages,omitempty"`
	PTT      bool    `json:"ptt,omitempty"`
	GIF      bool    `json:"gif,omitempty"`
	Thumb    []byte  `json:"thumb,omitempty"` // small JPEG, base64 in JSON
	Lat      float64 `json:"lat,omitempty"`
	Lng      float64 `json:"lng,omitempty"`
}

type Message struct {
	Chat     string `json:"chat"`
	ID       string `json:"id"`
	Sender   string `json:"sender"`
	FromMe   bool   `json:"from_me"`
	TS       int64  `json:"ts"` // unix milliseconds
	Kind     string `json:"kind"`
	Text     string `json:"text,omitempty"`
	QuotedID string `json:"quoted_id,omitempty"`
	Media    *Media `json:"media,omitempty"`
	Status   int    `json:"status"` // own messages: 0 pending, 1 sent, 2 delivered, 3 read, -1 failed
	Edited   bool   `json:"edited,omitempty"`
	Deleted  bool   `json:"deleted,omitempty"`
	Seq      int64  `json:"seq"`
}

type Contact struct {
	JID  string `json:"jid"`
	Name string `json:"name"`
	Seq  int64  `json:"seq"`
}

type Reaction struct {
	Chat   string `json:"chat"`
	MsgID  string `json:"msg_id"`
	Sender string `json:"sender"`
	Emoji  string `json:"emoji"` // empty means the reaction was removed
	TS     int64  `json:"ts"`
	Seq    int64  `json:"seq"`
}

// ---- writes ----

func (t *Tx) EnsureChat(jid string, isGroup bool) error {
	_, err := t.Exec(`INSERT INTO chats(jid, is_group, name, seq)
		VALUES (?, ?, coalesce((SELECT name FROM contacts WHERE jid = ?), ''), ?) ON CONFLICT(jid) DO NOTHING`,
		jid, isGroup, jid, t.nextSeq())
	return err
}

// PutMessage inserts or refreshes a message. It reports whether the message is new.
func (t *Tx) PutMessage(m *Message, raw []byte) (bool, error) {
	var exists int
	err := t.QueryRow(`SELECT 1 FROM messages WHERE chat = ? AND id = ?`, m.Chat, m.ID).Scan(&exists)
	if err != nil && err != sql.ErrNoRows {
		return false, err
	}
	var media any
	if m.Media != nil {
		b, _ := json.Marshal(m.Media)
		media = string(b)
	}
	seq := t.nextSeq()
	_, err = t.Exec(`INSERT INTO messages(chat, id, sender, from_me, ts, kind, text, quoted_id, media, status, raw, seq)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(chat, id) DO UPDATE SET
			sender = excluded.sender, ts = excluded.ts, kind = excluded.kind,
			text = CASE WHEN messages.edited THEN messages.text ELSE excluded.text END,
			quoted_id = excluded.quoted_id, media = excluded.media,
			status = max(messages.status, excluded.status),
			raw = coalesce(excluded.raw, messages.raw), seq = excluded.seq`,
		m.Chat, m.ID, m.Sender, m.FromMe, m.TS, m.Kind, nullStr(m.Text), nullStr(m.QuotedID), media, m.Status, raw, seq)
	if err != nil {
		return false, err
	}
	if _, err := t.Exec(`UPDATE chats SET last_ts = max(last_ts, ?), seq = ? WHERE jid = ?`, m.TS, t.nextSeq(), m.Chat); err != nil {
		return false, err
	}
	return exists == 0, nil
}

func (t *Tx) EditMessage(chat, id, text string) error {
	_, err := t.Exec(`UPDATE messages SET text = ?, edited = 1, seq = ? WHERE chat = ? AND id = ?`, text, t.nextSeq(), chat, id)
	return err
}

func (t *Tx) DeleteMessage(chat, id string) error {
	_, err := t.Exec(`UPDATE messages SET text = NULL, media = NULL, raw = NULL, deleted = 1, seq = ? WHERE chat = ? AND id = ?`, t.nextSeq(), chat, id)
	return err
}

func (t *Tx) SetStatus(chat string, ids []string, status int) error {
	for _, id := range ids {
		if _, err := t.Exec(`UPDATE messages SET status = ?, seq = ? WHERE chat = ? AND id = ? AND from_me = 1 AND status < ?`,
			status, t.nextSeq(), chat, id, status); err != nil {
			return err
		}
	}
	return nil
}

func (t *Tx) ForceStatus(chat, id string, status int) error {
	_, err := t.Exec(`UPDATE messages SET status = ?, seq = ? WHERE chat = ? AND id = ?`, status, t.nextSeq(), chat, id)
	return err
}

func (t *Tx) PutReaction(r *Reaction) error {
	_, err := t.Exec(`INSERT INTO reactions(chat, msg_id, sender, emoji, ts, seq) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(chat, msg_id, sender) DO UPDATE SET emoji = excluded.emoji, ts = excluded.ts, seq = excluded.seq
		WHERE excluded.ts >= reactions.ts`,
		r.Chat, r.MsgID, r.Sender, r.Emoji, r.TS, t.nextSeq())
	return err
}

func (t *Tx) AddUnread(chat string, n int) error {
	_, err := t.Exec(`UPDATE chats SET unread = unread + ?, seq = ? WHERE jid = ?`, n, t.nextSeq(), chat)
	return err
}

func (t *Tx) SetUnread(chat string, n int) error {
	_, err := t.Exec(`UPDATE chats SET unread = ?, seq = ? WHERE jid = ? AND unread != ?`, n, t.nextSeq(), chat, n)
	return err
}

func (t *Tx) SetChatFlag(chat, column string, value int64) error {
	switch column {
	case "archived", "pinned", "muted_until", "is_group":
	default:
		return fmt.Errorf("bad column %q", column)
	}
	_, err := t.Exec(`UPDATE chats SET `+column+` = ?, seq = ? WHERE jid = ? AND `+column+` != ?`, value, t.nextSeq(), chat, value)
	return err
}

// SetChatName names a chat. Group names always win; for direct chats the
// contact's name is used, so callers pass force=false for those.
func (t *Tx) SetChatName(chat, name string) error {
	if name == "" {
		return nil
	}
	_, err := t.Exec(`UPDATE chats SET name = ?, seq = ? WHERE jid = ? AND name != ?`, name, t.nextSeq(), chat, name)
	return err
}

func (t *Tx) PutContact(jid, name string) error {
	if name == "" {
		return nil
	}
	if _, err := t.Exec(`INSERT INTO contacts(jid, name, seq) VALUES (?, ?, ?)
		ON CONFLICT(jid) DO UPDATE SET name = excluded.name, seq = excluded.seq WHERE contacts.name != excluded.name`,
		jid, name, t.nextSeq()); err != nil {
		return err
	}
	// A direct chat is named after its contact.
	_, err := t.Exec(`UPDATE chats SET name = ?, seq = ? WHERE jid = ? AND is_group = 0 AND name != ?`, name, t.nextSeq(), jid, name)
	return err
}

// ---- reads ----

const msgCols = `chat, id, sender, from_me, ts, kind, coalesce(text,''), coalesce(quoted_id,''), coalesce(media,''), status, edited, deleted, seq`

func scanMessage(sc interface{ Scan(...any) error }) (*Message, error) {
	var m Message
	var media string
	if err := sc.Scan(&m.Chat, &m.ID, &m.Sender, &m.FromMe, &m.TS, &m.Kind, &m.Text, &m.QuotedID, &media, &m.Status, &m.Edited, &m.Deleted, &m.Seq); err != nil {
		return nil, err
	}
	if media != "" {
		m.Media = &Media{}
		_ = json.Unmarshal([]byte(media), m.Media)
	}
	return &m, nil
}

func (s *Store) queryMessages(ctx context.Context, q string, args ...any) ([]*Message, error) {
	rows, err := s.r.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

const chatCols = `jid, name, is_group, last_ts, unread, archived, pinned, muted_until, seq`

func (s *Store) queryChats(ctx context.Context, q string, args ...any) ([]*Chat, error) {
	rows, err := s.r.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Chat{}
	for rows.Next() {
		var c Chat
		if err := rows.Scan(&c.JID, &c.Name, &c.IsGroup, &c.LastTS, &c.Unread, &c.Archived, &c.Pinned, &c.MutedUntil, &c.Seq); err != nil {
			return nil, err
		}
		out = append(out, &c)
	}
	return out, rows.Err()
}

func (s *Store) Chats(ctx context.Context) ([]*Chat, error) {
	chats, err := s.queryChats(ctx, `SELECT `+chatCols+` FROM chats WHERE last_ts > 0 ORDER BY last_ts DESC`)
	if err != nil {
		return nil, err
	}
	for _, c := range chats {
		ms, err := s.queryMessages(ctx, `SELECT `+msgCols+` FROM messages WHERE chat = ? ORDER BY ts DESC LIMIT 1`, c.JID)
		if err != nil {
			return nil, err
		}
		if len(ms) > 0 {
			c.Preview = ms[0]
		}
	}
	return chats, nil
}

// beforeTS is inclusive: timestamps are whole seconds, so messages sharing the
// boundary second would otherwise be skipped. Clients drop the repeats by ID.
func (s *Store) Messages(ctx context.Context, chat string, beforeTS int64, limit int) ([]*Message, error) {
	if beforeTS <= 0 {
		beforeTS = 1 << 62
	}
	return s.queryMessages(ctx, `SELECT `+msgCols+` FROM messages WHERE chat = ? AND ts <= ? ORDER BY ts DESC LIMIT ?`, chat, beforeTS, limit)
}

func (s *Store) Message(ctx context.Context, chat, id string) (*Message, []byte, error) {
	row := s.r.QueryRowContext(ctx, `SELECT `+msgCols+`, raw FROM messages WHERE chat = ? AND id = ?`, chat, id)
	var m Message
	var media string
	var raw []byte
	err := row.Scan(&m.Chat, &m.ID, &m.Sender, &m.FromMe, &m.TS, &m.Kind, &m.Text, &m.QuotedID, &media, &m.Status, &m.Edited, &m.Deleted, &m.Seq, &raw)
	if err != nil {
		return nil, nil, err
	}
	if media != "" {
		m.Media = &Media{}
		_ = json.Unmarshal([]byte(media), m.Media)
	}
	return &m, raw, nil
}

// RecentPerChat returns the newest n messages of every chat, for a client's first sync.
func (s *Store) RecentPerChat(ctx context.Context, n int) ([]*Message, error) {
	return s.queryMessages(ctx, `SELECT `+msgCols+` FROM (
		SELECT *, row_number() OVER (PARTITION BY chat ORDER BY ts DESC) rn FROM messages
	) WHERE rn <= ?`, n)
}

func (s *Store) Contacts(ctx context.Context, since int64) ([]*Contact, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT jid, name, seq FROM contacts WHERE seq > ?`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Contact{}
	for rows.Next() {
		var c Contact
		if err := rows.Scan(&c.JID, &c.Name, &c.Seq); err != nil {
			return nil, err
		}
		out = append(out, &c)
	}
	return out, rows.Err()
}

func (s *Store) Reactions(ctx context.Context, since int64) ([]*Reaction, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT chat, msg_id, sender, emoji, ts, seq FROM reactions WHERE seq > ?`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Reaction{}
	for rows.Next() {
		var r Reaction
		if err := rows.Scan(&r.Chat, &r.MsgID, &r.Sender, &r.Emoji, &r.TS, &r.Seq); err != nil {
			return nil, err
		}
		out = append(out, &r)
	}
	return out, rows.Err()
}

type Changes struct {
	Chats     []*Chat     `json:"chats"`
	Messages  []*Message  `json:"messages"`
	Contacts  []*Contact  `json:"contacts"`
	Reactions []*Reaction `json:"reactions"`
	Next      int64       `json:"next"`
	More      bool        `json:"more"`
}

// ChangesSince returns everything written after seq. Messages come in pages;
// when More is set the client asks again from Next.
func (s *Store) ChangesSince(ctx context.Context, since int64, limit int) (*Changes, error) {
	head := s.Seq()
	c := &Changes{Next: head}
	var err error
	if c.Messages, err = s.queryMessages(ctx, `SELECT `+msgCols+` FROM messages WHERE seq > ? ORDER BY seq LIMIT ?`, since, limit); err != nil {
		return nil, err
	}
	if len(c.Messages) == limit {
		c.More = true
		c.Next = c.Messages[len(c.Messages)-1].Seq
	}
	if c.Chats, err = s.queryChats(ctx, `SELECT `+chatCols+` FROM chats WHERE seq > ? AND seq <= ?`, since, c.Next); err != nil {
		return nil, err
	}
	if c.Contacts, err = s.Contacts(ctx, since); err != nil {
		return nil, err
	}
	if c.Reactions, err = s.Reactions(ctx, since); err != nil {
		return nil, err
	}
	return c, nil
}

type Hit struct {
	*Message
	Snippet string `json:"snippet"`
}

func (s *Store) Search(ctx context.Context, q, chat string, limit int) ([]*Hit, error) {
	q = strings.TrimSpace(q)
	if q == "" {
		return []*Hit{}, nil
	}
	var where string
	var args []any
	if len([]rune(q)) >= 3 {
		// The trigram index needs three characters; quote the query so it is matched as text.
		where = `rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)`
		args = append(args, `"`+strings.ReplaceAll(q, `"`, `""`)+`"`)
	} else {
		where = `text LIKE ? ESCAPE '\'`
		esc := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
		args = append(args, "%"+esc+"%")
	}
	if chat != "" {
		where += ` AND chat = ?`
		args = append(args, chat)
	}
	args = append(args, limit)
	ms, err := s.queryMessages(ctx, `SELECT `+msgCols+` FROM messages WHERE deleted = 0 AND `+where+` ORDER BY ts DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	hits := make([]*Hit, len(ms))
	for i, m := range ms {
		hits[i] = &Hit{Message: m, Snippet: snippet(m.Text, q, 90)}
	}
	return hits, nil
}

// snippet cuts text to about width runes around the first match of q.
func snippet(text, q string, width int) string {
	r := []rune(text)
	if len(r) <= width {
		return text
	}
	i := strings.Index(strings.ToLower(text), strings.ToLower(q))
	start := 0
	if i > 0 {
		start = len([]rune(text[:i])) - width/3
		if start < 0 {
			start = 0
		}
	}
	end := start + width
	if end > len(r) {
		end = len(r)
		start = max(0, end-width)
	}
	out := string(r[start:end])
	if start > 0 {
		out = "…" + out
	}
	if end < len(r) {
		out += "…"
	}
	return out
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
