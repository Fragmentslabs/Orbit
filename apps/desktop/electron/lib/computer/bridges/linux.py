#!/usr/bin/env python3
# Orbit Computer Use — Linux host (X11 + AT-SPI).
#
# ONE persistent process: it reads one JSON request per line on stdin
# ({"id":7,"op":"tree","args":{...}}) and answers one line per request on stdout
# ({"id":7,"ok":true,"result":...} or {"id":7,"ok":false,"error":{"code","message"}}).
# Same protocol and same operations as the Windows host (see docs/computer-use-linux.md).
#
#   accessibility tree, element actions, text: AT-SPI (gi.repository.Atspi)
#   windows, z-order, active window:           EWMH properties through xprop
#   geometry and capture:                      Gdk 3 (X11)
#   global pointer and keyboard:               xdotool
#
# Only the Python standard library plus PyGObject (python3-gi, gir1.2-atspi-2.0,
# gir1.2-gdk-3.0) are needed. Nothing here ever raises out of the loop: every failure
# becomes {"ok": false, "error": {...}} with a message the model can act on.

import json
import os
import warnings
import re
import shutil
import subprocess
import sys
import time

# stdout carries the protocol and nothing else: library chatter goes to stderr.
_proto = sys.stdout
sys.stdout = sys.stderr
warnings.filterwarnings("ignore")

IMPORT_ERROR = None
try:
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib  # noqa: F401

    try:
        gi.require_version("Gdk", "3.0")
        gi.require_version("GdkX11", "3.0")
        from gi.repository import Gdk, GdkX11  # noqa: F401
    except Exception:  # capture degrades, the rest keeps working
        Gdk = None
        GdkX11 = None
except Exception as exc:  # pragma: no cover - depends on the machine
    IMPORT_ERROR = str(exc)
    Atspi = None
    Gdk = None
    GdkX11 = None


class HostError(Exception):
    def __init__(self, code, message):
        Exception.__init__(self, message)
        self.code = code
        self.message = message


INSTALL_HINT = (
    "Install the AT-SPI bindings (Debian/Ubuntu: sudo apt install python3-gi gir1.2-atspi-2.0 "
    "gir1.2-gdk-3.0 at-spi2-core; Fedora: sudo dnf install python3-gobject at-spi2-core; "
    "Arch: sudo pacman -S python-gobject at-spi2-core)."
)

SESSION_TYPE = os.environ.get("XDG_SESSION_TYPE", "").lower()
IS_WAYLAND = SESSION_TYPE == "wayland" or (bool(os.environ.get("WAYLAND_DISPLAY")) and not os.environ.get("DISPLAY"))
HAS_X = bool(os.environ.get("DISPLAY"))

# ------------------------------------------------------------------ small helpers


def sh(cmd, timeout=5, check=False):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        raise HostError("unavailable", "%s is not installed. Install it (Debian/Ubuntu: sudo apt install %s)." % (cmd[0], cmd[0]))
    except subprocess.TimeoutExpired:
        raise HostError("timeout", "%s took too long." % cmd[0])
    if check and p.returncode != 0:
        raise HostError("bridgeError", "%s failed: %s" % (cmd[0], (p.stderr or p.stdout).strip()[:200]))
    return p.stdout


def have(tool):
    return shutil.which(tool) is not None


def clip(text, limit):
    if text is None:
        return None
    return text if len(text) <= limit else text[:limit]


def num(args, key, default=0):
    v = args.get(key)
    try:
        return default if v is None else int(round(float(v)))
    except (TypeError, ValueError):
        return default


def require_x(what):
    if not HAS_X:
        raise HostError(
            "unavailable",
            "%s needs an X11 session (DISPLAY is not set). On a Wayland-only session Orbit can read and act through accessibility "
            "only; log in with the \"on Xorg\" session for the screenshot, global pointer and keyboard." % what,
        )


# ------------------------------------------------------------------ windows (EWMH)


def xprop_root(prop):
    out = sh(["xprop", "-root", prop])
    return re.findall(r"0x[0-9a-fA-F]+", out)


class XWin(object):
    __slots__ = ("id", "pid", "title", "wm_class", "hidden", "skip", "transient", "frame", "kind")


def window_info(wid):
    out = sh(["xprop", "-id", wid, "_NET_WM_PID", "_NET_WM_NAME", "WM_NAME", "WM_CLASS", "_NET_WM_STATE", "_NET_WM_WINDOW_TYPE", "WM_TRANSIENT_FOR"])
    w = XWin()
    w.id = int(wid, 16)
    w.pid = 0
    w.title = None
    w.wm_class = None
    w.hidden = False
    w.skip = False
    w.transient = False
    w.kind = ""
    w.frame = None
    for line in out.splitlines():
        if line.startswith("_NET_WM_PID"):
            m = re.search(r"=\s*(\d+)", line)
            if m:
                w.pid = int(m.group(1))
        elif line.startswith("_NET_WM_NAME"):
            m = re.search(r'=\s*"(.*)"', line)
            if m:
                w.title = bytes(m.group(1), "utf-8").decode("unicode_escape", "ignore") if "\\" in m.group(1) else m.group(1)
        elif line.startswith("WM_NAME") and w.title is None:
            m = re.search(r'=\s*"(.*)"', line)
            if m:
                w.title = m.group(1)
        elif line.startswith("WM_CLASS"):
            parts = re.findall(r'"([^"]*)"', line)
            if parts:
                w.wm_class = parts[-1]
        elif line.startswith("_NET_WM_STATE"):
            w.hidden = "_NET_WM_STATE_HIDDEN" in line
            w.skip = "_NET_WM_STATE_SKIP_TASKBAR" in line
        elif line.startswith("_NET_WM_WINDOW_TYPE"):
            w.kind = line.split("=", 1)[-1]
        elif line.startswith("WM_TRANSIENT_FOR") and "window id" in line:
            w.transient = True
    return w


_gdk_display = None


def gdk_display():
    global _gdk_display
    if _gdk_display is None:
        if Gdk is None or not HAS_X:
            return None
        Gdk.init([])
        _gdk_display = Gdk.Display.get_default()
    return _gdk_display


def gdk_window(xid):
    display = gdk_display()
    if display is None or GdkX11 is None:
        return None
    try:
        return GdkX11.X11Window.foreign_new_for_display(display, xid)
    except Exception:
        return None


def window_frame(xid):
    """[x, y, w, h] of the client area in root (physical) pixels."""
    gw = gdk_window(xid)
    if gw is not None:
        try:
            _, ox, oy = gw.get_origin()
            return [ox, oy, gw.get_width(), gw.get_height()]
        except Exception:
            pass
    out = sh(["xdotool", "getwindowgeometry", "--shell", str(xid)])
    kv = dict(re.findall(r"(\w+)=(-?\d+)", out))
    if "WIDTH" not in kv:
        return None
    return [int(kv["X"]), int(kv["Y"]), int(kv["WIDTH"]), int(kv["HEIGHT"])]


