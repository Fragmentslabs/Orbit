# Computer Use on Linux

Linux is one more driver behind the same `ComputerDriver` contract
(`apps/desktop/electron/lib/computer/types.ts`). Tools, registry, safety, panels and
recording are the ones described in [computer-use.md](computer-use.md) and
[computer-use-windows.md](computer-use-windows.md).

> **State:** experimental. The host was exercised on Ubuntu/GNOME on Xorg (apps list, AT-SPI
> tree of a GTK4 app, window capture, hit-test). Typing, element actions and the global
> pointer follow the Windows semantics but have not been run against many toolkits yet.

```
drivers/linux.ts      createPersistentRunner('python3 -I -u host.py')
bridges/linux.py      one Python process, one JSON line per request (same protocol as Windows)
```

| op | Linux |
|---|---|
| `perms` | `gi` + AT-SPI importable, bus reachable; notes for Wayland, missing `xdotool`/`xprop`/Gdk |
| `apps` | `_NET_CLIENT_LIST_STACKING` (front→back) through `xprop`; name from the `.desktop` file, id = `WM_CLASS`, `exe` from `/proc` |
| `tree` | AT-SPI BFS with `maxNodes`/`maxDepth`/deadline; roles mapped to the AX vocabulary; `ref` = `r:<gen>:<n>` kept in the host; password fields never expose the value |
| `capture` | Gdk `pixbuf_get_from_window` of the X window (X11 only) |
| `element` | Action iface (`press`), EditableText (`setValue`), Text (`select`), `focus` stores the text target |
| `hit` / `scrollAx` | `get_accessible_at_point` + ancestors; scroll bar `Value` iface |
| `keys` | directed: `type` inserts at the caret through EditableText; shortcuts and global `type`: `xdotool` |
| `mouse`/`drag`/`scroll` | global pointer only (`xdotool`), brings the window to the front first |
| `openApp` | running window → `windowactivate`; else `gtk-launch` by `.desktop` id/name, else a binary on PATH |
| `restore` | puts `org.a11y.Status IsEnabled` back if Orbit was the one that turned it on |

**Decisions.** Coordinates are physical X11 pixels, so `scaleFor` is 1 (like Windows). Keys reuse
the Windows virtual-key codes and flags (`keys.ts`), which the host translates to X11 key names;
`cmd` becomes Ctrl, `super` is the Super key. Directed mode is AT-SPI only: a synthetic
`XSendEvent` is ignored by GTK, Qt and Chromium. The stop shortcut is `Ctrl+Shift+.`.
Chromium, Electron and Firefox publish their tree only after the a11y flag is set; `tree` with
`enhance` sets it for the session and `restore` undoes it.

**Requirements.** `python3-gi`, `gir1.2-atspi-2.0`, `gir1.2-gdk-3.0`, `at-spi2-core`, `xdotool`,
`x11-utils` (xprop). **Wayland:** the tree and AT-SPI actions work; window list, capture and global
input only reach X11/XWayland apps — the Preferences panel says so.

**Safety.** Password managers (1Password, Bitwarden, KeePassXC, Seahorse), polkit agents and
system settings are on the denylist (`safety.ts`); Linux browsers are approved per site.
