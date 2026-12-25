package main

import (
	"context"
	"path/filepath"
	"testing"
)

func TestStoreSyncAndSearch(t *testing.T) {
	ctx := context.Background()
	s, err := OpenStore(filepath.Join(t.TempDir(), "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	var notified int64
	s.onChange = func(seq int64) { notified = seq }
	chat := "6281234567890@s.whatsapp.net"
	err = s.Tx(ctx, func(tx *Tx) error {
		if err := tx.PutContact(chat, "Budi"); err != nil {
			return err
		}
		if err := tx.EnsureChat(chat, false); err != nil {
			return err
		}
		for i, text := range []string{"nanti aku transfer 500rb ya", "oke siap, makasih!", "Bali trip tanggal 12?"} {
			if _, err := tx.PutMessage(&Message{Chat: chat, ID: string(rune('A' + i)), Sender: chat, TS: int64(1000 + i), Kind: "text", Text: text}, nil); err != nil {
				return err
			}
		}
		return tx.AddUnread(chat, 3)
	})
	if err != nil {
		t.Fatal(err)
	}
	if notified == 0 || notified != s.Seq() {
		t.Fatalf("notified %d, seq %d", notified, s.Seq())
	}
	chats, err := s.Chats(ctx)
	if err != nil || len(chats) != 1 || chats[0].Name != "Budi" || chats[0].Unread != 3 || chats[0].Preview.Text != "Bali trip tanggal 12?" {
		t.Fatalf("chats = %+v, err %v", chats[0], err)
	}
	hits, err := s.Search(ctx, "transf", "", 10)
	if err != nil || len(hits) != 1 || hits[0].ID != "A" {
		t.Fatalf("trigram search: %v %v", hits, err)
	}
	if hits, _ := s.Search(ctx, "ok", "", 10); len(hits) != 1 {
		t.Fatalf("short query fallback: %v", hits)
	}
	// An edit survives a later re-delivery of the original text.
	before := s.Seq()
	_ = s.Tx(ctx, func(tx *Tx) error { return tx.EditMessage(chat, "A", "nanti aku transfer 600rb ya") })
	_ = s.Tx(ctx, func(tx *Tx) error {
		_, err := tx.PutMessage(&Message{Chat: chat, ID: "A", Sender: chat, TS: 1000, Kind: "text", Text: "nanti aku transfer 500rb ya"}, nil)
		return err
	})
	if hits, _ := s.Search(ctx, "600rb", "", 10); len(hits) != 1 {
		t.Fatalf("edited text not searchable: %v", hits)
	}
	c, err := s.ChangesSince(ctx, before, 100)
	if err != nil || len(c.Messages) != 1 || c.Messages[0].Text != "nanti aku transfer 600rb ya" || c.Next != s.Seq() {
		t.Fatalf("changes: %+v %v", c, err)
	}
	// Paging: a limit of 1 reports More and resumes from the last seq.
	c, _ = s.ChangesSince(ctx, 0, 1)
	if !c.More || len(c.Messages) != 1 {
		t.Fatalf("paging: %+v", c)
	}
}

// WhatsApp timestamps are whole seconds, so a page boundary can fall between
// messages that share one. Paging back from the oldest known message must still reach them all.
func TestPagingSharedTimestamps(t *testing.T) {
	ctx := context.Background()
	s, err := OpenStore(filepath.Join(t.TempDir(), "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	const chat = "1@s.whatsapp.net"
	if err := s.Tx(ctx, func(tx *Tx) error {
		if err := tx.EnsureChat(chat, false); err != nil {
			return err
		}
		for i, ts := range []int64{1000, 2000, 2000, 3000, 4000} {
			m := &Message{Chat: chat, ID: string(rune('A' + i)), Sender: chat, TS: ts, Kind: "text", Text: "x"}
			if _, err := tx.PutMessage(m, nil); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	var before int64
	for range 5 {
		ms, err := s.Messages(ctx, chat, before, 3)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range ms {
			seen[m.ID] = true
			if before == 0 || m.TS < before {
				before = m.TS
			}
		}
	}
	if len(seen) != 5 {
		t.Fatalf("paging reached %d of 5 messages", len(seen))
	}
}