def exe_of(pid):
    try:
        return os.path.basename(os.readlink("/proc/%d/exe" % pid))
    except OSError:
        return None


_DESKTOP_NAMES = {}


def desktop_name_for(wm_class, exe):
    """Friendly name from the .desktop file (StartupWMClass, id or Exec) — "Files" instead of "org.gnome.Nautilus"."""
    key = (wm_class or "", exe or "")
    if key in _DESKTOP_NAMES:
        return _DESKTOP_NAMES[key]
    found = None
    dirs = [os.path.expanduser("~/.local/share/applications"), "/usr/local/share/applications", "/usr/share/applications", "/var/lib/flatpak/exports/share/applications", "/var/lib/snapd/desktop/applications"]
    wc = (wm_class or "").lower()
    eb = (exe or "").lower()
    for d in dirs:
        if found or not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if not fn.endswith(".desktop"):
                continue
            ident = fn[:-8].lower()
            try:
                with open(os.path.join(d, fn), "r", errors="ignore") as f:
                    body = f.read()
            except OSError:
                continue
            if re.search(r"^(NoDisplay|Hidden)=true", body, re.M):
                continue
            swm = re.search(r"^StartupWMClass=(.+)$", body, re.M)
            exe_m = re.search(r"^Exec=(?:env\s+\S+=\S+\s+)?(\S+)", body, re.M)
            exec_bin = os.path.basename(exe_m.group(1)).lower() if exe_m else ""
            if (wc and (ident == wc or (swm and swm.group(1).strip().lower() == wc))) or (eb and exec_bin == eb):
                nm = re.search(r"^Name=(.+)$", body, re.M)
                if nm:
                    found = nm.group(1).strip()
                    break
    _DESKTOP_NAMES[key] = found
    return found


def app_name_of(pid, wm_class, exe):
    friendly = desktop_name_for(wm_class, exe)
    if friendly:
        return friendly
    try:
        with open("/proc/%d/comm" % pid, "r") as f:
            comm = f.read().strip()
    except OSError:
        comm = None
    return wm_class or comm or exe or ("pid %d" % pid)


def active_window_id():
    ids = xprop_root("_NET_ACTIVE_WINDOW")
    return int(ids[0], 16) if ids else 0


_WINDOWS_CACHE = {"at": 0.0, "wins": None}
_WINDOWS_TTL = 1.0


def invalidate_windows():
    _WINDOWS_CACHE["wins"] = None


def list_windows():
    """Visible top-level windows, front to back, cached for ~1 s (one xprop per window is costly)."""
    now = time.time()
    cached = _WINDOWS_CACHE["wins"]
    if cached is not None and now - _WINDOWS_CACHE["at"] < _WINDOWS_TTL:
        return cached
    wins = _list_windows_uncached()
    _WINDOWS_CACHE["wins"] = wins
    _WINDOWS_CACHE["at"] = now
    return wins


def _list_windows_uncached():
    """Visible top-level windows, front to back (xprop _NET_CLIENT_LIST_STACKING is back to front)."""
    require_x("Listing windows")
    stacking = xprop_root("_NET_CLIENT_LIST_STACKING") or xprop_root("_NET_CLIENT_LIST")
    wins = []
    for wid in reversed(stacking):
        try:
            w = window_info(wid)
        except HostError:
            continue
        if w.pid <= 0 or w.skip and w.transient:
            continue
        if any(t in w.kind for t in ("_NET_WM_WINDOW_TYPE_DOCK", "_NET_WM_WINDOW_TYPE_DESKTOP", "_NET_WM_WINDOW_TYPE_NOTIFICATION", "_NET_WM_WINDOW_TYPE_TOOLTIP", "_NET_WM_WINDOW_TYPE_DND")):
            continue
        w.frame = window_frame(w.id)
        if w.frame is None or w.frame[2] <= 1 or w.frame[3] <= 1:
            continue
        wins.append(w)
    return wins


def op_apps(_a):
    wins = list_windows()
    active = active_window_id()
    by_pid = {}
    order = []
    for w in wins:
        if w.pid not in by_pid:
            by_pid[w.pid] = {"visible": [], "hidden": [], "wm_class": w.wm_class}
            order.append(w.pid)
        (by_pid[w.pid]["hidden"] if w.hidden else by_pid[w.pid]["visible"]).append(w)
    apps = []
    windows = []
    for pid in order:
        group = by_pid[pid]
        exe = exe_of(pid)
        wm_class = group["wm_class"]
        bundle = (wm_class or exe or "").strip() or None
        apps.append(
            {
                "pid": pid,
                "bundleId": bundle,
                "name": app_name_of(pid, wm_class, exe),
                "active": any(w.id == active for w in group["visible"] + group["hidden"]),
                "hidden": not group["visible"],
                "exe": exe,
            }
        )
        for w in group["visible"]:
            windows.append({"id": w.id, "pid": pid, "title": w.title, "frame": w.frame})
    # The apps are ordered by their frontmost window (list_windows is front to back).
    return {"apps": apps, "windows": windows}


# ------------------------------------------------------------------ AT-SPI


A11Y_FLAG_WE_SET = {"value": False}


def a11y_status_call(method, *extra):
    cmd = [
        "gdbus", "call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus",
        "--method", method,
    ] + list(extra)
    return sh(cmd, timeout=3)


def a11y_enabled():
    try:
        out = a11y_status_call("org.freedesktop.DBus.Properties.Get", "org.a11y.Status", "IsEnabled")
        return "true" in out
    except HostError:
        return False


def a11y_enable():
    """Chromium, Electron and Firefox only publish their tree once a client asks (the IsEnabled flag)."""
    if a11y_enabled():
        return False
    try:
        a11y_status_call("org.freedesktop.DBus.Properties.Set", "org.a11y.Status", "IsEnabled", "<true>")
        A11Y_FLAG_WE_SET["value"] = True
        return True
    except HostError:
        return False


def a11y_restore():
    if A11Y_FLAG_WE_SET["value"]:
        try:
            a11y_status_call("org.freedesktop.DBus.Properties.Set", "org.a11y.Status", "IsEnabled", "<false>")
        except HostError:
            pass
        A11Y_FLAG_WE_SET["value"] = False


def need_atspi():
    if Atspi is None:
        raise HostError("axDenied", "AT-SPI is not available to Python (%s). %s" % (IMPORT_ERROR, INSTALL_HINT))


