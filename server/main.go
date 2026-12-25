// Command server links to a WhatsApp account as a companion device, keeps every
// chat in a local SQLite database, and serves it to the mobile app.
package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/mdp/qrterminal/v3"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
)

type App struct {
	cli             *whatsmeow.Client
	db              *Store
	hub             *Hub
	log             waLog.Logger
	dataDir         string
	token           string
	historyProgress atomic.Int64
	demo            bool   // serve made-up chats instead of a WhatsApp account
	web             string // directory of the app's web build, if served

	linkMu sync.Mutex
	qr     string // the QR code currently on offer while linking, if any
}

func main() {
	home, _ := os.UserHomeDir()
	addr := flag.String("addr", envOr("WA_ADDR", "127.0.0.1:7777"), "address to listen on")
	dataDir := flag.String("data", envOr("WA_DATA", filepath.Join(home, ".local/share/wa")), "data directory")
	pair := flag.String("pair", "", "link by pairing code instead of QR: your phone number with country code, digits only")
	connectURL := flag.String("print-connect", "", "print the app's connection QR code for this server URL (e.g. http://100.64.0.1:7777) and exit")
	offline := flag.Bool("offline", false, "serve the API without connecting to WhatsApp (for development)")
	demo := flag.Bool("demo", false, "serve made-up chats without a WhatsApp account (implies -offline)")
	web := flag.String("web", "", "also serve the app's web build from this directory")
	flag.Parse()

	if *connectURL != "" {
		if err := printConnect(*connectURL, *dataDir); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		return
	}
	if err := run(*addr, *dataDir, *pair, *offline || *demo, *demo, *web); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run(addr, dataDir, pair string, offline, demo bool, web string) error {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	log := waLog.Stdout("wa", envOr("WA_LOG", "INFO"), true)

	token, err := loadToken(filepath.Join(dataDir, "token"))
	if err != nil {
		return err
	}

	// whatsmeow keeps its keys and sessions in its own database.
	rawWA, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "whatsmeow.db")+
		"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(10000)")
	if err != nil {
		return err
	}
	container := sqlstore.NewWithDB(rawWA, "sqlite", log.Sub("store"))
	if err := container.Upgrade(ctx); err != nil {
		return fmt.Errorf("whatsmeow store: %w", err)
	}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		return err
	}

	// How this device appears under Linked devices on the phone, and a request
	// for as much history as the phone will share.
	store.SetOSInfo(envOr("WA_DEVICE_NAME", "Gema"), [3]uint32{0, 1, 0})
	store.DeviceProps.RequireFullSync = proto.Bool(true)
	store.DeviceProps.HistorySyncConfig.FullSyncDaysLimit = proto.Uint32(3650)
	store.DeviceProps.HistorySyncConfig.FullSyncSizeMbLimit = proto.Uint32(4096)

	db, err := OpenStore(filepath.Join(dataDir, "app.db"))
	if err != nil {
		return err
	}

	a := &App{
		cli:     whatsmeow.NewClient(device, log.Sub("client")),
		db:      db,
		hub:     NewHub(),
		log:     log,
		dataDir: dataDir,
		token:   token,
		demo:    demo,
		web:     web,
	}
	db.onChange = a.hub.Seq
	a.cli.AddEventHandler(a.handleEvent)

	srv := &http.Server{Addr: addr, Handler: a.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Infof("listening on http://%s", addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Errorf("http: %v", err)
			stop()
		}
	}()

	if demo {
		if err := a.seedDemo(ctx); err != nil {
			return fmt.Errorf("demo data: %w", err)
		}
		log.Infof("demo mode: made-up chats, no WhatsApp connection")
	} else if offline {
		log.Infof("offline mode: not connecting to WhatsApp")
	} else if err := a.connect(ctx, pair); err != nil {
		return err
	}

	<-ctx.Done()
	log.Infof("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	a.cli.Disconnect()
	return nil
}

// connect logs in with the saved session, or links a new one by QR code or
// pairing code.
func (a *App) connect(ctx context.Context, pair string) error {
	if a.cli.Store.ID != nil {
		return a.cli.Connect()
	}
	qrs, err := a.cli.GetQRChannel(ctx)
	if err != nil {
		return err
	}
	if err := a.cli.Connect(); err != nil {
		return err
	}
	go func() {
		for item := range qrs {
			switch item.Event {
			case whatsmeow.QRChannelEventCode:
				a.setQR(item.Code)
				if pair == "" {
					fmt.Println("\nScan with WhatsApp → Settings → Linked devices → Link a device:")
					qrterminal.GenerateHalfBlock(item.Code, qrterminal.L, os.Stdout)
				}
			default:
				a.setQR("")
				a.log.Infof("linking: %s", item.Event)
				a.hub.Status(a.status())
			}
		}
	}()
	if pair != "" {
		code, err := a.cli.PairPhone(ctx, strings.TrimPrefix(pair, "+"), true, whatsmeow.PairClientChrome, "Chrome (Linux)")
		if err != nil {
			return fmt.Errorf("pairing code: %w", err)
		}
		fmt.Printf("\nOn your phone: WhatsApp → Settings → Linked devices → Link a device → Link with phone number instead\nEnter this code: %s\n\n", code)
	}
	return nil
}

func (a *App) setQR(code string) {
	a.linkMu.Lock()
	a.qr = code
	a.linkMu.Unlock()
	a.hub.Status(a.status())
}

type Status struct {
	LoggedIn  bool   `json:"logged_in"`
	Connected bool   `json:"connected"`
	Me        string `json:"me,omitempty"`
	QR        string `json:"qr,omitempty"`
	History   int64  `json:"history_progress"`
	Seq       int64  `json:"seq"`
}

func (a *App) status() Status {
	a.linkMu.Lock()
	qr := a.qr
	a.linkMu.Unlock()
	if a.demo {
		return Status{LoggedIn: true, Connected: true, Me: demoMe, History: 100, Seq: a.db.Seq()}
	}
	s := Status{
		LoggedIn:  a.cli.Store.ID != nil,
		Connected: a.cli.IsConnected(),
		QR:        qr,
		History:   a.historyProgress.Load(),
		Seq:       a.db.Seq(),
	}
	if me := a.me(); !me.IsEmpty() {
		s.Me = me.String()
	}
	return s
}

// printConnect shows the code the app scans to connect: the server's URL and token.
func printConnect(url, dataDir string) error {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	token, err := loadToken(filepath.Join(dataDir, "token"))
	if err != nil {
		return err
	}
	b, _ := json.Marshal(map[string]string{"url": strings.TrimRight(url, "/"), "token": token})
	fmt.Println("In the app: Connect → scan this code.")
	qrterminal.GenerateHalfBlock(string(b), qrterminal.L, os.Stdout)
	fmt.Println("Or enter by hand:\n  URL:   " + strings.TrimRight(url, "/") + "\n  Token: " + token)
	return nil
}

func loadToken(path string) (string, error) {
	if t := os.Getenv("WA_TOKEN"); t != "" {
		return t, nil
	}
	if b, err := os.ReadFile(path); err == nil {
		return strings.TrimSpace(string(b)), nil
	}
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	t := hex.EncodeToString(buf)
	if err := os.WriteFile(path, []byte(t+"\n"), 0o600); err != nil {
		return "", err
	}
	return t, nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
