#!/usr/bin/env python3
"""
AnyPC Enterprise Native Wayland Agent
Uses xdg-desktop-portal (RemoteDesktop + ScreenCast) + PipeWire/GStreamer
for silent 25+ FPS streaming and full remote mouse/keyboard control on Linux Wayland.
"""

import base64
import os
import signal
import struct
import subprocess
import sys
import threading
import time

PORTAL_BUS = "org.freedesktop.portal.Desktop"
PORTAL_PATH = "/org/freedesktop/portal/desktop"
IFACE_REQUEST = "org.freedesktop.portal.Request"
IFACE_SESSION = "org.freedesktop.portal.Session"
IFACE_REMOTE = "org.freedesktop.portal.RemoteDesktop"
IFACE_SCREENCAST = "org.freedesktop.portal.ScreenCast"

TOKEN_PATH = os.path.expanduser("~/.config/anypc/wayland-portal-token")


def err_exit(msg, code=1):
    sys.stderr.write(f"ANYPC_WAYLAND_ERROR:{msg}\n")
    sys.stderr.flush()
    sys.exit(code)


try:
    import gi
    gi.require_version("GLib", "2.0")
    gi.require_version("Gio", "2.0")
    gi.require_version("Gst", "1.0")
    from gi.repository import Gio, GLib, Gst
except Exception as e:
    err_exit(
        f"Faltan dependencias Wayland (python3-gi / gstreamer1.0-pipewire): {e}. "
        "Ejecuta install-linux.sh para instalarlas.",
        2,
    )

Gst.init(None)

if not Gst.ElementFactory.find("pipewiresrc") or not Gst.ElementFactory.find("jpegenc"):
    err_exit(
        "Faltan plugins GStreamer (gstreamer1.0-pipewire / gstreamer1.0-plugins-good) en esta PC Linux. "
        "Ejecuta: sudo apt install -y python3-gi gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-good",
        2,
    )


def load_restore_token():
    try:
        if os.path.exists(TOKEN_PATH):
            with open(TOKEN_PATH, "r", encoding="utf-8") as f:
                tok = f.read().strip()
                if tok:
                    return tok
    except Exception:
        pass
    return ""


def save_restore_token(token):
    if not token:
        return
    try:
        os.makedirs(os.path.dirname(TOKEN_PATH), exist_ok=True)
        with open(TOKEN_PATH, "w", encoding="utf-8") as f:
            f.write(token.strip())
        os.chmod(TOKEN_PATH, 0o600)
    except Exception:
        pass