_atspi_ready = {"v": False}


def atspi_init():
    need_atspi()
    if not _atspi_ready["v"]:
        Atspi.init()
        _atspi_ready["v"] = True


def desktop_apps():
    atspi_init()
    desktop = Atspi.get_desktop(0)
    out = []
    for i in range(desktop.get_child_count()):
        try:
            child = desktop.get_child_at_index(i)
        except Exception:
            continue
        if child is not None:
            out.append(child)
    return out


def app_of_pid(pid):
    for acc in desktop_apps():
        try:
            if acc.get_process_id() == pid:
                return acc
        except Exception:
            continue
    return None


def role_name(acc):
    try:
        return acc.get_role()
    except Exception:
        return Atspi.Role.UNKNOWN


def states_of(acc):
    try:
        ss = acc.get_state_set()
        return set(ss.get_states())
    except Exception:
        return set()


def ext_frame(acc):
    try:
        comp = acc.get_component_iface()
        if comp is None:
            return None
        r = comp.get_extents(Atspi.CoordType.SCREEN)
        if r.width <= 0 or r.height <= 0 or r.x <= -32000:
            return None
        return [r.x, r.y, r.width, r.height]
    except Exception:
        return None


def safe_name(acc):
    try:
        return acc.get_name() or None
    except Exception:
        return None


# Atspi.Role -> AX vocabulary the rest of the module already speaks (format.ts passes AX* through).
def _build_role_map():
    names = {
        "ALERT": "AXGroup", "ANIMATION": "AXImage", "ARROW": "AXButton", "CALENDAR": "AXGroup", "CANVAS": "AXImage",
        "CHECK_BOX": "AXCheckBox", "CHECK_MENU_ITEM": "AXMenuItem", "COLOR_CHOOSER": "AXColorWell", "COLUMN_HEADER": "AXColumn",
        "COMBO_BOX": "AXComboBox", "DATE_EDITOR": "AXTextField", "DESKTOP_ICON": "AXImage", "DESKTOP_FRAME": "AXGroup",
        "DIAL": "AXSlider", "DIALOG": "AXSheet", "DIRECTORY_PANE": "AXList", "DRAWING_AREA": "AXImage", "FILE_CHOOSER": "AXGroup",
        "FILLER": "AXGroup", "FOCUS_TRAVERSABLE": "AXGroup", "FONT_CHOOSER": "AXGroup", "FRAME": "AXWindow", "GLASS_PANE": "AXGroup",
        "HTML_CONTAINER": "AXWebArea", "ICON": "AXImage", "IMAGE": "AXImage", "INTERNAL_FRAME": "AXWindow", "LABEL": "AXStaticText",
        "LAYERED_PANE": "AXGroup", "LINK": "AXLink", "LIST": "AXList", "LIST_ITEM": "AXRow", "MENU": "AXMenuBarItem", "MENU_BAR": "AXMenuBar",
        "MENU_ITEM": "AXMenuItem", "OPTION_PANE": "AXGroup", "PAGE_TAB": "AXTab", "PAGE_TAB_LIST": "AXTabGroup", "PANEL": "AXGroup",
        "PASSWORD_TEXT": "AXSecureTextField", "POPUP_MENU": "AXMenu", "PROGRESS_BAR": "AXProgressIndicator", "PUSH_BUTTON": "AXButton",
        "RADIO_BUTTON": "AXRadioButton", "RADIO_MENU_ITEM": "AXMenuItem", "ROOT_PANE": "AXGroup", "ROW_HEADER": "AXRow",
        "SCROLL_BAR": "AXScrollBar", "SCROLL_PANE": "AXScrollArea", "SEPARATOR": "AXSplitter", "SLIDER": "AXSlider",
        "SPIN_BUTTON": "AXIncrementor", "SPLIT_PANE": "AXSplitGroup", "STATUS_BAR": "AXGroup", "TABLE": "AXTable", "TABLE_CELL": "AXCell",
        "TABLE_COLUMN_HEADER": "AXColumn", "TABLE_ROW_HEADER": "AXRow", "TEAROFF_MENU_ITEM": "AXMenuItem", "TERMINAL": "AXTextArea",
        "TEXT": "AXTextField", "TOGGLE_BUTTON": "AXCheckBox", "TOOL_BAR": "AXToolbar", "TOOL_TIP": "AXHelpTag", "TREE": "AXOutline",
        "TREE_TABLE": "AXOutline", "TREE_ITEM": "AXTreeItem", "UNKNOWN": "AXUnknown", "VIEWPORT": "AXGroup", "WINDOW": "AXWindow",
        "HEADER": "AXGroup", "FOOTER": "AXGroup", "PARAGRAPH": "AXStaticText", "RULER": "AXGroup", "APPLICATION": "AXApplication",
        "AUTOCOMPLETE": "AXComboBox", "EDITBAR": "AXTextField", "EMBEDDED": "AXGroup", "ENTRY": "AXTextField", "CHART": "AXImage",
        "CAPTION": "AXStaticText", "DOCUMENT_FRAME": "AXTextArea", "HEADING": "AXHeading", "PAGE": "AXGroup", "SECTION": "AXGroup",
        "REDUNDANT_OBJECT": "AXGroup", "FORM": "AXGroup", "INPUT_METHOD_WINDOW": "AXWindow", "TABLE_ROW": "AXRow", "TREE_ITEM_NODE": "AXTreeItem",
        "DOCUMENT_SPREADSHEET": "AXTable", "DOCUMENT_PRESENTATION": "AXGroup", "DOCUMENT_TEXT": "AXTextArea", "DOCUMENT_WEB": "AXWebArea",
        "DOCUMENT_EMAIL": "AXTextArea", "COMMENT": "AXStaticText", "LIST_BOX": "AXList", "GROUPING": "AXGroup", "IMAGE_MAP": "AXImage",
        "NOTIFICATION": "AXGroup", "INFO_BAR": "AXGroup", "LEVEL_BAR": "AXLevelIndicator", "TITLE_BAR": "AXGroup", "BLOCK_QUOTE": "AXGroup",
        "AUDIO": "AXGroup", "VIDEO": "AXGroup", "DEFINITION": "AXStaticText", "ARTICLE": "AXGroup", "LANDMARK": "AXGroup", "LOG": "AXGroup",
        "MARQUEE": "AXStaticText", "MATH": "AXStaticText", "RATING": "AXSlider", "TIMER": "AXStaticText", "STATIC": "AXStaticText",
        "MATH_FRACTION": "AXStaticText", "MATH_ROOT": "AXStaticText", "SUBSCRIPT": "AXStaticText", "SUPERSCRIPT": "AXStaticText",
        "DESCRIPTION_LIST": "AXList", "DESCRIPTION_TERM": "AXStaticText", "DESCRIPTION_VALUE": "AXStaticText", "FOOTNOTE": "AXStaticText",
        "CONTENT_DELETION": "AXStaticText", "CONTENT_INSERTION": "AXStaticText", "MARK": "AXStaticText", "SUGGESTION": "AXStaticText",
        "PUSH_BUTTON_MENU": "AXMenuButton",
    }
    out = {}
    for name, ax in names.items():
        member = getattr(Atspi.Role, name, None)
        if member is not None:
            out[member] = ax
    return out


