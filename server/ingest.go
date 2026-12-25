package main

import (
	"context"
	"fmt"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func (a *App) handleEvent(evt any) {
	ctx := context.Background()
	var err error
	switch v := evt.(type) {
	case *events.Message:
		err = a.ingestMessages(ctx, []*events.Message{v}, true)
	case *events.HistorySync:
		err = a.ingestHistory(ctx, v)
	case *events.Receipt:
		err = a.ingestReceipt(ctx, v)
	case *events.PushName:
		err = a.db.Tx(ctx, func(t *Tx) error { return a.putContactName(ctx, t, v.JID) })
	case *events.Contact:
		err = a.db.Tx(ctx, func(t *Tx) error { return a.putContactName(ctx, t, v.JID) })
	case *events.GroupInfo:
		if v.Name != nil {
			err = a.db.Tx(ctx, func(t *Tx) error {
				if err := t.EnsureChat(v.JID.String(), true); err != nil {
					return err
				}
				return t.SetChatName(v.JID.String(), v.Name.Name)
			})
		}
	case *events.JoinedGroup:
		err = a.db.Tx(ctx, func(t *Tx) error {
			if err := t.EnsureChat(v.JID.String(), true); err != nil {
				return err
			}
			return t.SetChatName(v.JID.String(), v.Name)
		})
	case *events.Archive:
		err = a.setFlag(ctx, v.JID, "archived", b2i(v.Action.GetArchived()))
	case *events.Pin:
		err = a.setFlag(ctx, v.JID, "pinned", b2i(v.Action.GetPinned()))
	case *events.Mute:
		until := int64(0)
		if v.Action.GetMuted() {
			until = v.Action.GetMuteEndTimestamp()
			if until <= 0 {
				until = -1 // muted forever
			}
		}
		err = a.setFlag(ctx, v.JID, "muted_until", until)
	case *events.MarkChatAsRead:
		if v.Action.GetRead() {
			err = a.db.Tx(ctx, func(t *Tx) error { return t.SetUnread(a.norm(ctx, v.JID).String(), 0) })
		}
	case *events.Connected:
		a.log.Infof("connected to WhatsApp")
		go a.refreshNames(context.Background())
		a.hub.Status(a.status())
	case *events.Disconnected, *events.LoggedOut, *events.PairSuccess:
		a.log.Infof("connection event: %T", v)
		a.hub.Status(a.status())
	}
	if err != nil {
		a.log.Errorf("handling %T: %v", evt, err)
	}
}

func (a *App) setFlag(ctx context.Context, jid types.JID, col string, val int64) error {
	chat := a.norm(ctx, jid)
	return a.db.Tx(ctx, func(t *Tx) error {
		if err := t.EnsureChat(chat.String(), chat.Server == types.GroupServer); err != nil {
			return err
		}
		return t.SetChatFlag(chat.String(), col, val)
	})
}

// norm maps a hidden-user (LID) address to the phone-number address when the
// mapping is known, so one person always has one chat.
func (a *App) norm(ctx context.Context, jid types.JID) types.JID {
	jid = jid.ToNonAD()
	if jid.Server == types.HiddenUserServer {
		if pn, err := a.cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
			return pn.ToNonAD()
		}
	}
	return jid
}

func (a *App) me() types.JID {
	if a.demo {
		return types.NewJID("6280000000000", types.DefaultUserServer)
	}
	if a.cli.Store.ID == nil {
		return types.EmptyJID
	}
	return a.cli.Store.ID.ToNonAD()
}

func skipChat(jid types.JID) bool {
	return jid.Server == types.BroadcastServer || jid.Server == types.NewsletterServer || jid.IsEmpty()
}

func (a *App) ingestMessages(ctx context.Context, evts []*events.Message, live bool) error {
	return a.db.Tx(ctx, func(t *Tx) error {
		for _, evt := range evts {
			if err := a.ingestOne(ctx, t, evt, live, 0); err != nil {
				return err
			}
		}
		return nil
	})
}

