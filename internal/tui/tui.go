package tui

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/google/uuid"
	"github.com/kino-media/kino/internal/config"
	"github.com/kino-media/kino/internal/daemon"
	"github.com/kino-media/kino/internal/db"
	"github.com/kino-media/kino/internal/scanner"
	"github.com/kino-media/kino/internal/tunnel"
	"github.com/kino-media/kino/internal/updater"
)

type systemSnapshot struct {
	Running       bool              `json:"running"`
	Version       string            `json:"version"`
	UptimeSec     int64             `json:"uptime_sec"`
	MemoryMB      float64           `json:"memory_mb"`
	HWAccel       string            `json:"hw_accel"`
	LocalURL      string            `json:"local_url"`
	MediaCount    int               `json:"media_count"`
	LibraryCount  int               `json:"library_count"`
	ActiveStreams []db.ActiveStream `json:"active_streams"`
	Tunnel        tunnel.Status     `json:"tunnel"`
	Daemon        daemon.ServiceStatus `json:"daemon"`
	CPUPercent    float64
}

type tickMsg time.Time
type actionResultMsg struct {
	message string
	err     error
}

type menuItem struct {
	id    string
	label string
	hint  string
}

type model struct {
	cfg       *config.Config
	store     *db.Store
	tunnel    *tunnel.Manager
	snap      systemSnapshot
	menu      []menuItem
	cursor    int
	inputMode bool
	inputBuf  string
	toast     string
	toastErr  bool
	width     int
	height    int
}

var (
	obsidianBg  = lipgloss.Color("#0B0C10")
	surfaceBg   = lipgloss.Color("#14161D")
	borderCol   = lipgloss.Color("#272A35")
	accentCol   = lipgloss.Color("#F59E0B")
	emeraldCol  = lipgloss.Color("#10B981")
	crimsonCol  = lipgloss.Color("#EF4444")
	mutedText   = lipgloss.Color("#8B92A5")
	primaryText = lipgloss.Color("#F5F5F7")

	titleStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(primaryText).
			Background(obsidianBg).
			Padding(0, 1)

	cardStyle = lipgloss.NewStyle().
			Border(lipgloss.RoundedBorder()).
			BorderForeground(borderCol).
			Background(surfaceBg).
			Padding(1, 2)

	labelStyle = lipgloss.NewStyle().
			Foreground(mutedText).
			Width(15)

	valStyle = lipgloss.NewStyle().
			Foreground(primaryText).
			Bold(true)
)

func Run(cfg *config.Config, store *db.Store, tm *tunnel.Manager) error {
	m := model{
		cfg:    cfg,
		store:  store,
		tunnel: tm,
		menu: []menuItem{
			{id: "toggle_server", label: "Start / Stop Server", hint: "Manage background Kino server process"},
			{id: "toggle_daemon", label: "Enable / Disable System Daemon", hint: "Auto-start on system boot (systemd/launchd/Windows)"},
			{id: "toggle_tunnel", label: "Toggle Cloudflare Tunnel", hint: "Expose Kino externally via cloudflared"},
			{id: "add_library", label: "Add Media Library Path", hint: "Register a local folder for movies or TV shows"},
			{id: "scan_libraries", label: "Scan Media Libraries", hint: "Run ffprobe indexing across all libraries"},
			{id: "check_update", label: "Check & Apply Updates", hint: "Query GitHub Releases and self-update binary"},
			{id: "copy_url", label: "Copy Public / Local URL", hint: "Copy shareable URL to clipboard"},
		},
	}
	m.snap = fetchSnapshot(cfg, store, tm)
	p := tea.NewProgram(m, tea.WithAltScreen())
	_, err := p.Run()
	return err
}

func (m model) Init() tea.Cmd {
	return tickCmd()
}

func tickCmd() tea.Cmd {
	return tea.Tick(2*time.Second, func(t time.Time) tea.Msg {
		return tickMsg(t)
	})
}

