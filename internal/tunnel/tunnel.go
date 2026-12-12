package tunnel

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

var tryCFRegex = regexp.MustCompile(`https://[a-zA-Z0-9-]+\.trycloudflare\.com`)

type Status struct {
	Enabled   bool   `json:"enabled"`
	Connected bool   `json:"connected"`
	Mode      string `json:"mode"` // quick | named | inactive
	PublicURL string `json:"public_url"`
	PID       int    `json:"pid"`
	LastError string `json:"last_error,omitempty"`
}

type Manager struct {
	dataDir   string
	localPort int
	token     string
	mu        sync.Mutex
	cmd       *exec.Cmd
	cancel    context.CancelFunc
	status    Status
}

func NewManager(dataDir string, localPort int, token string) *Manager {
	m := &Manager{
		dataDir:   dataDir,
		localPort: localPort,
		token:     token,
		status:    Status{Mode: "inactive"},
	}
	m.loadState()
	return m
}

func (m *Manager) stateFile() string {
	return filepath.Join(m.dataDir, "tunnel_state.json")
}

func (m *Manager) saveState() {
	data, _ := json.MarshalIndent(m.status, "", "  ")
	_ = os.WriteFile(m.stateFile(), data, 0o600)
}

func (m *Manager) loadState() {
	raw, err := os.ReadFile(m.stateFile())
	if err != nil {
		return
	}
	var st Status
	if json.Unmarshal(raw, &st) == nil {
		m.status = st
	}
}

func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.loadState()
	return m.status
}

func (m *Manager) Enable(namedToken string) (Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.cmd != nil && m.cmd.Process != nil {
		return m.status, nil
	}

	if _, err := exec.LookPath("cloudflared"); err != nil {
		m.status.LastError = "cloudflared binary not found in PATH"
		m.saveState()
		return m.status, errors.New("cloudflared is not installed; install from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/")
	}

	tok := namedToken
	if tok == "" {
		tok = m.token
	}

	ctx, cancel := context.WithCancel(context.Background())
	var args []string
	mode := "quick"
	if tok != "" {
		mode = "named"
		args = []string{"tunnel", "--no-autoupdate", "run", "--token", tok}
	} else {
		args = []string{"tunnel", "--no-autoupdate", "--url", fmt.Sprintf("http://127.0.0.1:%d", m.localPort)}
	}

	cmd := exec.CommandContext(ctx, "cloudflared", args...)
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cancel()
		return m.status, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return m.status, err
	}

	if err := cmd.Start(); err != nil {
		cancel()
		m.status.LastError = err.Error()
		m.saveState()
		return m.status, err
	}

	m.cmd = cmd
	m.cancel = cancel
	m.status = Status{
		Enabled:   true,
		Connected: mode == "named",
		Mode:      mode,
		PID:       cmd.Process.Pid,
	}
	if mode == "named" {
		m.status.PublicURL = "Configured via Cloudflare Zero Trust"
	}
	m.saveState()

	urlReady := make(chan string, 1)
	go m.watchOutput(io.MultiReader(stderr, stdout), urlReady)
	go func() {
		_ = cmd.Wait()
		m.mu.Lock()
		if m.cmd == cmd {
			m.cmd = nil
			m.status.Enabled = false
			m.status.Connected = false
			m.status.PID = 0
			m.saveState()
		}
		m.mu.Unlock()
	}()

	if mode == "quick" {
		select {
		case u := <-urlReady:
			m.status.PublicURL = u
			m.status.Connected = true
			m.saveState()
		case <-time.After(10 * time.Second):
			// Return status; background watcher will persist URL once received.
		}
	}

	return m.status, nil
}

func (m *Manager) watchOutput(r io.Reader, urlReady chan<- string) {
	scanner := bufio.NewScanner(r)
	sent := false
	for scanner.Scan() {
		line := scanner.Text()
		if match := tryCFRegex.FindString(line); match != "" {
			m.mu.Lock()
			m.status.PublicURL = match
			m.status.Connected = true
			m.status.LastError = ""
			m.saveState()
			m.mu.Unlock()
			if !sent {
				sent = true
				select {
				case urlReady <- match:
				default:
				}
			}
		}
	}
}

func (m *Manager) Disable() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil {
		m.cancel()
	}
	if m.cmd != nil && m.cmd.Process != nil {
		_ = m.cmd.Process.Kill()
	}
	m.cmd = nil
	m.cancel = nil
	m.status = Status{
		Enabled:   false,
		Connected: false,
		Mode:      "inactive",
	}
	m.saveState()
	return m.status
}