func (a *App) ingestOne(ctx context.Context, t *Tx, evt *events.Message, live bool, status int) error {
	info := evt.Info
	chat := a.norm(ctx, info.Chat)
	if skipChat(chat) {
		return nil
	}
	sender := a.norm(ctx, info.Sender)
	if info.IsFromMe {
		sender = a.me()
	} else if sender.Server == types.HiddenUserServer && !info.SenderAlt.IsEmpty() {
		sender = info.SenderAlt.ToNonAD()
	}
	chatID := chat.String()
	if err := t.EnsureChat(chatID, chat.Server == types.GroupServer); err != nil {
		return err
	}
	if !info.IsFromMe && info.PushName != "" {
		if err := a.putContactName(ctx, t, sender); err != nil {
			return err
		}
	}
	m := evt.Message
	if m == nil {
		return nil
	}
	ts := info.Timestamp.UnixMilli()

	if r := m.GetReactionMessage(); r != nil {
		return t.PutReaction(&Reaction{Chat: chatID, MsgID: r.GetKey().GetID(), Sender: sender.String(), Emoji: r.GetText(), TS: ts})
	}
	if p := m.GetProtocolMessage(); p != nil {
		switch p.GetType() {
		case waE2E.ProtocolMessage_REVOKE:
			return t.DeleteMessage(chatID, p.GetKey().GetID())
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			_, text, _, _ := extract(p.GetEditedMessage())
			return t.EditMessage(chatID, p.GetKey().GetID(), text)
		}
		return nil
	}

	kind, text, quoted, media := extract(m)
	if kind == "" {
		return nil
	}
	if evt.IsViewOnce {
		kind, text, media = "view_once", "", nil
	}
	if info.IsFromMe && status == 0 {
		status = 1 // it reached the server, since we are hearing about it
	}
	raw, _ := proto.Marshal(m)
	isNew, err := t.PutMessage(&Message{
		Chat: chatID, ID: info.ID, Sender: sender.String(), FromMe: info.IsFromMe, TS: ts,
		Kind: kind, Text: text, QuotedID: quoted, Media: media, Status: status,
	}, raw)
	if err != nil {
		return err
	}
	if live && isNew && !info.IsFromMe {
		return t.AddUnread(chatID, 1)
	}
	if live && info.IsFromMe {
		// Writing in a chat from another device means it has been read there.
		return t.SetUnread(chatID, 0)
	}
	return nil
}