func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
		return m, nil

	case tickMsg:
		m.snap = fetchSnapshot(m.cfg, m.store, m.tunnel)
		return m, tickCmd()

	case actionResultMsg:
		m.toast = msg.message
		m.toastErr = msg.err != nil
		m.snap = fetchSnapshot(m.cfg, m.store, m.tunnel)
		return m, nil

	case tea.KeyMsg:
		if m.inputMode {
			switch msg.Type {
			case tea.KeyEsc:
				m.inputMode = false
				m.inputBuf = ""
				return m, nil
			case tea.KeyEnter:
				path := strings.TrimSpace(m.inputBuf)
				m.inputMode = false
				m.inputBuf = ""
				return m, m.addLibraryCmd(path)
			case tea.KeyBackspace:
				if len(m.inputBuf) > 0 {
					m.inputBuf = m.inputBuf[:len(m.inputBuf)-1]
				}
				return m, nil
			default:
				if msg.Type == tea.KeyRunes {
					m.inputBuf += string(msg.Runes)
				}
				return m, nil
			}
		}

		switch msg.String() {
		case "q", "ctrl+c":
			return m, tea.Quit
		case "up", "k":
			if m.cursor > 0 {
				m.cursor--
			}
		case "down", "j":
			if m.cursor < len(m.menu)-1 {
				m.cursor++
			}
		case "c":
			return m, m.copyURLCmd()
		case "enter", " ":
			return m, m.executeMenu(m.menu[m.cursor].id)
		}
	}
	return m, nil
}

func (m model) executeMenu(id string) tea.Cmd {
	switch id {
	case "toggle_server":
		return func() tea.Msg {
			if m.snap.Running {
				if err := daemon.StopProcess(m.cfg.PIDPath); err != nil {
					return actionResultMsg{message: err.Error(), err: err}
				}
				return actionResultMsg{message: "Kino server stopped"}
			}
			pid, err := daemon.StartDetached(m.cfg.PIDPath, m.cfg.LogPath)
			if err != nil {
				return actionResultMsg{message: err.Error(), err: err}
			}
			return actionResultMsg{message: fmt.Sprintf("Kino server started (PID %d)", pid)}
		}
	case "toggle_daemon":
		return func() tea.Msg {
			if m.snap.Daemon.Installed {
				if err := daemon.Uninstall(); err != nil {
					return actionResultMsg{message: err.Error(), err: err}
				}
				return actionResultMsg{message: "Background daemon uninstalled"}
			}
			st, err := daemon.Install()
			if err != nil {
				return actionResultMsg{message: err.Error(), err: err}
			}
			return actionResultMsg{message: fmt.Sprintf("Daemon active via %s", st.Manager)}
		}
	case "toggle_tunnel":
		return func() tea.Msg {
			if m.snap.Tunnel.Enabled {
				m.tunnel.Disable()
				return actionResultMsg{message: "Cloudflare Tunnel stopped"}
			}
			st, err := m.tunnel.Enable(m.cfg.TunnelToken)
			if err != nil {
				return actionResultMsg{message: err.Error(), err: err}
			}
			return actionResultMsg{message: "Tunnel active: " + st.PublicURL}
		}
	case "add_library":
		m.inputMode = true
		m.inputBuf = ""
		return nil
	case "scan_libraries":
		return func() tea.Msg {
			sc := scanner.New(m.store, m.cfg.ArtworkDir)
			n, err := sc.ScanAll(context.Background())
			if err != nil {
				return actionResultMsg{message: err.Error(), err: err}
			}
			return actionResultMsg{message: fmt.Sprintf("Scan complete: %d media items indexed", n)}
		}
	case "check_update":
		return func() tea.Msg {
			res, err := updater.SelfUpdate(m.cfg.PIDPath)
			if err != nil {
				return actionResultMsg{message: err.Error(), err: err}
			}
			if !res.UpdateAvail {
				return actionResultMsg{message: fmt.Sprintf("Up to date (%s)", res.CurrentVersion)}
			}
			return actionResultMsg{message: fmt.Sprintf("Updated to %s", res.LatestVersion)}
		}
	case "copy_url":
		return m.copyURLCmd()
	}
	return nil
}

func (m model) addLibraryCmd(path string) tea.Cmd {
	return func() tea.Msg {
		if path == "" {
			return actionResultMsg{message: "Cancelled library creation"}
		}
		stat, err := os.Stat(path)
		if err != nil || !stat.IsDir() {
			return actionResultMsg{message: "Directory not found: " + path, err: os.ErrNotExist}
		}
		lib := db.Library{
			ID:        uuid.NewString(),
			Name:      path,
			Path:      path,
			MediaType: "mixed",
			CreatedAt: time.Now().Unix(),
		}
		if err := m.store.UpsertLibrary(lib); err != nil {
			return actionResultMsg{message: err.Error(), err: err}
		}
		sc := scanner.New(m.store, m.cfg.ArtworkDir)
		n, _ := sc.ScanAll(context.Background())
		return actionResultMsg{message: fmt.Sprintf("Added library & indexed %d files", n)}
	}
}