ROLE_MAP = {}


def ax_role(acc):
    if not ROLE_MAP and Atspi is not None:
        ROLE_MAP.update(_build_role_map())
    return ROLE_MAP.get(role_name(acc), "AXUnknown")


# Action names (AT-SPI, toolkit specific) -> AX actions the model and act.ts know.
def ax_action_of(name):
    n = (name or "").lower()
    if n in ("click", "press", "activate", "jump", "toggle", "check", "uncheck", "select all", "open", "invoke", "default", "push", "gtk-activate", "clicked"):
        return "AXPress"
    if n in ("expand", "expand or contract", "expand or collapse", "open-popup"):
        return "AXExpand"
    if n in ("collapse", "contract", "close-popup"):
        return "AXCollapse"
    if n in ("select", "pick", "switch"):
        return "AXPick"
    if n in ("menu", "showmenu", "show menu", "popup", "popup menu", "context menu", "contextmenu"):
        return "AXShowMenu"
    if n in ("increment", "up"):
        return "AXIncrement"
    if n in ("decrement", "down"):
        return "AXDecrement"
    if n in ("cancel", "close"):
        return "AXCancel"
    if n in ("confirm", "ok"):
        return "AXConfirm"
    return None


def actions_of(acc):
    """[(ax_name, index)] of the AT-SPI actions of the element, without repeats."""
    out = []
    try:
        ai = acc.get_action_iface()
        if ai is None:
            return out
        for i in range(ai.get_n_actions()):
            ax = ax_action_of(ai.get_action_name(i))
            if ax and ax not in [o[0] for o in out]:
                out.append((ax, i))
    except Exception:
        pass
    return out


def text_of(acc, limit):
    try:
        ti = acc.get_text_iface()
        if ti is None:
            return None
        n = ti.get_character_count()
        if n <= 0:
            return ""
        return clip(ti.get_text(0, min(n, limit)), limit)
    except Exception:
        return None


def value_of(acc, role, st, limit):
    ax = role
    if ax in ("AXTextField", "AXTextArea", "AXComboBox"):
        return text_of(acc, limit)
    if ax == "AXSecureTextField":
        return None
    if ax in ("AXSlider", "AXIncrementor", "AXProgressIndicator", "AXScrollBar", "AXLevelIndicator"):
        try:
            vi = acc.get_value_iface()
            if vi is not None:
                return ("%g" % vi.get_current_value())
        except Exception:
            return None
    if ax in ("AXCheckBox", "AXRadioButton", "AXMenuItem"):
        if Atspi.StateType.CHECKED in st or Atspi.StateType.PRESSED in st:
            return "1"
        if Atspi.StateType.CHECKABLE in st:
            return "0"
    return None


def doc_url(acc):
    try:
        di = acc.get_document_iface()
        if di is not None:
            url = di.get_document_attribute_value("DocURL") or di.get_document_attribute_value("URI")
            if url:
                return url
    except Exception:
        pass
    try:
        attrs = acc.get_attributes() or {}
        return attrs.get("DocURL") or attrs.get("URI")
    except Exception:
        return None


# Host state kept between operations (like the Windows host's ref map).
class RefMap(object):
    def __init__(self, gen):
        self.gen = gen
        self.items = {}
        self.window_id = 0
        self.window = None  # the AT-SPI accessible of the observed window


REFS = {}  # pid -> RefMap
GEN = {"n": 0}
FOCUS_TARGET = {}  # pid -> (accessible, expires_at)


def node_of(acc, node_id, parent, depth, path, ref, text_limit, st=None):
    st = st if st is not None else states_of(acc)
    role = ax_role(acc)
    name = safe_name(acc)
    desc = None
    try:
        desc = acc.get_description() or None
    except Exception:
        pass
    frame = ext_frame(acc)
    acts = actions_of(acc)
    secure = role == "AXSecureTextField"
    url = None
    if role == "AXWebArea":
        url = doc_url(acc)
    try:
        child_count = acc.get_child_count()
    except Exception:
        child_count = 0
    node = {
        "id": node_id,
        "parent": parent,
        "depth": depth,
        "path": path,
        "ref": ref,
        "role": role,
        "subrole": None,
        "title": name,
        "value": None if secure else value_of(acc, role, st, text_limit),
        "desc": desc,
        "frame": frame,
        "enabled": Atspi.StateType.ENABLED in st or Atspi.StateType.SENSITIVE in st,
        "focused": Atspi.StateType.FOCUSED in st,
        "placeholder": None,
        "help": None,
        "selected": Atspi.StateType.SELECTED in st,
        "url": url,
        "secure": secure,
        "childCount": child_count,
        "actions": [a[0] for a in actions_of(acc)] if acts else [],
    }
    return node


def find_window(app, ref):
    """The AT-SPI window of the app that matches the requested frame/title."""
    frame = ref.get("frame") or [0, 0, 0, 0]
    title = ref.get("title")
    best = None
    best_score = -1
    for i in range(app.get_child_count()):
        try:
            win = app.get_child_at_index(i)
        except Exception:
            continue
        if win is None:
            continue
        score = 0
        f = ext_frame(win)
        if f:
            dx = abs(f[0] - frame[0]) + abs(f[1] - frame[1]) + abs(f[2] - frame[2]) + abs(f[3] - frame[3])
            score += max(0, 400 - dx)
        if title and safe_name(win) == title:
            score += 500
        if Atspi.StateType.ACTIVE in states_of(win):
            score += 20
        if score > best_score:
            best, best_score = win, score
    return best


