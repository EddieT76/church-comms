#!/usr/bin/env python3
"""Desk monitor for Church Comms — GTK3, no extra packages."""
import base64
import json
import ssl
import urllib.request

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import GLib, Gtk, GdkPixbuf  # noqa: E402

URL = "https://127.0.0.1:8443"
CTX = ssl._create_unverified_context()


def get(path):
    req = urllib.request.Request(URL + path, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, context=CTX, timeout=4) as r:
        return json.loads(r.read().decode())


def post(path, payload):
    data = json.dumps(payload).encode()
    req = urllib.request.Request(
        URL + path,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, context=CTX, timeout=4) as r:
        return json.loads(r.read().decode())


class Desk(Gtk.Window):
    def __init__(self):
        super().__init__(title="Church Comms — Desk")
        self.set_default_size(1100, 700)
        self.connect("destroy", Gtk.main_quit)
        self.qr = Gtk.Image()
        self.url = Gtk.Label(label="Connecting…")
        self.url.set_selectable(True)
        self.now = Gtk.Label(label="Nobody talking")
        self.now.set_xalign(0)
        self.now.get_style_context().add_class("now")
        self.list = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)

        css = Gtk.CssProvider()
        css.load_from_data(
            b"""
            window { background: #10140e; }
            label { color: #f4f1ea; font-size: 16px; }
            .now { font-size: 36px; font-weight: 700; }
            .talk { color: #ff6b2c; }
            .muted { color: #b7b3a8; }
            button { padding: 6px 10px; }
            """
        )
        Gtk.StyleContext.add_provider_for_screen(
            self.get_screen(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
        )

        header = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        title = Gtk.Label(label="Church Comms")
        title.set_xalign(0)
        header.pack_start(title, False, False, 0)
        header.pack_start(self.url, False, False, 0)
        header.pack_start(self.now, False, False, 12)

        top = Gtk.Box(spacing=24)
        top.set_margin_top(16)
        top.set_margin_start(16)
        top.set_margin_end(16)
        top.pack_start(header, True, True, 0)
        top.pack_end(self.qr, False, False, 0)

        scroll = Gtk.ScrolledWindow()
        scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        inner = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        inner.set_margin_start(16)
        inner.set_margin_end(16)
        inner.set_margin_bottom(16)
        inner.pack_start(self.list, False, False, 0)
        scroll.add(inner)

        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        root.pack_start(top, False, False, 0)
        root.pack_start(scroll, True, True, 0)
        self.add(root)
        self.refresh_info()
        GLib.timeout_add(800, self.tick)

    def refresh_info(self):
        try:
            info = get("/api/info")
            urls = info.get("urls") or []
            self.url.set_text(urls[0] if urls else URL)
            qr = info.get("qr") or ""
            if qr.startswith("data:image"):
                b64 = qr.split(",", 1)[1]
                raw = base64.b64decode(b64)
                loader = GdkPixbuf.PixbufLoader.new_with_type("png")
                loader.write(raw)
                loader.close()
                pix = loader.get_pixbuf()
                if pix:
                    pix = pix.scale_simple(180, 180, GdkPixbuf.InterpType.BILINEAR)
                    self.qr.set_from_pixbuf(pix)
        except Exception as err:
            self.url.set_text(f"Waiting for server… {err}")

    def tick(self):
        try:
            board = get("/api/board")
            self.draw(board)
        except Exception as err:
            self.now.set_text(f"Server offline ({err})")
        return True

    def draw(self, board):
        for child in list(self.list.get_children()):
            self.list.remove(child)
        talking = []
        rooms = board.get("rooms") or []
        if not rooms:
            lab = Gtk.Label(label="No phones connected yet.")
            lab.get_style_context().add_class("muted")
            lab.set_xalign(0)
            self.list.pack_start(lab, False, False, 0)
        for room in rooms:
            name = room.get("name") or "?"
            members = [m for m in room.get("members") or [] if m.get("role") != "mod"]
            head = Gtk.Label(label=f"#{name}  ·  {len(members)}")
            head.set_xalign(0)
            self.list.pack_start(head, False, False, 0)
            if not members:
                empty = Gtk.Label(label="  Empty")
                empty.get_style_context().add_class("muted")
                empty.set_xalign(0)
                self.list.pack_start(empty, False, False, 0)
            for m in members:
                row = Gtk.Box(spacing=8)
                label = Gtk.Label(label=m.get("name") or "Phone")
                label.set_xalign(0)
                if m.get("speaking"):
                    label.get_style_context().add_class("talk")
                    talking.append(f"{m.get('name')} · {name}")
                state = Gtk.Label(label="TALK" if m.get("speaking") else "")
                kick = Gtk.Button(label="Kick")
                mid = m.get("id")
                kick.connect("clicked", self.on_kick, mid)
                row.pack_start(label, True, True, 0)
                row.pack_start(state, False, False, 0)
                row.pack_end(kick, False, False, 0)
                self.list.pack_start(row, False, False, 0)
        if talking:
            self.now.set_text("  ·  ".join(talking))
            self.now.get_style_context().add_class("talk")
        else:
            self.now.set_text("Nobody talking")
            self.now.get_style_context().remove_class("talk")
        self.list.show_all()

    def on_kick(self, _btn, mid):
        try:
            post("/api/kick", {"id": mid})
        except Exception:
            pass


if __name__ == "__main__":
    win = Desk()
    win.show_all()
    Gtk.main()