func (m model) copyURLCmd() tea.Cmd {
	target := m.snap.LocalURL
	if m.snap.Tunnel.PublicURL != "" {
		target = m.snap.Tunnel.PublicURL
	}
	return func() tea.Msg {
		copyToClipboard(target)
		return actionResultMsg{message: "Copied URL: " + target}
	}
}

func (m model) View() string {
	statusBadge := lipgloss.NewStyle().Foreground(crimsonCol).Bold(true).Render("● STOPPED")
	if m.snap.Running {
		statusBadge = lipgloss.NewStyle().Foreground(emeraldCol).Bold(true).Render("● RUNNING")
	}

	header := lipgloss.JoinHorizontal(
		lipgloss.Center,
		titleStyle.Render("KINO CONTROL CENTER"),
		"  ",
		lipgloss.NewStyle().Foreground(mutedText).Render(config.Version),
		"   ",
		statusBadge,
	)

	tunnelURL := lipgloss.NewStyle().Foreground(mutedText).Render("Inactive (press Enter on Toggle Tunnel)")
	if m.snap.Tunnel.Enabled {
		if m.snap.Tunnel.PublicURL != "" {
			tunnelURL = lipgloss.NewStyle().Foreground(accentCol).Bold(true).Render(m.snap.Tunnel.PublicURL) +
				lipgloss.NewStyle().Foreground(mutedText).Render("  [c] copy")
		} else {
			tunnelURL = lipgloss.NewStyle().Foreground(accentCol).Render("Connecting...")
		}
	}

	daemonState := "Not Installed"
	if m.snap.Daemon.Installed {
		if m.snap.Daemon.Running {
			daemonState = fmt.Sprintf("Active (%s)", m.snap.Daemon.Manager)
		} else {
			daemonState = fmt.Sprintf("Installed / Stopped (%s)", m.snap.Daemon.Manager)
		}
	}

	sysCard := cardStyle.Width(76).Render(strings.Join([]string{
		fmt.Sprintf("%s %s", labelStyle.Render("Local URL"), valStyle.Render(m.snap.LocalURL)),
		fmt.Sprintf("%s %s", labelStyle.Render("Tunnel URL"), tunnelURL),
		fmt.Sprintf("%s %s", labelStyle.Render("Daemon"), valStyle.Render(daemonState)),
		fmt.Sprintf("%s %s", labelStyle.Render("Uptime"), valStyle.Render(formatUptime(m.snap.UptimeSec))),
		fmt.Sprintf("%s %s", labelStyle.Render("CPU / RAM"), valStyle.Render(fmt.Sprintf("%.1f%%  ·  %.1f MB", m.snap.CPUPercent, m.snap.MemoryMB))),
		fmt.Sprintf("%s %s", labelStyle.Render("Libraries"), valStyle.Render(fmt.Sprintf("%d libraries  ·  %d media items", m.snap.LibraryCount, m.snap.MediaCount))),
	}, "\n"))

	streamRows := []string{
		lipgloss.NewStyle().Foreground(accentCol).Bold(true).Render("ACTIVE STREAMS"),
	}
	if len(m.snap.ActiveStreams) == 0 {
		streamRows = append(streamRows, lipgloss.NewStyle().Foreground(mutedText).Render("No active playback sessions."))
	} else {
		for _, st := range m.snap.ActiveStreams {
			modeStyle := lipgloss.NewStyle().Foreground(emeraldCol)
			if st.PlayMode == "transcode" {
				modeStyle = lipgloss.NewStyle().Foreground(accentCol)
			}
			streamRows = append(streamRows, fmt.Sprintf("  %-12s  %-28s  %s  (%s)",
				st.Username,
				truncate(st.MediaTitle, 28),
				modeStyle.Render(strings.ToUpper(strings.ReplaceAll(st.PlayMode, "_", " "))),
				st.Quality,
			))
		}
	}
	streamsCard := cardStyle.Width(76).Render(strings.Join(streamRows, "\n"))

	menuRows := []string{
		lipgloss.NewStyle().Foreground(accentCol).Bold(true).Render("ACTIONS"),
	}
	for i, item := range m.menu {
		cursor := "  "
		style := lipgloss.NewStyle().Foreground(primaryText)
		if i == m.cursor {
			cursor = lipgloss.NewStyle().Foreground(accentCol).Bold(true).Render("› ")
			style = lipgloss.NewStyle().Foreground(accentCol).Bold(true)
		}
		menuRows = append(menuRows, fmt.Sprintf("%s%s  %s", cursor, style.Render(item.label), lipgloss.NewStyle().Foreground(mutedText).Render("— "+item.hint)))
	}
	menuCard := cardStyle.Width(76).Render(strings.Join(menuRows, "\n"))

	footer := lipgloss.NewStyle().Foreground(mutedText).Render("↑/↓ navigate  ·  Enter select  ·  c copy URL  ·  q quit")
	if m.inputMode {
		footer = lipgloss.NewStyle().Foreground(accentCol).Bold(true).Render("Enter library folder path: ") + m.inputBuf + "█"
	} else if m.toast != "" {
		toastColor := emeraldCol
		if m.toastErr {
			toastColor = crimsonCol
		}
		footer = lipgloss.NewStyle().Foreground(toastColor).Bold(true).Render(m.toast)
	}

	return lipgloss.NewStyle().Padding(1, 2).Render(
		strings.Join([]string{header, "", sysCard, streamsCard, menuCard, "", footer}, "\n"),
	)
}

