// Shapes the server sends; see server/store.go.

export type Media = {
  mime?: string;
  size?: number;
  seconds?: number;
  w?: number;
  h?: number;
  file_name?: string;
  pages?: number;
  ptt?: boolean;
  gif?: boolean;
  thumb?: string; // base64 JPEG
  lat?: number;
  lng?: number;
};

export type Message = {
  chat: string;
  id: string;
  sender: string;
  from_me: boolean;
  ts: number; // unix ms
  kind: string;
  text?: string;
  quoted_id?: string;
  media?: Media;
  status: number; // own: 0 pending, 1 sent, 2 delivered, 3 read, -1 failed
  edited?: boolean;
  deleted?: boolean;
};

export type Chat = {
  jid: string;
  name: string;
  is_group: boolean;
  last_ts: number;
  unread: number;
  archived: boolean;
  pinned: boolean;
  muted_until: number;
};

export type Contact = { jid: string; name: string };

export type Reaction = { chat: string; msg_id: string; sender: string; emoji: string; ts: number };

export type Status = {
  logged_in: boolean;
  connected: boolean;
  me?: string;
  qr?: string;
  history_progress: number;
  seq: number;
};

export type Changes = {
  chats: Chat[];
  messages: Message[];
  contacts: Contact[];
  reactions: Reaction[];
  next: number;
  more: boolean;
};

export type Bootstrap = {
  status: Status;
  chats: Chat[];
  messages: Message[];
  contacts: Contact[];
  reactions: Reaction[];
  seq: number;
};

export type Hit = Message & { snippet: string };