def op_tree(a):
    atspi_init()
    pid = num(a, "pid")
    # Chromium/Electron/Firefox only publish their tree once the flag is on; restore() undoes it.
    # The flag is session-wide: it makes EVERY Chromium/Electron app build its full AX tree
    # (hundreds of MB on a small machine), so it only goes on when the caller asked to enhance.
    if a.get("enhance"):
        a11y_enable()
    app = app_of_pid(pid)
    if app is None:
        raise HostError("appNotFound", "The app (pid %d) does not expose accessibility. Its toolkit may not support AT-SPI (or the app was started before accessibility was on — restart it)." % pid)
    window = find_window(app, a.get("window") or {})
    if window is None:
        raise HostError("windowNotFound", "The app has no accessible window that matches — call cu_apps again.")
    started = time.time()
    max_nodes = max(1, num(a, "maxNodes", 250))
    max_depth = num(a, "maxDepth", 40) or 40
    text_limit = num(a, "textLimit", 200) or 200
    deadline_ms = num(a, "deadlineMs", 6000) or 6000
    GEN["n"] += 1
    refs = RefMap(GEN["n"])
    refs.window = window
    refs.window_id = (a.get("window") or {}).get("id", 0) or 0
    REFS[pid] = refs

    nodes = []
    truncated = None
    omitted = 0
    queue = [(window, -1, 0, [])]
    focused_id = None
    head = 0
    while head < len(queue):
        acc, parent, depth, path = queue[head]
        head += 1
        if len(nodes) >= max_nodes:
            truncated = "maxNodes"
            omitted += len(queue) - head + 1
            break
        if (time.time() - started) * 1000 > deadline_ms:
            truncated = "deadline"
            omitted += len(queue) - head + 1
            break
        st = states_of(acc)
        # Hidden pages (inactive tabs, collapsed popups) are noise: they are not on screen.
        if depth > 0 and Atspi.StateType.SHOWING not in st and Atspi.StateType.VISIBLE not in st:
            continue
        if depth > 0 and Atspi.StateType.SHOWING not in st and Atspi.StateType.VISIBLE in st and ext_frame(acc) is None:
            continue
        node_id = len(nodes)
        ref = "r:%d:%d" % (refs.gen, node_id)
        node = node_of(acc, node_id, parent, depth, path, ref, text_limit, st)
        nodes.append(node)
        refs.items[ref] = acc
        if node["focused"]:
            focused_id = node_id
        if depth >= max_depth:
            continue
        try:
            n = acc.get_child_count()
        except Exception:
            n = 0
        # Chromium reports a huge number of children for big lists: cap what one node expands.
        for i in range(min(n, 400)):
            try:
                child = acc.get_child_at_index(i)
            except Exception:
                continue
            if child is not None:
                queue.append((child, node_id, depth + 1, path + [i]))
        if n > 400:
            node["omittedChildren"] = n - 400
    return {
        "nodes": nodes,
        "focusedId": focused_id,
        "truncated": truncated,
        "omitted": omitted,
        "timeouts": 0,
        "enhanced": bool(a.get("enhance")),
        "ms": int((time.time() - started) * 1000),
    }


# ------------------------------------------------------------------ element resolution


def resolve(a, pid):
    ref = a.get("ref")
    refs = REFS.get(pid)
    acc = None
    if ref and refs and ref in refs.items:
        acc = refs.items[ref]
    if acc is None:
        # Fallback: walk the path from the window.
        app = app_of_pid(pid)
        if app is None:
            raise HostError("appNotFound", "The app is no longer running or no longer exposes accessibility.")
        node = find_window(app, a.get("window") or {})
        if node is None:
            raise HostError("windowNotFound", "The window is gone — call cu_apps again.")
        for idx in a.get("path") or []:
            try:
                node = node.get_child_at_index(idx)
            except Exception:
                node = None
            if node is None:
                raise HostError("staleRef" if ref else "staleIndex", "The element no longer exists — call cu_observe again.")
        acc = node
    # Identity check: never act on a different element than the one the model saw.
    try:
        acc.get_role()
        acc.get_child_count()
    except Exception:
        raise HostError("staleRef", "The element no longer exists — call cu_observe again.")
    expect = a.get("expect") or {}
    if expect.get("role") and ax_role(acc) != expect["role"]:
        raise HostError("staleIndex", "The element changed (it was %s, now %s) — call cu_observe again." % (expect["role"], ax_role(acc)))
    if expect.get("title") and safe_name(acc) != expect["title"]:
        raise HostError("staleIndex", "The element changed (title is now %r) — call cu_observe again." % safe_name(acc))
    return acc


def snapshot(acc):
    st = states_of(acc)
    n = node_of(acc, 0, -1, 0, [], None, 200, st)
    for k in ("id", "parent", "depth", "path", "ref"):
        n.pop(k, None)
    return n


def do_action(acc, wanted):
    for ax, idx in actions_of(acc):
        if ax in wanted:
            try:
                ai = acc.get_action_iface()
                ok = ai.do_action(idx)
            except Exception:
                ok = False
            if ok:
                return ax
    return None


def selection_of(acc):
    try:
        ti = acc.get_text_iface()
        if ti is None:
            return None
        if ti.get_n_selections() > 0:
            sel = ti.get_selection(0)
            start, end = sel.start_offset, sel.end_offset
            if start > end:
                start, end = end, start
            return {"location": start, "length": end - start, "text": clip(ti.get_text(start, end), 120)}
        return {"location": ti.get_caret_offset(), "length": 0, "text": None}
    except Exception:
        return None


def read_back(acc):
    return text_of(acc, 500)


def op_element(a):
    atspi_init()
    pid = num(a, "pid")
    acc = resolve(a, pid)
    kind = a.get("kind")
    if kind == "info":
        return {"done": "info", "node": snapshot(acc)}
    if kind == "press":
        done = do_action(acc, a.get("actions") or ["AXPress"])
        if done:
            return {"done": "press", "action": done, "node": snapshot(acc)}
        # Selectable items without an action (list rows, tabs): select through the Selection iface.
        if "AXPick" in (a.get("actions") or []):
            try:
                parent = acc.get_parent()
                si = parent.get_selection_iface() if parent is not None else None
                if si is not None and si.select_child(acc.get_index_in_parent()):
                    return {"done": "press", "action": "AXPick", "node": snapshot(acc)}
            except Exception:
                pass
        return {"done": None, "node": snapshot(acc)}
    if kind == "focus":
        try:
            comp = acc.get_component_iface()
            ok = bool(comp.grab_focus()) if comp is not None else False
        except Exception:
            ok = False
        FOCUS_TARGET[pid] = (acc, time.time() + 10)
        return {"done": "focus" if ok else "focus", "node": snapshot(acc)}
    if kind == "setValue":
        value = a.get("value") or ""
        try:
            et = acc.get_editable_text_iface()
            if et is not None and et.set_text_contents(value):
                return {"done": "setValue", "node": snapshot(acc), "readBack": read_back(acc)}
        except Exception:
            pass
        try:
            vi = acc.get_value_iface()
            if vi is not None:
                vi.set_current_value(float(value))
                return {"done": "setValue", "node": snapshot(acc), "readBack": ("%g" % vi.get_current_value())}
        except Exception:
            pass
        return {"done": None, "node": snapshot(acc)}
    if kind == "select":
        try:
            ti = acc.get_text_iface()
        except Exception:
            ti = None
        if ti is None:
            return {"done": None, "node": snapshot(acc)}
        n = ti.get_character_count()
        full = ti.get_text(0, n) if n else ""
        start, end = 0, n
        find = a.get("find")
        if find:
            frm, found = 0, -1
            for _ in range(max(1, num(a, "occurrence", 1))):
                found = full.find(find, frm)
                if found < 0:
                    break
                frm = found + len(find)
            if found < 0:
                return {"done": None, "node": snapshot(acc)}
            start, end = found, found + len(find)
        try:
            if ti.get_n_selections() > 0:
                ti.set_selection(0, start, end)
            else:
                ti.add_selection(start, end)
        except Exception:
            return {"done": None, "node": snapshot(acc)}
        FOCUS_TARGET[pid] = (acc, time.time() + 10)
        return {"done": "select", "node": snapshot(acc), "selection": {"location": start, "length": end - start, "text": clip(full[start:end], 120)}}
    raise HostError("badRequest", "Unknown element kind: %s" % kind)