func fetchSnapshot(cfg *config.Config, store *db.Store, tm *tunnel.Manager) systemSnapshot {
	url := fmt.Sprintf("http://127.0.0.1:%d/api/internal/tui-status", cfg.Port)
	client := &http.Client{Timeout: 800 * time.Millisecond}
	if resp, err := client.Get(url); err == nil {
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			var snap systemSnapshot
			if json.NewDecoder(resp.Body).Decode(&snap) == nil {
				snap.CPUPercent = sampleCPU()
				return snap
			}
		}
	}

	_, running := daemon.ReadRunningPID(cfg.PIDPath)
	libs, _ := store.ListLibraries()
	count := 0
	for _, l := range libs {
		count += l.ItemCount
	}
	streams, _ := store.ListActiveStreams()
	return systemSnapshot{
		Running:       running,
		Version:       config.Version,
		LocalURL:      fmt.Sprintf("http://localhost:%d", cfg.Port),
		LibraryCount:  len(libs),
		MediaCount:    count,
		ActiveStreams: streams,
		Tunnel:        tm.Status(),
		Daemon:        daemon.Status(),
		CPUPercent:    sampleCPU(),
	}
}

func sampleCPU() float64 {
	if runtime.GOOS == "linux" {
		if raw, err := os.ReadFile("/proc/loadavg"); err == nil {
			fields := strings.Fields(string(raw))
			if len(fields) > 0 {
				if v, err := strconv.ParseFloat(fields[0], 64); err == nil {
					return (v / float64(runtime.NumCPU())) * 100
				}
			}
		}
	}
	return 0.0
}

func copyToClipboard(text string) {
	// Emit OSC52 sequence + best-effort OS clipboard pipe
	fmt.Printf("\x1b]52;c;%s\x07", text)
	switch runtime.GOOS {
	case "darwin":
		cmd := exec.Command("pbcopy")
		cmd.Stdin = strings.NewReader(text)
		_ = cmd.Run()
	case "linux":
		for _, bin := range []string{"wl-copy", "xclip", "xsel"} {
			if _, err := exec.LookPath(bin); err == nil {
				args := []string{}
				if bin == "xclip" {
					args = []string{"-selection", "clipboard"}
				} else if bin == "xsel" {
					args = []string{"--clipboard", "--input"}
				}
				cmd := exec.Command(bin, args...)
				cmd.Stdin = strings.NewReader(text)
				_ = cmd.Run()
				break
			}
		}
	case "windows":
		cmd := exec.Command("cmd", "/C", "clip")
		cmd.Stdin = strings.NewReader(text)
		_ = cmd.Run()
	}
}

func formatUptime(sec int64) string {
	if sec <= 0 {
		return "0s"
	}
	d := time.Duration(sec) * time.Second
	return d.Round(time.Second).String()
}

func truncate(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max-1]) + "…"
}
