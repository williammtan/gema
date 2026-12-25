package main

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Demo mode serves made-up chats without a WhatsApp account, so the app can
// be shown and developed against realistic data. Every name and number here
// is fictional.

const demoMe = "6280000000000@s.whatsapp.net"

type demoMsg struct {
	from  string // contact key, or "me"
	ago   time.Duration
	kind  string
	text  string
	media *Media
	react string // an emoji the other side added
}

type demoChat struct {
	jid, name string
	group     bool
	unread    int
	pinned    bool
	archived  bool
	muted     bool
	msgs      []demoMsg
}

func (a *App) seedDemo(ctx context.Context) error {
	var n int
	_ = a.db.r.QueryRowContext(ctx, `SELECT count(*) FROM messages`).Scan(&n)
	if n > 0 {
		return nil
	}
	people := map[string][2]string{
		"rina":   {"628120000001@s.whatsapp.net", "Rina"},
		"budi":   {"628120000002@s.whatsapp.net", "Budi Santoso"},
		"sarah":  {"628120000003@s.whatsapp.net", "Sarah Lim"},
		"andi":   {"628120000004@s.whatsapp.net", "Andi"},
		"mama":   {"628120000005@s.whatsapp.net", "Mama"},
		"dimas":  {"628120000006@s.whatsapp.net", "Dimas"},
		"clinic": {"628120000007@s.whatsapp.net", "Senyum Dental Clinic"},
		"maya":   {"628120000008@s.whatsapp.net", "Maya"},
	}
	h := time.Hour
	d := 24 * time.Hour
	chats := []demoChat{
		{jid: people["rina"][0], unread: 2, pinned: true, msgs: []demoMsg{
			{from: "rina", ago: 2*d + 3*h, text: "Jadi makan malam Jumat?"},
			{from: "me", ago: 2*d + 2*h, text: "Jadi dong. Yang ramen di Senopati?"},
			{from: "rina", ago: 2*d + 2*h - 5*time.Minute, text: "Yesss 🍜", react: "❤️"},
			{from: "me", ago: 26 * time.Minute, text: "Aku udah otw, 10 menit lagi sampai"},
			{from: "rina", ago: 4 * time.Minute, text: "Oke! Aku udah di meja deket jendela"},
			{from: "rina", ago: 3 * time.Minute, text: "Mau aku pesenin dulu?"},
		}},
		{jid: people["budi"][0], msgs: []demoMsg{
			{from: "budi", ago: 9 * d, text: "Bro sorry banget, bisa pinjem dulu buat bayar kos? Nanti aku transfer 500rb tanggal 28 ya"},
			{from: "me", ago: 9*d - 40*time.Minute, text: "Santai, udah aku kirim"},
			{from: "budi", ago: 9*d - 50*time.Minute, text: "Makasih banyak 🙏"},
			{from: "budi", ago: 1*d + 4*h, text: "Btw jadi nonton bola Minggu?"},
			{from: "me", ago: 1*d + 3*h, text: "Jadi, di tempat Dimas"},
		}},
		{jid: "120363000000000001@g.us", name: "Bali Trip 2027 🌴", group: true, unread: 5, msgs: []demoMsg{
			{from: "maya", ago: 3 * d, text: "Ok guys, tanggal berapa fix nya?"},
			{from: "dimas", ago: 3*d - h, text: "12–16 Jan gimana? Tiket lagi murah"},
			{from: "sarah", ago: 3*d - 70*time.Minute, text: "12-16 works for me 👍"},
			{from: "me", ago: 2 * d, text: "Aku bisa, tapi baru bisa terbang malam tanggal 12"},
			{from: "maya", ago: 5 * h, text: "Villa di Canggu udah aku booking, Rp 4.2jt total untuk 4 malam"},
			{from: "maya", ago: 5*h - time.Minute, kind: "document", text: "", media: &Media{Mime: "application/pdf", FileName: "Villa booking - Canggu.pdf", Pages: 2, Size: 248_000}},
			{from: "dimas", ago: 40 * time.Minute, text: "Mantap. Jadi per orang 1.05jt ya"},
			{from: "sarah", ago: 35 * time.Minute, text: "Transfer ke siapa?"},
			{from: "maya", ago: 30 * time.Minute, text: "Ke aku aja, BCA nanti aku kirim"},
		}},
		{jid: people["sarah"][0], msgs: []demoMsg{
			{from: "sarah", ago: 6 * h, text: "Hey! Are you free for a quick call about the deck tomorrow?"},
			{from: "me", ago: 5 * h, text: "Sure, 10am works?"},
			{from: "sarah", ago: 5*h - 10*time.Minute, text: "Perfect, I'll send an invite", react: "👍"},
		}},
		{jid: "120363000000000002@g.us", name: "Keluarga 🏠", group: true, unread: 3, muted: true, msgs: []demoMsg{
			{from: "mama", ago: 8 * h, text: "Jangan lupa Minggu makan siang di rumah ya semua"},
			{from: "andi", ago: 7 * h, text: "Siap Ma"},
			{from: "mama", ago: 2 * h, kind: "image", text: "Kue nya udah jadi 😋", media: &Media{Mime: "image/jpeg", W: 900, H: 1200}},
			{from: "mama", ago: 2*h - time.Minute, kind: "audio", media: &Media{Mime: "audio/ogg", Seconds: 24, PTT: true}},
			{from: "andi", ago: 90 * time.Minute, text: "Wah enak banget kayaknya"},
		}},
		{jid: people["clinic"][0], msgs: []demoMsg{
			{from: "clinic", ago: 4 * d, text: "Halo, mengingatkan jadwal kontrol gigi Anda hari Kamis, 2 Januari pukul 15.00. Balas YA untuk konfirmasi."},
			{from: "me", ago: 4*d - 40*time.Minute, text: "YA"},
			{from: "clinic", ago: 4*d - 50*time.Minute, kind: "document", media: &Media{Mime: "application/pdf", FileName: "Invoice-INV-20261221.pdf", Pages: 1, Size: 86_000}},
		}},
		{jid: people["andi"][0], msgs: []demoMsg{
			{from: "andi", ago: 11 * d, text: "Kak, password wifi rumah apa ya?"},
			{from: "me", ago: 11*d - 10*time.Minute, text: "Ada di belakang router 😄"},
		}},
		{jid: "628120000099@s.whatsapp.net", name: "Promo Store", archived: true, msgs: []demoMsg{
			{from: "promo", ago: 20 * d, text: "Diskon akhir tahun hingga 70%! Cek sekarang."},
		}},
	}

	now := time.Now()
	return a.db.Tx(ctx, func(t *Tx) error {
		for _, p := range people {
			if err := t.PutContact(p[0], p[1]); err != nil {
				return err
			}
		}
		for ci, c := range chats {
			if err := t.EnsureChat(c.jid, c.group); err != nil {
				return err
			}
			if c.name != "" {
				if err := t.SetChatName(c.jid, c.name); err != nil {
					return err
				}
			}
			for i, m := range c.msgs {
				sender := demoMe
				if m.from != "me" {
					if p, ok := people[m.from]; ok {
						sender = p[0]
					} else {
						sender = c.jid
					}
				}
				kind := m.kind
				if kind == "" {
					kind = "text"
				}
				if kind == "image" && m.media != nil {
					m.media.Thumb = demoThumb(ci)
				}
				status := 0
				if m.from == "me" {
					status = 3
				}
				msg := &Message{Chat: c.jid, ID: fmt.Sprintf("DEMO%02d%03d", ci, i), Sender: sender, FromMe: m.from == "me",
					TS: now.Add(-m.ago).UnixMilli(), Kind: kind, Text: m.text, Media: m.media, Status: status}
				if _, err := t.PutMessage(msg, nil); err != nil {
					return err
				}
				if m.react != "" {
					if err := t.PutReaction(&Reaction{Chat: c.jid, MsgID: msg.ID, Sender: demoMe, Emoji: m.react, TS: msg.TS + 60_000}); err != nil {
						return err
					}
				}
			}
			if err := t.SetUnread(c.jid, c.unread); err != nil {
				return err
			}
			if err := t.SetChatFlag(c.jid, "pinned", b2i(c.pinned)); err != nil {
				return err
			}
			if err := t.SetChatFlag(c.jid, "archived", b2i(c.archived)); err != nil {
				return err
			}
			if c.muted {
				if err := t.SetChatFlag(c.jid, "muted_until", -1); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// demoReply plays the other side of a direct chat after a demo send:
// delivered, read, typing, then a short answer.
func (a *App) demoReply(chat, id, text string) {
	ctx := context.Background()
	step := func(delay time.Duration, fn func(*Tx) error) {
		time.Sleep(delay)
		if err := a.db.Tx(ctx, fn); err != nil {
			a.log.Warnf("demo: %v", err)
		}
	}
	step(400*time.Millisecond, func(t *Tx) error { return t.SetStatus(chat, []string{id}, 1) })
	step(600*time.Millisecond, func(t *Tx) error { return t.SetStatus(chat, []string{id}, 2) })
	step(1200*time.Millisecond, func(t *Tx) error { return t.SetStatus(chat, []string{id}, 3) })
	if strings.HasSuffix(chat, "@g.us") {
		return
	}
	reply := "👍"
	switch {
	case strings.Contains(strings.ToLower(text), "?"):
		reply = "Hmm bentar aku cek dulu ya"
	case len(text) > 40:
		reply = "Oke noted, makasih!"
	}
	step(1500*time.Millisecond, func(t *Tx) error {
		_, err := t.PutMessage(&Message{Chat: chat, ID: a.cli.GenerateMessageID(), Sender: chat, TS: time.Now().UnixMilli(),
			Kind: "text", Text: reply}, nil)
		return err
	})
}

// demoThumb draws a small warm gradient to stand in for a photo.
func demoThumb(seed int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, 36, 48))
	for y := 0; y < 48; y++ {
		for x := 0; x < 36; x++ {
			img.Set(x, y, color.RGBA{uint8(230 - y*2), uint8(170 + x + seed*7), uint8(120 + y), 255})
		}
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 70})
	return buf.Bytes()
}

// webApp serves the app's web build next to the API. Unknown paths get
// index.html, so the app's own router handles them.
func webApp(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// expo-sqlite's WebAssembly build needs SharedArrayBuffer, which needs isolation.
		w.Header().Set("Cross-Origin-Embedder-Policy", "credentialless")
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		p := filepath.Join(dir, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(p); err != nil || st.IsDir() {
			if _, err := os.Stat(filepath.Join(p, "index.html")); err != nil {
				http.ServeFile(w, r, filepath.Join(dir, "index.html"))
				return
			}
		}
		files.ServeHTTP(w, r)
	})
}