class PortalWaylandAgent:
    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.sender_clean = self.bus.get_unique_name()[1:].replace(".", "_")
        self.token_seq = 0
        self.session_handle = None
        self.node_id = None
        self.pw_fd = None
        self._pw_fd_list = None
        self.last_frame_mono = 0.0
        self.width = 1366
        self.height = 768
        self.pipeline = None
        self.jpeg_enc = None
        self.stdout_lock = threading.Lock()
        self.stopping = False
        self.loop = GLib.MainLoop()

    def next_token(self, prefix):
        self.token_seq += 1
        return f"anypc_{prefix}_{os.getpid()}_{self.token_seq}"

    def call_portal_request(self, iface, method, args_variant, timeout_sec=120):
        handle_token = self.next_token(method.lower())
        request_path = f"/org/freedesktop/portal/desktop/request/{self.sender_clean}/{handle_token}"
        result = {"done": False, "code": -1, "results": {}}
        ev = threading.Event()

        def on_response(_conn, _sender, _path, _iface, _signal, params, _user=None):
            code, res_dict = params.unpack()
            result["code"] = code
            result["results"] = res_dict or {}
            result["done"] = True
            ev.set()

        sub_id = self.bus.signal_subscribe(
            PORTAL_BUS,
            IFACE_REQUEST,
            "Response",
            request_path,
            None,
            Gio.DBusSignalFlags.NO_MATCH_RULE,
            on_response,
            None,
        )

        # Inject handle_token into the last a{sv} options dict by rebuilding variant tuple
        raw_items = list(args_variant.unpack())
        opts = dict(raw_items[-1]) if raw_items else {}
        opts["handle_token"] = handle_token

        try:
            if iface == IFACE_REMOTE and method == "CreateSession":
                v_opts = {k: self._to_variant(v) for k, v in opts.items()}
                call_args = GLib.Variant("(a{sv})", (v_opts,))
            elif iface == IFACE_REMOTE and method == "SelectDevices":
                v_opts = {k: self._to_variant(v) for k, v in opts.items()}
                call_args = GLib.Variant("(oa{sv})", (raw_items[0], v_opts))
            elif iface == IFACE_SCREENCAST and method == "SelectSources":
                v_opts = {k: self._to_variant(v) for k, v in opts.items()}
                call_args = GLib.Variant("(oa{sv})", (raw_items[0], v_opts))
            elif iface == IFACE_REMOTE and method == "Start":
                v_opts = {k: self._to_variant(v) for k, v in opts.items()}
                call_args = GLib.Variant("(osa{sv})", (raw_items[0], raw_items[1], v_opts))
            else:
                call_args = args_variant

            self.bus.call_sync(
                PORTAL_BUS,
                PORTAL_PATH,
                iface,
                method,
                call_args,
                None,
                Gio.DBusCallFlags.NONE,
                -1,
                None,
            )

            deadline = time.monotonic() + timeout_sec
            ctx = GLib.MainContext.default()
            while not ev.is_set() and time.monotonic() < deadline and not self.stopping:
                while ctx.pending():
                    ctx.iteration(False)
                ev.wait(0.05)

            if not result["done"]:
                raise TimeoutError(f"Portal {method} timed out")
            return result["code"], result["results"]
        finally:
            self.bus.signal_unsubscribe(sub_id)

    @staticmethod
    def _to_variant(val):
        if isinstance(val, GLib.Variant):
            return val
        if isinstance(val, bool):
            return GLib.Variant("b", val)
        if isinstance(val, int):
            return GLib.Variant("u", val)
        return GLib.Variant("s", str(val))

    def setup_portal_session(self):
        session_token = self.next_token("sess")
        code, res = self.call_portal_request(
            IFACE_REMOTE,
            "CreateSession",
            GLib.Variant("(a{sv})", ({"session_handle_token": GLib.Variant("s", session_token)},)),
        )
        if code != 0 or "session_handle" not in res:
            raise RuntimeError(f"CreateSession falló (código {code})")
        self.session_handle = res["session_handle"]

        saved_token = load_restore_token()
        dev_opts = {
            "types": GLib.Variant("u", 3),  # Keyboard (1) + Pointer (2)
            "persist_mode": GLib.Variant("u", 2),
        }
        if saved_token:
            dev_opts["restore_token"] = GLib.Variant("s", saved_token)

        code, _ = self.call_portal_request(
            IFACE_REMOTE,
            "SelectDevices",
            GLib.Variant("(oa{sv})", (self.session_handle, dev_opts)),
        )
        if code != 0:
            raise RuntimeError(f"SelectDevices falló (código {code})")

        src_opts = {
            "types": GLib.Variant("u", 1),  # Monitor
            "multiple": GLib.Variant("b", False),
            "cursor_mode": GLib.Variant("u", 2),  # Embedded cursor
        }
        code, _ = self.call_portal_request(
            IFACE_SCREENCAST,
            "SelectSources",
            GLib.Variant("(oa{sv})", (self.session_handle, src_opts)),
        )
        if code != 0:
            raise RuntimeError(f"SelectSources falló (código {code})")

        sys.stderr.write("ANYPC_PORTAL_WAITING\n")
        sys.stderr.flush()

        code, start_res = self.call_portal_request(
            IFACE_REMOTE,
            "Start",
            GLib.Variant("(osa{sv})", (self.session_handle, "", {})),
            timeout_sec=180,
        )
        if code != 0:
            raise PermissionError("El usuario canceló o rechazó el permiso de Compartir Pantalla y Control Remoto en Linux.")

        if "restore_token" in start_res and start_res["restore_token"]:
            save_restore_token(start_res["restore_token"])

        streams = start_res.get("streams") or []
        if not streams:
            raise RuntimeError("No se seleccionó ningún monitor en Wayland.")

        first_stream = streams[0]
        self.node_id = int(first_stream[0])
        stream_props = first_stream[1] if len(first_stream) > 1 and isinstance(first_stream[1], dict) else {}
        if "size" in stream_props and len(stream_props["size"]) == 2:
            self.width = int(stream_props["size"][0]) or self.width
            self.height = int(stream_props["size"][1]) or self.height

        res_var, out_fd_list = self.bus.call_with_unix_fd_list_sync(
            PORTAL_BUS,
            PORTAL_PATH,
            IFACE_SCREENCAST,
            "OpenPipeWireRemote",
            GLib.Variant("(oa{sv})", (self.session_handle, {})),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
            None,
        )
        fd_index = res_var.unpack()[0]
        if not out_fd_list or fd_index >= out_fd_list.get_length():
            raise RuntimeError("El portal no devolvió un descriptor PipeWire válido.")
        self._pw_fd_list = out_fd_list
        pw_fd = out_fd_list.get(fd_index)
        self.pw_fd = pw_fd
        return pw_fd

    def start_gstreamer(self, pw_fd):
        pipewire_desc = (
            f"pipewiresrc name=src fd={pw_fd} path={self.node_id} do-timestamp=true ! "
            "videoconvert ! jpegenc name=enc quality=55 ! "
            "appsink name=sink emit-signals=true max-buffers=1 drop=true sync=false"
        )
        self.pipeline = Gst.parse_launch(pipewire_desc)
        src = self.pipeline.get_by_name("src")
        if src and src.find_property("keepalive-time"):
            src.set_property("keepalive-time", 1000)
        self.jpeg_enc = self.pipeline.get_by_name("enc")
        appsink = self.pipeline.get_by_name("sink")
        appsink.connect("new-sample", self.on_new_sample)

        ret = self.pipeline.set_state(Gst.State.PLAYING)
        if ret == Gst.StateChangeReturn.FAILURE:
            raise RuntimeError("No se pudo iniciar GStreamer pipewiresrc.")

        sys.stderr.write(f"ANYPC_READY:{self.width}x{self.height}\n")
        sys.stderr.flush()

    def on_new_sample(self, sink):
        if self.stopping:
            return Gst.FlowReturn.EOS
        sample = sink.emit("pull-sample")
        if not sample:
            return Gst.FlowReturn.OK
        now = time.monotonic()
        if now - self.last_frame_mono < 0.032:
            return Gst.FlowReturn.OK
        self.last_frame_mono = now

        caps = sample.get_caps()
        if caps and caps.get_size() > 0:
            s = caps.get_structure(0)
            ok_w, w = s.get_int("width")
            ok_h, h = s.get_int("height")
            if ok_w and ok_h and w > 0 and h > 0 and (w != self.width or h != self.height):
                self.width, self.height = w, h
                sys.stderr.write(f"SIZE:{w}x{h}\n")
                sys.stderr.flush()

        buf = sample.get_buffer()
        if not buf:
            return Gst.FlowReturn.OK
        ok, mapinfo = buf.map(Gst.MapFlags.READ)
        if not ok:
            return Gst.FlowReturn.OK
        try:
            jpg = bytes(mapinfo.data)
            if len(jpg) > 64:
                ts_ms = int(time.time() * 1000)
                header = b"NOVA" + struct.pack("<Iq", len(jpg), ts_ms)
                with self.stdout_lock:
                    sys.stdout.buffer.write(header)
                    sys.stdout.buffer.write(jpg)
                    sys.stdout.buffer.flush()
        finally:
            buf.unmap(mapinfo)

        return Gst.FlowReturn.OK

    def send_pointer_motion(self, x, y):
        if not self.session_handle or self.node_id is None:
            return
        self.bus.call(
            PORTAL_BUS,
            PORTAL_PATH,
            IFACE_REMOTE,
            "NotifyPointerMotionAbsolute",
            GLib.Variant("(oa{sv}udd)", (self.session_handle, {}, self.node_id, float(x), float(y))),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
            None,
        )

    def send_pointer_button(self, btn, pressed):
        if not self.session_handle:
            return
        btn_map = {0: 272, 1: 274, 2: 273}  # BTN_LEFT, BTN_MIDDLE, BTN_RIGHT
        code = btn_map.get(int(btn), 272)
        self.bus.call(
            PORTAL_BUS,
            PORTAL_PATH,
            IFACE_REMOTE,
            "NotifyPointerButton",
            GLib.Variant("(oa{sv}iu)", (self.session_handle, {}, code, 1 if pressed else 0)),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
            None,
        )

    def send_pointer_axis(self, delta):
        if not self.session_handle:
            return
        steps = -1 if float(delta) > 0 else 1
        self.bus.call(
            PORTAL_BUS,
            PORTAL_PATH,
            IFACE_REMOTE,
            "NotifyPointerAxisDiscrete",
            GLib.Variant("(oa{sv}ui)", (self.session_handle, {}, 0, steps)),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
            None,
        )

    def send_keysym(self, keysym, pressed):
        if not self.session_handle:
            return
        self.bus.call(
            PORTAL_BUS,
            PORTAL_PATH,
            IFACE_REMOTE,
            "NotifyKeyboardKeysym",
            GLib.Variant("(oa{sv}iu)", (self.session_handle, {}, int(keysym), 1 if pressed else 0)),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
            None,
        )

    def send_text(self, b64_str):
        try:
            text = base64.b64decode(b64_str).decode("utf-8", errors="ignore")
        except Exception:
            return
        for ch in text:
            if ch in ("\r", "\n"):
                ks = 0xFF0D
            elif ch == "\t":
                ks = 0xFF09
            else:
                oc = ord(ch)
                ks = oc if 0x20 <= oc <= 0x7E else (0x01000000 | oc)
            self.send_keysym(ks, True)
            self.send_keysym(ks, False)

    def stdin_loop(self):
        try:
            for raw in sys.stdin:
                if self.stopping:
                    break
                line = raw.strip()
                if not line:
                    continue
                parts = line.split(" ")
                op = parts[0]
                try:
                    if op == "QUALITY" and len(parts) >= 2 and self.jpeg_enc:
                        q = max(20, min(95, int(parts[1])))
                        self.jpeg_enc.set_property("quality", q)
                    elif op == "MOVE" and len(parts) >= 3:
                        self.send_pointer_motion(float(parts[1]), float(parts[2]))
                    elif op == "MDOWN" and len(parts) >= 2:
                        self.send_pointer_button(int(parts[1]), True)
                    elif op == "MUP" and len(parts) >= 2:
                        self.send_pointer_button(int(parts[1]), False)
                    elif op == "CLICK" and len(parts) >= 2:
                        btn = int(parts[1])
                        if len(parts) >= 4:
                            self.send_pointer_motion(float(parts[2]), float(parts[3]))
                        self.send_pointer_button(btn, True)
                        self.send_pointer_button(btn, False)
                    elif op == "DBLCLICK":
                        if len(parts) >= 3:
                            self.send_pointer_motion(float(parts[1]), float(parts[2]))
                        self.send_pointer_button(0, True)
                        self.send_pointer_button(0, False)
                        time.sleep(0.03)
                        self.send_pointer_button(0, True)
                        self.send_pointer_button(0, False)
                    elif op == "WHEEL" and len(parts) >= 2:
                        self.send_pointer_axis(float(parts[1]))
                    elif op == "KDOWN" and len(parts) >= 2:
                        self.send_keysym(int(parts[1]), True)
                    elif op == "KUP" and len(parts) >= 2:
                        self.send_keysym(int(parts[1]), False)
                    elif op == "TEXT" and len(parts) >= 2:
                        self.send_text(parts[1])
                    elif op == "SHORTCUT" and len(parts) >= 2:
                        sc = parts[1].upper()
                        if sc == "ESC":
                            self.send_keysym(0xFF1B, True)
                            self.send_keysym(0xFF1B, False)
                        elif sc == "ALTTAB":
                            self.send_keysym(0xFFE9, True)
                            self.send_keysym(0xFF09, True)
                            self.send_keysym(0xFF09, False)
                            self.send_keysym(0xFFE9, False)
                        elif sc == "DESKTOP":
                            self.send_keysym(0xFFEB, True)
                            self.send_keysym(0x0064, True)
                            self.send_keysym(0x0064, False)
                            self.send_keysym(0xFFEB, False)
                        elif sc == "TASKMGR":
                            self.send_keysym(0xFFE3, True)
                            self.send_keysym(0xFFE1, True)
                            self.send_keysym(0xFF1B, True)
                            self.send_keysym(0xFF1B, False)
                            self.send_keysym(0xFFE1, False)
                            self.send_keysym(0xFFE3, False)
                        elif sc == "LOCK":
                            subprocess.Popen(["loginctl", "lock-session"])
                except Exception:
                    pass
        finally:
            self.shutdown()

    def shutdown(self, *_args):
        if self.stopping:
            return
        self.stopping = True
        try:
            if self.pipeline:
                self.pipeline.set_state(Gst.State.NULL)
        except Exception:
            pass
        try:
            if self.pw_fd is not None:
                os.close(self.pw_fd)
                self.pw_fd = None
            self._pw_fd_list = None
        except Exception:
            pass
        try:
            if self.session_handle:
                self.bus.call_sync(
                    PORTAL_BUS,
                    self.session_handle,
                    IFACE_SESSION,
                    "Close",
                    None,
                    None,
                    Gio.DBusCallFlags.NONE,
                    -1,
                    None,
                    None,
                )
        except Exception:
            pass
        try:
            if self.loop.is_running():
                self.loop.quit()
        except Exception:
            pass

    def run(self):
        signal.signal(signal.SIGTERM, self.shutdown)
        signal.signal(signal.SIGINT, self.shutdown)
        try:
            pw_fd = self.setup_portal_session()
            self.start_gstreamer(pw_fd)
        except PermissionError as e:
            err_exit(str(e), 3)
        except Exception as e:
            err_exit(f"Error iniciando captura Wayland Portal: {e}", 4)

        t = threading.Thread(target=self.stdin_loop, daemon=True)
        t.start()
        self.loop.run()


if __name__ == "__main__":
    PortalWaylandAgent().run()
