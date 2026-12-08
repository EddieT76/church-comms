(() => {
  const ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
  const $ = (id) => document.getElementById(id);
  const socket = io({ transports: ["websocket"] });
  const peers = new Map();
  const remote = $("remote");
  let selfId = "";
  let listenRoom = "";
  let speakerOn = true;

  fetch("/api/info")
    .then((r) => r.json())
    .then((info) => {
      if (info.qr) $("qr").src = info.qr;
      if (info.urls?.[0]) $("url").textContent = info.urls[0];
    })
    .catch(() => {});

  socket.emit("mod-hello", (res) => {
    if (res?.rooms) render(res);
  });
  socket.on("board", render);
  socket.on("signal", onSignal);
  socket.on("peer-joined", (p) => {
    if (listenRoom) addPeer(p.id, false);
  });
  socket.on("peer-left", (p) => removePeer(p.id));

  $("stop-listen").addEventListener("click", stopListen);

  function render(board) {
    const rooms = board.rooms || [];
    const talking = [];
    const root = $("channels");
    root.innerHTML = "";
    if (!rooms.length) {
      root.innerHTML = '<p class="empty">No phones connected yet.</p>';
    }
    for (const room of rooms) {
      const card = document.createElement("article");
      card.className = "card";
      const phones = (room.members || []).filter((m) => m.role !== "mod");
      const mods = (room.members || []).filter((m) => m.role === "mod");
      const title = document.createElement("h2");
      title.innerHTML = `<span>#${esc(room.name)}</span><span>${phones.length}</span>`;
      card.appendChild(title);
      const ul = document.createElement("ul");
      if (!phones.length) {
        const li = document.createElement("li");
        li.className = "empty";
        li.textContent = "Empty";
        ul.appendChild(li);
      }
      for (const m of phones) {
        if (m.speaking) talking.push(`${m.name} · ${room.name}`);
        const li = document.createElement("li");
        if (m.speaking) li.className = "speaking";
        const left = document.createElement("span");
        left.textContent = m.name;
        const right = document.createElement("span");
        right.textContent = m.speaking ? "TALK" : m.muted ? "" : "live";
        const kick = document.createElement("button");
        kick.className = "danger";
        kick.textContent = "Kick";
        kick.addEventListener("click", () => socket.emit("kick", { id: m.id }));
        li.append(left, right, kick);
        ul.appendChild(li);
      }
      const actions = document.createElement("div");
      actions.style.marginTop = "0.7rem";
      const listen = document.createElement("button");
      listen.textContent = listenRoom === room.name ? "Listening" : "Listen";
      listen.className = listenRoom === room.name ? "" : "ghost";
      listen.addEventListener("click", () => startListen(room.name));
      actions.appendChild(listen);
      if (mods.length) {
        const n = document.createElement("span");
        n.className = "muted";
        n.style.marginLeft = "0.6rem";
        n.textContent = "desk in channel";
        actions.appendChild(n);
      }
      card.append(ul, actions);
      root.appendChild(card);
    }
    const now = $("now");
    if (talking.length) {
      now.textContent = talking.join("  ·  ");
      now.classList.add("hot");
    } else {
      now.textContent = "Nobody talking";
      now.classList.remove("hot");
    }
  }

  async function startListen(room) {
    if (listenRoom === room) return;
    stopListen();
    listenRoom = room;
    $("listen-state").textContent = `Listening · #${room}`;
    $("stop-listen").hidden = false;
    socket.emit("join", { room, name: "Desk", role: "mod" }, (res) => {
      if (!res?.ok) {
        $("listen-state").textContent = res?.error || "Listen failed";
        listenRoom = "";
        return;
      }
      selfId = res.id;
      for (const p of res.peers || []) addPeer(p.id, true);
    });
  }

  function stopListen() {
    if (!listenRoom) return;
    socket.emit("leave");
    for (const id of [...peers.keys()]) removePeer(id);
    listenRoom = "";
    selfId = "";
    remote.srcObject = null;
    $("listen-state").textContent = "Not listening";
    $("stop-listen").hidden = true;
  }

  function addPeer(id, offer) {
    if (!id || id === selfId || peers.has(id)) return;
    const pc = new RTCPeerConnection(ICE);
    peers.set(id, pc);
    pc.addTransceiver("audio", { direction: "recvonly" });
    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit("signal", { to: id, data: { candidate: e.candidate } });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      remote.srcObject = stream;
      remote.muted = !speakerOn;
      remote.play().catch(() => {});
    };
    if (offer) negotiate(id);
  }

  async function negotiate(id) {
    const pc = peers.get(id);
    if (!pc) return;
    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);
    socket.emit("signal", { to: id, data: { sdp: pc.localDescription } });
  }

  async function onSignal({ from, data }) {
    if (!listenRoom) return;
    if (!peers.has(from)) addPeer(from, false);
    const pc = peers.get(from);
    try {
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit("signal", { to: from, data: { sdp: pc.localDescription } });
        }
      } else if (data.candidate) {
        await pc.addIceCandidate(data.candidate);
      }
    } catch (err) {
      console.warn(err);
    }
  }

  function removePeer(id) {
    peers.get(id)?.close();
    peers.delete(id);
  }

  function esc(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }
})();
