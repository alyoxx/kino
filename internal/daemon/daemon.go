package daemon

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type ServiceStatus struct {
	Installed bool   `json:"installed"`
	Running   bool   `json:"running"`
	Manager   string `json:"manager"`
	UnitPath  string `json:"unit_path"`
	Detail    string `json:"detail"`
}

func Install() (ServiceStatus, error) {
	exe, err := os.Executable()
	if err != nil {
		return ServiceStatus{}, err
	}
	exe, _ = filepath.EvalSymlinks(exe)

	switch runtime.GOOS {
	case "linux":
		return installSystemd(exe)
	case "darwin":
		return installLaunchd(exe)
	case "windows":
		return installWindows(exe)
	default:
		return ServiceStatus{}, fmt.Errorf("unsupported operating system: %s", runtime.GOOS)
	}
}

func Uninstall() error {
	switch runtime.GOOS {
	case "linux":
		return uninstallSystemd()
	case "darwin":
		return uninstallLaunchd()
	case "windows":
		return uninstallWindows()
	default:
		return fmt.Errorf("unsupported operating system: %s", runtime.GOOS)
	}
}

func Status() ServiceStatus {
	switch runtime.GOOS {
	case "linux":
		return statusSystemd()
	case "darwin":
		return statusLaunchd()
	case "windows":
		return statusWindows()
	default:
		return ServiceStatus{Manager: runtime.GOOS, Detail: "Unsupported OS"}
	}
}

func systemdUnitPath() (string, bool) {
	if os.Geteuid() == 0 {
		return "/etc/systemd/system/kino.service", true
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "systemd", "user", "kino.service"), false
}

func installSystemd(exe string) (ServiceStatus, error) {
	unitPath, isRoot := systemdUnitPath()
	if err := os.MkdirAll(filepath.Dir(unitPath), 0o755); err != nil {
		return ServiceStatus{}, err
	}

	unit := fmt.Sprintf(`[Unit]
Description=Kino Self-Hosted Media Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=%s serve
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=%s
`, exe, func() string {
		if isRoot {
			return "multi-user.target"
		}
		return "default.target"
	}())

	if err := os.WriteFile(unitPath, []byte(unit), 0o644); err != nil {
		return ServiceStatus{}, err
	}

	baseArgs := []string{}
	if !isRoot {
		baseArgs = append(baseArgs, "--user")
	}
	_ = exec.Command("systemctl", append(baseArgs, "daemon-reload")...).Run()
	if err := exec.Command("systemctl", append(baseArgs, "enable", "--now", "kino.service")...).Run(); err != nil {
		return statusSystemd(), fmt.Errorf("systemd enable/start failed: %w", err)
	}
	return statusSystemd(), nil
}

func uninstallSystemd() error {
	unitPath, isRoot := systemdUnitPath()
	baseArgs := []string{}
	if !isRoot {
		baseArgs = append(baseArgs, "--user")
	}
	_ = exec.Command("systemctl", append(baseArgs, "disable", "--now", "kino.service")...).Run()
	_ = os.Remove(unitPath)
	_ = exec.Command("systemctl", append(baseArgs, "daemon-reload")...).Run()
	return nil
}

func statusSystemd() ServiceStatus {
	unitPath, isRoot := systemdUnitPath()
	_, statErr := os.Stat(unitPath)
	installed := statErr == nil
	baseArgs := []string{}
	if !isRoot {
		baseArgs = append(baseArgs, "--user")
	}
	out, err := exec.Command("systemctl", append(baseArgs, "is-active", "kino.service")...).Output()
	state := strings.TrimSpace(string(out))
	running := err == nil && state == "active"
	return ServiceStatus{
		Installed: installed,
		Running:   running,
		Manager:   "systemd",
		UnitPath:  unitPath,
		Detail:    state,
	}
}

func launchdPlistPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", "dev.kino.server.plist")
}