# ------------------------------------------------------------------ hit-test, focus, selection, scroll


def deepest_at(app, x, y):
    cur = app
    best = None
    for _ in range(40):
        found = None
        try:
            comp = cur.get_component_iface()
            if comp is not None:
                found = comp.get_accessible_at_point(x, y, Atspi.CoordType.SCREEN)
        except Exception:
            found = None
        if found is None:
            # An application root has no extents: ask each window.
            if cur is app:
                for i in range(app.get_child_count()):
                    try:
                        win = app.get_child_at_index(i)
                        comp = win.get_component_iface() if win is not None else None
                        hit = comp.get_accessible_at_point(x, y, Atspi.CoordType.SCREEN) if comp is not None else None
                    except Exception:
                        hit = None
                    if hit is not None:
                        found = hit
                        break
            if found is None:
                break
        if best is not None and found == best:
            break
        best = found
        cur = found
    return best


def is_editable_text(acc):
    try:
        return acc.get_editable_text_iface() is not None and Atspi.StateType.EDITABLE in states_of(acc)
    except Exception:
        return False


def op_hit(a):
    atspi_init()
    pid = num(a, "pid")
    app = app_of_pid(pid)
    if app is None:
        raise HostError("appNotFound", "The app does not expose accessibility.")
    x, y = num(a, "x"), num(a, "y")
    el = deepest_at(app, x, y)
    if el is None:
        return {"done": None}
    wanted = a.get("actions") or ["AXPress"]
    node = el
    for _ in range(8):  # the label inside a button: the action lives on an ancestor
        if node is None:
            break
        done = do_action(node, wanted)
        if done:
            return {"done": "press", "action": done, "node": snapshot(node)}
        if a.get("focusText") and is_editable_text(node):
            try:
                comp = node.get_component_iface()
                if comp is not None:
                    comp.grab_focus()
            except Exception:
                pass
            FOCUS_TARGET[pid] = (node, time.time() + 10)
            return {"done": "focus", "node": snapshot(node)}
        try:
            node = node.get_parent()
        except Exception:
            node = None
        if node is not None and role_name(node) in (Atspi.Role.FRAME, Atspi.Role.WINDOW, Atspi.Role.APPLICATION):
            break
    return {"done": None, "node": snapshot(el)}


def focused_of(pid):
    target = FOCUS_TARGET.get(pid)
    if target and target[1] > time.time():
        try:
            target[0].get_role()
            return target[0]
        except Exception:
            pass
    app = app_of_pid(pid)
    if app is None:
        return None
    started = time.time()
    # Search the windows (active first) for the FOCUSED element, with a small budget.
    wins = []
    for i in range(app.get_child_count()):
        try:
            w = app.get_child_at_index(i)
        except Exception:
            continue
        if w is not None:
            wins.append(w)
    wins.sort(key=lambda w: 0 if Atspi.StateType.ACTIVE in states_of(w) else 1)
    for win in wins:
        queue = [win]
        seen = 0
        while queue and seen < 3000 and time.time() - started < 2.0:
            acc = queue.pop(0)
            seen += 1
            st = states_of(acc)
            if Atspi.StateType.FOCUSED in st and role_name(acc) not in (Atspi.Role.FRAME, Atspi.Role.WINDOW):
                return acc
            if seen > 1 and Atspi.StateType.SHOWING not in st:
                continue
            try:
                for i in range(min(acc.get_child_count(), 200)):
                    c = acc.get_child_at_index(i)
                    if c is not None:
                        queue.append(c)
            except Exception:
                pass
    return None


def op_focused(a):
    atspi_init()
    f = focused_of(num(a, "pid"))
    if f is None:
        return {"done": None}
    return {"done": "focused", "node": snapshot(f)}


def op_selection(a):
    atspi_init()
    f = focused_of(num(a, "pid"))
    if f is None:
        return {"selection": None}
    return {"selection": selection_of(f)}


def op_read_selection(a):
    atspi_init()
    f = focused_of(num(a, "pid"))
    if f is None or ax_role(f) == "AXSecureTextField":
        return {"selection": None}
    try:
        ti = f.get_text_iface()
        if ti is None or ti.get_n_selections() == 0:
            return {"selection": None}
        sel = ti.get_selection(0)
        start, end = sorted((sel.start_offset, sel.end_offset))
        text = ti.get_text(start, end)
    except Exception:
        return {"selection": None}
    if not text or not text.strip():
        return {"selection": None}
    text = text[:20000]
    return {"selection": {"location": start, "length": len(text), "text": text}}


def op_scroll_ax(a):
    atspi_init()
    pid = num(a, "pid")
    app = app_of_pid(pid)
    if app is None:
        return {"done": None}
    el = deepest_at(app, num(a, "x"), num(a, "y"))
    dx, dy = num(a, "dx"), num(a, "dy")
    node = el
    for _ in range(25):
        if node is None:
            break
        if role_name(node) == Atspi.Role.SCROLL_PANE:
            for want_vertical, delta in ((True, dy), (False, dx)):
                if delta == 0:
                    continue
                for i in range(node.get_child_count()):
                    try:
                        bar = node.get_child_at_index(i)
                    except Exception:
                        continue
                    if bar is None or role_name(bar) != Atspi.Role.SCROLL_BAR:
                        continue
                    st = states_of(bar)
                    vertical = Atspi.StateType.VERTICAL in st or (Atspi.StateType.HORIZONTAL not in st)
                    if vertical != want_vertical:
                        continue
                    vi = bar.get_value_iface()
                    if vi is None:
                        continue
                    cur, lo, hi = vi.get_current_value(), vi.get_minimum_value(), vi.get_maximum_value()
                    # Positive delta = content goes down = the bar goes toward its start.
                    target = max(lo, min(hi, cur - delta))
                    if target != cur:
                        vi.set_current_value(target)
                    return {"done": "scrollAx"}
        try:
            node = node.get_parent()
        except Exception:
            node = None
    return {"done": None}