// extract turns a WhatsApp message into a kind, its text or caption, the ID of
// the message it quotes, and media details.
func extract(m *waE2E.Message) (kind, text, quoted string, media *Media) {
	if m == nil {
		return
	}
	switch {
	case m.GetConversation() != "":
		return "text", m.GetConversation(), "", nil
	case m.GetExtendedTextMessage() != nil:
		x := m.GetExtendedTextMessage()
		return "text", x.GetText(), x.GetContextInfo().GetStanzaID(), nil
	case m.GetImageMessage() != nil:
		x := m.GetImageMessage()
		return "image", x.GetCaption(), x.GetContextInfo().GetStanzaID(), &Media{
			Mime: x.GetMimetype(), Size: x.GetFileLength(), W: x.GetWidth(), H: x.GetHeight(), Thumb: x.GetJPEGThumbnail()}
	case m.GetVideoMessage() != nil:
		x := m.GetVideoMessage()
		return "video", x.GetCaption(), x.GetContextInfo().GetStanzaID(), &Media{
			Mime: x.GetMimetype(), Size: x.GetFileLength(), W: x.GetWidth(), H: x.GetHeight(),
			Seconds: x.GetSeconds(), GIF: x.GetGifPlayback(), Thumb: x.GetJPEGThumbnail()}
	case m.GetPtvMessage() != nil:
		x := m.GetPtvMessage()
		return "video", x.GetCaption(), x.GetContextInfo().GetStanzaID(), &Media{
			Mime: x.GetMimetype(), Size: x.GetFileLength(), Seconds: x.GetSeconds(), Thumb: x.GetJPEGThumbnail()}
	case m.GetAudioMessage() != nil:
		x := m.GetAudioMessage()
		return "audio", "", x.GetContextInfo().GetStanzaID(), &Media{
			Mime: x.GetMimetype(), Size: x.GetFileLength(), Seconds: x.GetSeconds(), PTT: x.GetPTT()}
	case m.GetDocumentMessage() != nil:
		x := m.GetDocumentMessage()
		name := x.GetFileName()
		if name == "" {
			name = x.GetTitle()
		}
		return "document", x.GetCaption(), x.GetContextInfo().GetStanzaID(), &Media{
			Mime: x.GetMimetype(), Size: x.GetFileLength(), FileName: name, Pages: x.GetPageCount(), Thumb: x.GetJPEGThumbnail()}
	case m.GetStickerMessage() != nil:
		x := m.GetStickerMessage()
		return "sticker", "", x.GetContextInfo().GetStanzaID(), &Media{Mime: x.GetMimetype(), W: x.GetWidth(), H: x.GetHeight()}
	case m.GetLocationMessage() != nil:
		x := m.GetLocationMessage()
		return "location", joinNonEmpty(x.GetName(), x.GetAddress()), x.GetContextInfo().GetStanzaID(), &Media{
			Lat: x.GetDegreesLatitude(), Lng: x.GetDegreesLongitude(), Thumb: x.GetJPEGThumbnail()}
	case m.GetLiveLocationMessage() != nil:
		x := m.GetLiveLocationMessage()
		return "location", x.GetCaption(), x.GetContextInfo().GetStanzaID(), &Media{
			Lat: x.GetDegreesLatitude(), Lng: x.GetDegreesLongitude(), Thumb: x.GetJPEGThumbnail()}
	case m.GetContactMessage() != nil:
		x := m.GetContactMessage()
		return "contact", x.GetDisplayName(), x.GetContextInfo().GetStanzaID(), nil
	case m.GetContactsArrayMessage() != nil:
		x := m.GetContactsArrayMessage()
		return "contact", fmt.Sprintf("%s (%d contacts)", x.GetDisplayName(), len(x.GetContacts())), x.GetContextInfo().GetStanzaID(), nil
	case m.GetPollCreationMessage() != nil || m.GetPollCreationMessageV2() != nil || m.GetPollCreationMessageV3() != nil || m.GetPollCreationMessageV5() != nil:
		x := m.GetPollCreationMessage()
		for _, alt := range []*waE2E.PollCreationMessage{m.GetPollCreationMessageV2(), m.GetPollCreationMessageV3(), m.GetPollCreationMessageV5()} {
			if x == nil {
				x = alt
			}
		}
		text := x.GetName()
		for _, o := range x.GetOptions() {
			text += "\n• " + o.GetOptionName()
		}
		return "poll", text, x.GetContextInfo().GetStanzaID(), nil
	case m.GetEventMessage() != nil:
		x := m.GetEventMessage()
		return "event", joinNonEmpty(x.GetName(), x.GetDescription()), x.GetContextInfo().GetStanzaID(), nil
	case m.GetGroupInviteMessage() != nil:
		x := m.GetGroupInviteMessage()
		return "invite", joinNonEmpty(x.GetGroupName(), x.GetCaption()), x.GetContextInfo().GetStanzaID(), nil
	}
	return "", "", "", nil
}

func joinNonEmpty(parts ...string) string {
	out := ""
	for _, p := range parts {
		if p == "" {
			continue
		}
		if out != "" {
			out += " · "
		}
		out += p
	}
	return out
}

