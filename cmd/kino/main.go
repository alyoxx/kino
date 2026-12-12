package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/google/uuid"
	"github.com/kino-media/kino/internal/config"
	"github.com/kino-media/kino/internal/daemon"
	"github.com/kino-media/kino/internal/db"
	"github.com/kino-media/kino/internal/playback"
	"github.com/kino-media/kino/internal/scanner"
	"github.com/kino-media/kino/internal/server"
	"github.com/kino-media/kino/internal/tui"
	"github.com/kino-media/kino/internal/tunnel"
	"github.com/kino-media/kino/internal/updater"
	"github.com/spf13/cobra"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load kino config: %v\n", err)
		os.Exit(1)
	}

	store, err := db.Open(cfg.DBPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to open database: %v\n", err)
		os.Exit(1)
	}
	defer store.Close()

	tm := tunnel.NewManager(cfg.DataDir, cfg.Port, cfg.TunnelToken)

	rootCmd := &cobra.Command{
		Use:   "kino",
		Short: "Kino — Ultra-lightweight self-hosted media server",
		RunE: func(cmd *cobra.Command, args []string) error {
			return tui.Run(cfg, store, tm)
		},
	}

	rootCmd.AddCommand(&cobra.Command{
		Use:   "ui",
		Short: "Launch the interactive TUI control center",
		RunE: func(cmd *cobra.Command, args []string) error {
			return tui.Run(cfg, store, tm)
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "serve",
		Short: "Run the Kino HTTP media server in the foreground",
		RunE: func(cmd *cobra.Command, args []string) error {
			return runServe(cfg, store, tm)
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "start",
		Short: "Start the Kino server in the background",
		RunE: func(cmd *cobra.Command, args []string) error {
			pid, err := daemon.StartDetached(cfg.PIDPath, cfg.LogPath)
			if err != nil {
				return err
			}
			fmt.Printf("Kino server running in background (PID %d) on http://localhost:%d\n", pid, cfg.Port)
			return nil
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "stop",
		Short: "Stop the background Kino server",
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := daemon.StopProcess(cfg.PIDPath); err != nil {
				return err
			}
			fmt.Println("Kino server stopped.")
			return nil
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "restart",
		Short: "Restart the background Kino server",
		RunE: func(cmd *cobra.Command, args []string) error {
			_ = daemon.StopProcess(cfg.PIDPath)
			pid, err := daemon.StartDetached(cfg.PIDPath, cfg.LogPath)
			if err != nil {
				return err
			}
			fmt.Printf("Kino server restarted (PID %d).\n", pid)
			return nil
		},
	})

	serviceCmd := &cobra.Command{
		Use:   "service",
		Short: "Manage Kino as a native background system daemon",
	}
	serviceCmd.AddCommand(
		&cobra.Command{
			Use:   "install",
			Short: "Install and start Kino as an auto-starting system service",
			RunE: func(cmd *cobra.Command, args []string) error {
				st, err := daemon.Install()
				if err != nil {
					return err
				}
				fmt.Printf("Service installed via %s (%s)\n", st.Manager, st.UnitPath)
				return nil
			},
		},
		&cobra.Command{
			Use:   "uninstall",
			Short: "Stop and remove the Kino system service",
			RunE: func(cmd *cobra.Command, args []string) error {
				if err := daemon.Uninstall(); err != nil {
					return err
				}
				fmt.Println("Service uninstalled.")
				return nil
			},
		},
		&cobra.Command{
			Use:   "status",
			Short: "Show system service status",
			RunE: func(cmd *cobra.Command, args []string) error {
				st := daemon.Status()
				fmt.Printf("Manager: %s | Installed: %v | Running: %v\n", st.Manager, st.Installed, st.Running)
				return nil
			},
		},
	)
	rootCmd.AddCommand(serviceCmd)

	var tunnelToken string
	tunnelCmd := &cobra.Command{
		Use:   "tunnel",
		Short: "Manage built-in Cloudflare Tunnel (cloudflared)",
	}
	enableTunnelCmd := &cobra.Command{
		Use:   "enable",
		Short: "Start Cloudflare Tunnel and print public HTTPS URL",
		RunE: func(cmd *cobra.Command, args []string) error {
			if tunnelToken != "" {
				cfg.TunnelToken = tunnelToken
				cfg.AutoTunnel = true
				_ = cfg.Save()
			}
			st, err := tm.Enable(tunnelToken)
			if err != nil {
				return err
			}
			fmt.Printf("Cloudflare Tunnel enabled (%s): %s\n", st.Mode, st.PublicURL)
			return nil
		},
	}
	enableTunnelCmd.Flags().StringVar(&tunnelToken, "token", "", "Optional Cloudflare Zero Trust named tunnel token")

	tunnelCmd.AddCommand(
		enableTunnelCmd,
		&cobra.Command{
			Use:   "disable",
			Short: "Stop Cloudflare Tunnel",
			RunE: func(cmd *cobra.Command, args []string) error {
				cfg.AutoTunnel = false
				_ = cfg.Save()
				tm.Disable()
				fmt.Println("Cloudflare Tunnel disabled.")
				return nil
			},
		},
		&cobra.Command{
			Use:   "status",
			Short: "Print current Cloudflare Tunnel status and URL",
			RunE: func(cmd *cobra.Command, args []string) error {
				st := tm.Status()
				fmt.Printf("Enabled: %v | Mode: %s | URL: %s\n", st.Enabled, st.Mode, st.PublicURL)
				return nil
			},
		},
	)
	rootCmd.AddCommand(tunnelCmd)

	var libType string
	libraryCmd := &cobra.Command{
		Use:   "library",
		Short: "Manage media libraries",
	}
	addLibCmd := &cobra.Command{
		Use:   "add <path>",
		Short: "Add a media directory to Kino",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			abs, err := filepath.Abs(args[0])
			if err != nil {
				return err
			}
			info, err := os.Stat(abs)
			if err != nil || !info.IsDir() {
				return fmt.Errorf("directory does not exist: %s", abs)
			}
			lib := db.Library{
				ID:        uuid.NewString(),
				Name:      filepath.Base(abs),
				Path:      abs,
				MediaType: libType,
				CreatedAt: time.Now().Unix(),
			}
			if err := store.UpsertLibrary(lib); err != nil {
				return err
			}
			sc := scanner.New(store, cfg.ArtworkDir)
			n, err := sc.ScanAll(context.Background())
			if err != nil {
				return err
			}
			fmt.Printf("Added library '%s' (%s) and indexed %d items.\n", lib.Name, lib.Path, n)
			return nil
		},
	}
	addLibCmd.Flags().StringVar(&libType, "type", "mixed", "Library type: movies, shows, or mixed")
	libraryCmd.AddCommand(addLibCmd)
	rootCmd.AddCommand(libraryCmd)

	rootCmd.AddCommand(&cobra.Command{
		Use:   "scan",
		Short: "Scan all configured media libraries",
		RunE: func(cmd *cobra.Command, args []string) error {
			sc := scanner.New(store, cfg.ArtworkDir)
			n, err := sc.ScanAll(context.Background())
			if err != nil {
				return err
			}
			fmt.Printf("Scan complete: %d media items indexed.\n", n)
			return nil
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "update",
		Short: "Self-update Kino to the latest GitHub Release",
		RunE: func(cmd *cobra.Command, args []string) error {
			res, err := updater.SelfUpdate(cfg.PIDPath)
			if err != nil {
				return err
			}
			if !res.UpdateAvail {
				fmt.Printf("Kino is already up to date (%s).\n", res.CurrentVersion)
				return nil
			}
			fmt.Printf("Successfully updated Kino from %s to %s.\n", res.CurrentVersion, res.LatestVersion)
			return nil
		},
	})

	rootCmd.AddCommand(&cobra.Command{
		Use:   "version",
		Short: "Print Kino version",
		Run: func(cmd *cobra.Command, args []string) {
			fmt.Printf("kino %s (%s)\n", config.Version, config.Commit)
		},
	})

	if err := rootCmd.Execute(); err != nil {
		os.Exit(1)
	}
}

func runServe(cfg *config.Config, store *db.Store, tm *tunnel.Manager) error {
	_ = os.WriteFile(cfg.PIDPath, []byte(strconv.Itoa(os.Getpid())), 0o644)
	defer func() { _ = os.Remove(cfg.PIDPath) }()

	sc := scanner.New(store, cfg.ArtworkDir)
	eng := playback.NewEngine(store, cfg.TranscodeDir, cfg.HardwareAccel)
	srv := server.New(cfg, store, sc, eng, tm)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go sc.StartWatcher(ctx, 5*time.Minute)
	if cfg.AutoTunnel {
		go func() {
			_, _ = tm.Enable(cfg.TunnelToken)
		}()
	}

	errCh := make(chan error, 1)
	go func() {
		fmt.Printf("Kino %s listening on http://localhost:%d (hwaccel: %s)\n", config.Version, cfg.Port, eng.HWAccel())
		errCh <- srv.ListenAndServe()
	}()

	select {
	case <-ctx.Done():
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return srv.Shutdown(shutCtx)
	case err := <-errCh:
		return err
	}
}