# ------------------------------------------------------------------ global input (xdotool)

# Windows virtual-key codes (what keys.ts sends on this platform) -> X11 key names.
VK_NAMES = {
    0x0D: "Return", 0x09: "Tab", 0x20: "space", 0x08: "BackSpace", 0x2E: "Delete", 0x1B: "Escape",
    0x24: "Home", 0x23: "End", 0x21: "Prior", 0x22: "Next", 0x2D: "Insert",
    0x25: "Left", 0x26: "Up", 0x27: "Right", 0x28: "Down",
    0xBA: "semicolon", 0xBB: "equal", 0xBC: "comma", 0xBD: "minus", 0xBE: "period", 0xBF: "slash",
    0xC0: "grave", 0xDB: "bracketleft", 0xDC: "backslash", 0xDD: "bracketright", 0xDE: "apostrophe",
}


def key_name(code):
    if code in VK_NAMES:
        return VK_NAMES[code]
    if 0x70 <= code <= 0x7B:
        return "F%d" % (code - 0x70 + 1)
    if 0x30 <= code <= 0x39:
        return chr(code)
    if 0x41 <= code <= 0x5A:
        return chr(code).lower()
    raise HostError("badRequest", "Unsupported key code %d." % code)


def modifier_names(flags):
    out = []
    if flags & 1:
        out.append("shift")
    if flags & 2:
        out.append("ctrl")
    if flags & 4:
        out.append("alt")
    if flags & 8:
        out.append("super")
    return out


def require_global(a, what):
    if a.get("mode") != "global":
        raise HostError(
            "unavailable",
            "%s needs the global pointer on Linux (real X11 events: they move the real cursor and bring the app to the front). In directed mode only accessibility actions work: element indices, set_value, select_text, invoke, and type into a text field." % what,
        )
    require_x(what)


def window_for(a, pid):
    wid = num(a, "windowId")
    if wid:
        return wid
    for w in list_windows():
        if w.pid == pid:
            return w.id
    raise HostError("windowNotFound", "The app has no visible window - call cu_apps again.")


def focus_window(wid):
    sh(["xdotool", "windowactivate", "--sync", str(wid)], timeout=4)
    time.sleep(0.08)


def op_activate(a):
    require_x("Activating a window")
    pid = num(a, "pid")
    focus_window(window_for(a, pid))
    return {"done": "activate"}


def op_mouse(a):
    require_global(a, "Mouse input")
    pid = num(a, "pid")
    x, y = num(a, "x"), num(a, "y")
    focus_window(window_for(a, pid))
    sh(["xdotool", "mousemove", "--sync", str(x), str(y)])
    if a.get("kind") == "move":
        return {"done": "move"}
    button = {"left": "1", "middle": "2", "right": "3"}.get(a.get("button") or "left", "1")
    clicks = max(1, min(3, num(a, "clicks", 1)))
    sh(["xdotool", "click", "--repeat", str(clicks), "--delay", "60", button])
    return {"done": "click"}


def op_drag(a):
    require_global(a, "Dragging")
    pid = num(a, "pid")
    (x1, y1), (x2, y2) = a["from"], a["to"]
    steps = max(4, num(a, "steps", 12))
    focus_window(window_for(a, pid))
    cmd = ["xdotool", "mousemove", "--sync", str(int(x1)), str(int(y1)), "mousedown", "1"]
    for i in range(1, steps + 1):
        cmd += ["mousemove", str(int(x1 + (x2 - x1) * i / steps)), str(int(y1 + (y2 - y1) * i / steps)), "sleep", "0.01"]
    cmd += ["mouseup", "1"]
    sh(cmd, timeout=10)
    return {"done": "drag"}


def op_scroll(a):
    require_global(a, "Wheel scrolling")
    pid = num(a, "pid")
    x, y = num(a, "x"), num(a, "y")
    dx, dy = float(a.get("dx") or 0), float(a.get("dy") or 0)
    focus_window(window_for(a, pid))
    sh(["xdotool", "mousemove", "--sync", str(x), str(y)])
    # Positive delta = content goes down = wheel up (button 4); 60 px per tick (act.ts).
    for delta, plus, minus in ((dy, "4", "5"), (dx, "6", "7")):
        ticks = int(round(abs(delta) / 60.0))
        if ticks:
            sh(["xdotool", "click", "--repeat", str(ticks), "--delay", "20", plus if delta > 0 else minus])
    return {"done": "scroll"}


def type_into_focused(pid, text):
    """Background typing: insert at the caret of the app's focused editable text (AT-SPI)."""
    f = focused_of(pid)
    if f is None:
        return False
    if ax_role(f) == "AXSecureTextField":
        raise HostError("secureField", "The target is a secure (password) field.")
    try:
        et = f.get_editable_text_iface()
        ti = f.get_text_iface()
        if et is None or ti is None:
            return False
        if ti.get_n_selections() > 0:
            sel = ti.get_selection(0)
            start, end = sorted((sel.start_offset, sel.end_offset))
            et.delete_text(start, end)
            ti.set_caret_offset(start)
        pos = ti.get_caret_offset()
        if not et.insert_text(pos, text, len(text.encode("utf-8"))):
            return False
        try:
            ti.set_caret_offset(pos + len(text))
        except Exception:
            pass
        return True
    except Exception:
        return False