func (a *App) ingestHistory(ctx context.Context, h *events.HistorySync) error {
	d := h.Data
	a.log.Infof("history sync: type %s, %d conversations, progress %d%%", d.GetSyncType(), len(d.GetConversations()), d.GetProgress())
	a.historyProgress.Store(int64(d.GetProgress()))
	return a.db.Tx(ctx, func(t *Tx) error {
		for _, p := range d.GetPushnames() {
			jid, err := types.ParseJID(p.GetID())
			if err == nil && p.GetPushname() != "" {
				if err := a.putContactName(ctx, t, a.norm(ctx, jid)); err != nil {
					return err
				}
			}
		}
		for _, conv := range d.GetConversations() {
			raw := conv.GetID()
			if conv.GetPnJID() != "" {
				raw = conv.GetPnJID()
			}
			jid, err := types.ParseJID(raw)
			if err != nil {
				continue
			}
			chat := a.norm(ctx, jid)
			if skipChat(chat) {
				continue
			}
			chatID := chat.String()
			if err := t.EnsureChat(chatID, chat.Server == types.GroupServer); err != nil {
				return err
			}
			if chat.Server == types.GroupServer {
				name := conv.GetName()
				if name == "" {
					name = conv.GetDisplayName()
				}
				if err := t.SetChatName(chatID, name); err != nil {
					return err
				}
			}
			if err := t.SetUnread(chatID, int(conv.GetUnreadCount())); err != nil {
				return err
			}
			if err := t.SetChatFlag(chatID, "archived", b2i(conv.GetArchived())); err != nil {
				return err
			}
			if err := t.SetChatFlag(chatID, "pinned", b2i(conv.GetPinned() > 0)); err != nil {
				return err
			}
			if mute := int64(conv.GetMuteEndTime()); mute != 0 {
				if err := t.SetChatFlag(chatID, "muted_until", mute); err != nil {
					return err
				}
			}
			for _, hm := range conv.GetMessages() {
				wm := hm.GetMessage()
				if wm == nil || wm.GetMessage() == nil {
					continue
				}
				evt, err := a.cli.ParseWebMessage(jid, wm)
				if err != nil {
					continue
				}
				if err := a.ingestOne(ctx, t, evt, false, webStatus(wm.GetStatus())); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func webStatus(s waWeb.WebMessageInfo_Status) int {
	switch s {
	case waWeb.WebMessageInfo_SERVER_ACK:
		return 1
	case waWeb.WebMessageInfo_DELIVERY_ACK:
		return 2
	case waWeb.WebMessageInfo_READ, waWeb.WebMessageInfo_PLAYED:
		return 3
	}
	return 0
}

func (a *App) ingestReceipt(ctx context.Context, r *events.Receipt) error {
	chat := a.norm(ctx, r.Chat).String()
	return a.db.Tx(ctx, func(t *Tx) error {
		if r.IsFromMe {
			// We read these on another device (usually the phone).
			if r.Type == types.ReceiptTypeRead || r.Type == types.ReceiptTypeReadSelf {
				return t.SetUnread(chat, 0)
			}
			return nil
		}
		switch r.Type {
		case types.ReceiptTypeDelivered:
			return t.SetStatus(chat, r.MessageIDs, 2)
		case types.ReceiptTypeRead, types.ReceiptTypePlayed:
			return t.SetStatus(chat, r.MessageIDs, 3)
		}
		return nil
	})
}

// putContactName stores the best name WhatsApp knows for a person.
func (a *App) putContactName(ctx context.Context, t *Tx, jid types.JID) error {
	jid = a.norm(ctx, jid)
	if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
		return nil
	}
	info, err := a.cli.Store.Contacts.GetContact(ctx, jid)
	if err != nil || !info.Found {
		return nil
	}
	name := firstNonEmpty(info.FullName, info.FirstName, info.BusinessName, info.PushName)
	return t.PutContact(jid.String(), name)
}

// refreshNames loads group names and the address book after connecting.
func (a *App) refreshNames(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	groups, err := a.cli.GetJoinedGroups(ctx)
	if err != nil {
		a.log.Warnf("loading groups: %v", err)
	}
	contacts, err := a.cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		a.log.Warnf("loading contacts: %v", err)
	}
	err = a.db.Tx(ctx, func(t *Tx) error {
		for _, g := range groups {
			if err := t.EnsureChat(g.JID.String(), true); err != nil {
				return err
			}
			if err := t.SetChatName(g.JID.String(), g.Name); err != nil {
				return err
			}
		}
		for jid, info := range contacts {
			name := firstNonEmpty(info.FullName, info.FirstName, info.BusinessName, info.PushName)
			if err := t.PutContact(a.norm(ctx, jid).String(), name); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		a.log.Errorf("saving names: %v", err)
	}
}

func firstNonEmpty(s ...string) string {
	for _, v := range s {
		if v != "" {
			return v
		}
	}
	return ""
}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}