func installLaunchd(exe string) (ServiceStatus, error) {
	plistPath := launchdPlistPath()
	if err := os.MkdirAll(filepath.Dir(plistPath), 0o755); err != nil {
		return ServiceStatus{}, err
	}
	home, _ := os.UserHomeDir()
	logFile := filepath.Join(home, "Library", "Logs", "kino.log")
	_ = os.MkdirAll(filepath.Dir(logFile), 0o755)

	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.kino.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>%s</string>
    <string>serve</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>%s</string>
  <key>StandardErrorPath</key>
  <string>%s</string>
</dict>
</plist>
`, exe, logFile, logFile)

	if err := os.WriteFile(plistPath, []byte(plist), 0o644); err != nil {
		return ServiceStatus{}, err
	}
	_ = exec.Command("launchctl", "unload", plistPath).Run()
	if err := exec.Command("launchctl", "load", "-w", plistPath).Run(); err != nil {
		return statusLaunchd(), err
	}
	return statusLaunchd(), nil
}

func uninstallLaunchd() error {
	plistPath := launchdPlistPath()
	_ = exec.Command("launchctl", "unload", "-w", plistPath).Run()
	return os.Remove(plistPath)
}

func statusLaunchd() ServiceStatus {
	plistPath := launchdPlistPath()
	_, statErr := os.Stat(plistPath)
	out, err := exec.Command("launchctl", "list", "dev.kino.server").Output()
	running := err == nil && len(out) > 0
	return ServiceStatus{
		Installed: statErr == nil,
		Running:   running,
		Manager:   "launchd",
		UnitPath:  plistPath,
		Detail:    strings.TrimSpace(string(out)),
	}
}

func installWindows(exe string) (ServiceStatus, error) {
	cmd := exec.Command("schtasks", "/Create", "/TN", "KinoMediaServer", "/TR", fmt.Sprintf(`"%s" serve`, exe), "/SC", "ONLOGON", "/RL", "HIGHEST", "/F")
	if out, err := cmd.CombinedOutput(); err != nil {
		return ServiceStatus{}, fmt.Errorf("windows task creation failed: %s (%w)", string(out), err)
	}
	_ = exec.Command("schtasks", "/Run", "/TN", "KinoMediaServer").Run()
	return statusWindows(), nil
}

func uninstallWindows() error {
	_ = exec.Command("schtasks", "/End", "/TN", "KinoMediaServer").Run()
	return exec.Command("schtasks", "/Delete", "/TN", "KinoMediaServer", "/F").Run()
}

func statusWindows() ServiceStatus {
	out, err := exec.Command("schtasks", "/Query", "/TN", "KinoMediaServer", "/FO", "LIST").Output()
	text := string(out)
	return ServiceStatus{
		Installed: err == nil,
		Running:   strings.Contains(text, "Running"),
		Manager:   "schtasks",
		UnitPath:  "KinoMediaServer",
		Detail:    strings.TrimSpace(text),
	}
}

// StartDetached spawns `kino serve` in the background and records its PID.
func StartDetached(pidPath, logPath string) (int, error) {
	if pid, alive := ReadRunningPID(pidPath); alive {
		return pid, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return 0, err
	}
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o640)
	if err != nil {
		return 0, err
	}
	defer logFile.Close()

	cmd := exec.Command(exe, "serve")
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if err := cmd.Start(); err != nil {
		return 0, err
	}
	_ = os.WriteFile(pidPath, []byte(strconv.Itoa(cmd.Process.Pid)), 0o644)
	_ = cmd.Process.Release()
	return cmd.Process.Pid, nil
}

func StopProcess(pidPath string) error {
	pid, alive := ReadRunningPID(pidPath)
	if !alive {
		_ = os.Remove(pidPath)
		return errors.New("kino server is not running")
	}
	proc, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	_ = proc.Signal(syscall.SIGTERM)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, still := ReadRunningPID(pidPath); !still {
			_ = os.Remove(pidPath)
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	_ = proc.Kill()
	_ = os.Remove(pidPath)
	return nil
}

func ReadRunningPID(pidPath string) (int, bool) {
	raw, err := os.ReadFile(pidPath)
	if err != nil {
		return 0, false
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 0 {
		return 0, false
	}
	proc, err := os.FindProcess(pid)
	if err != nil {
		return 0, false
	}
	if runtime.GOOS == "windows" {
		return pid, true
	}
	if err := proc.Signal(syscall.Signal(0)); err != nil {
		return 0, false
	}
	return pid, true
}