def op_keys(a):
    pid = num(a, "pid")
    text = a.get("text")
    if a.get("mode") != "global":
        if text:
            if type_into_focused(pid, text):
                return {"done": "type"}
            raise HostError("unavailable", "That element does not accept text in the background (no editable text). Use the global pointer to type for real.")
        raise HostError(
            "unavailable",
            "Keyboard shortcuts need the global pointer on Linux (real key presses that bring the app to the front). In directed mode use set_value, select_text, invoke or an element index instead.",
        )
    require_x("Keyboard input")
    focus_window(window_for(a, pid))
    if text:
        sh(["xdotool", "type", "--delay", "8", "--clearmodifiers", "--", text], timeout=max(10, len(text) // 20 + 5))
        return {"done": "type"}
    for combo in a.get("combos") or []:
        chord = "+".join(modifier_names(num(combo, "flags")) + [key_name(num(combo, "code"))])
        sh(["xdotool", "key", "--clearmodifiers", chord])
    return {"done": "keys"}


# ------------------------------------------------------------------ capture and open


def op_capture(a):
    require_x("The screenshot")
    wid = num(a, "windowId")
    out_file = a.get("file")
    gw = gdk_window(wid)
    if gw is None:
        raise HostError("screenDenied", "Could not reach the display for a screenshot (Gdk X11 bindings missing). %s" % INSTALL_HINT)
    try:
        w, h = gw.get_width(), gw.get_height()
        pixbuf = Gdk.pixbuf_get_from_window(gw, 0, 0, w, h)
    except Exception:
        pixbuf = None
    if pixbuf is None:
        raise HostError("windowNotFound", "Could not capture the window. It may have closed or been minimized — call cu_apps again.")
    pixbuf.savev(out_file, "png", [], [])
    return {"file": out_file, "width": pixbuf.get_width(), "height": pixbuf.get_height(), "method": "xwindow"}


def desktop_entry_for(query):
    """The .desktop id that matches the name the model gave (id, Name= or Exec= binary)."""
    q = query.strip().lower()
    dirs = [os.path.expanduser("~/.local/share/applications"), "/usr/local/share/applications", "/usr/share/applications", "/var/lib/flatpak/exports/share/applications", os.path.expanduser("~/.local/share/flatpak/exports/share/applications"), "/var/lib/snapd/desktop/applications"]
    best = None
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".desktop"):
                continue
            ident = fn[:-8].lower()
            try:
                with open(os.path.join(d, fn), "r", errors="ignore") as f:
                    body = f.read()
            except OSError:
                continue
            if re.search(r"^(NoDisplay|Hidden)=true", body, re.M):
                continue
            name = re.search(r"^Name=(.+)$", body, re.M)
            exec_line = re.search(r"^Exec=(\S+)", body, re.M)
            exec_bin = os.path.basename(exec_line.group(1)).lower() if exec_line else ""
            if q in (ident, (name.group(1).lower() if name else ""), exec_bin):
                return fn[:-8]
            if best is None and (q in ident or (name and q in name.group(1).lower())):
                best = fn[:-8]
    return best


def op_open_app(a):
    app = a.get("app") or ""
    if not app:
        raise HostError("badRequest", "openApp needs the app name.")
    # Already running: bring it to the front.
    q = app.lower()
    if HAS_X:
        for w in list_windows():
            exe = (exe_of(w.pid) or "").lower()
            if q in (exe, (w.wm_class or "").lower()) or (w.wm_class and q in w.wm_class.lower()):
                focus_window(w.id)
                return {"done": "activate"}
    entry = desktop_entry_for(app)
    if entry and have("gtk-launch"):
        p = subprocess.Popen(["gtk-launch", entry], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        time.sleep(0.4)
        if p.poll() not in (None, 0):
            raise HostError("appNotFound", 'Could not open "%s" — check the app name.' % app)
        return {"done": "open", "entry": entry}
    binary = shutil.which(app) or shutil.which(app.lower())
    if binary:
        subprocess.Popen([binary], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return {"done": "open"}
    raise HostError("appNotFound", 'Could not open "%s" — check the app name (a .desktop name or a command on PATH).' % app)


# ------------------------------------------------------------------ perms / dispatch


def op_perms(_a):
    # `notes` are for the model (English); `issues` are codes the UI translates.
    notes = []
    issues = []

    def issue(code, note):
        issues.append(code)
        notes.append(note)

    if IMPORT_ERROR or Atspi is None:
        issue("atspi", "AT-SPI is not available to Python (%s). %s" % (IMPORT_ERROR, INSTALL_HINT))
        return {"accessibility": False, "notes": notes, "issues": issues}
    ok = True
    try:
        atspi_init()
        Atspi.get_desktop(0).get_child_count()
    except Exception as exc:
        ok = False
        issue("bus", "The accessibility bus is not reachable (%s). Is at-spi2-core running in this session?" % exc)
    if IS_WAYLAND:
        issue("wayland", "This is a Wayland session: window lists, screenshots and the global pointer/keyboard only reach X11 (XWayland) apps. Log in with the \"on Xorg\" session for full control.")
    elif not HAS_X:
        issue("display", "DISPLAY is not set: no X11 display to capture or send input to.")
    else:
        for tool in ("xdotool", "xprop"):
            if not have(tool):
                issue(tool, "%s is not installed (Debian/Ubuntu: sudo apt install %s) — %s." % (tool, tool, "needed for the global pointer and keyboard" if tool == "xdotool" else "needed to list windows"))
        if Gdk is None:
            issue("gdk", "Gdk bindings are missing, so screenshots are unavailable. %s" % INSTALL_HINT)
    return {"accessibility": ok, "notes": notes or None, "issues": issues or None}


def op_restore(_a):
    a11y_restore()
    return {"done": "restore"}


OPS = {
    "perms": op_perms,
    "requestScreen": lambda a: {"before": True, "granted": True},
    "apps": op_apps,
    "tree": op_tree,
    "capture": op_capture,
    "restore": op_restore,
    "element": op_element,
    "hit": op_hit,
    "focused": op_focused,
    "selection": op_selection,
    "readSelection": op_read_selection,
    "scrollAx": op_scroll_ax,
    "keys": op_keys,
    "mouse": op_mouse,
    "drag": op_drag,
    "scroll": op_scroll,
    "activate": op_activate,
    "openApp": op_open_app,
}

# Operations that need AT-SPI: without it every one answers with the install hint.
NEEDS_ATSPI = {"tree", "element", "hit", "focused", "selection", "readSelection", "scrollAx"}


def handle(op, args):
    fn = OPS.get(op)
    if fn is None:
        raise HostError("badRequest", "Unknown op: %s" % op)
    if op in NEEDS_ATSPI:
        need_atspi()
    # Anything that may open, close or move a window drops the ~1 s window cache.
    if op not in ("apps", "tree", "capture", "perms", "focused", "selection", "readSelection"):
        invalidate_windows()
    try:
        return fn(args or {})
    finally:
        if op not in ("apps", "tree", "capture", "perms", "focused", "selection", "readSelection"):
            invalidate_windows()


def reply(obj):
    _proto.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _proto.flush()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            result = handle(req.get("op"), req.get("args"))
            reply({"id": rid, "ok": True, "result": result})
        except HostError as e:
            reply({"id": rid, "ok": False, "error": {"code": e.code, "message": e.message}})
        except Exception as e:  # never let the loop die
            reply({"id": rid, "ok": False, "error": {"code": "bridgeError", "message": "%s: %s" % (type(e).__name__, e)}})


if __name__ == "__main__":
    main()
