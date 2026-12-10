(() => {
  const $ = (id) => document.getElementById(id);
  const ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

  const peers = new Map();
  const remoteAudio = new Map();
  let socket;
  let rawStream;
  let localStream;
  let audioCtx;
  let pttMode = true;
  let micLive = false;
  let speakerOn = true;
  let filterOn = false;
  let selfId = "";
  let room = "event";
  let displayName = "";
  let joined = false;
  let wakeLock = null;
  let soundBlocked = false;

  const saved = JSON.parse(localStorage.getItem("church-comms") || "{}");
  if (saved.name) $("name").value = saved.name;
  if (saved.room) $("room").value = saved.room;
  if (saved.filter === false) $("filter").checked = false;

  fetch("/api/info")
    .then((r) => r.json())
    .then((info) => {
      if (info.qr) {
        $("qr").src = info.qr;
        $("qr").hidden = false;
      }
    })
    .catch(() => {});

  $("join").addEventListener("click", join);
  $("leave").addEventListener("click", leave);
  $("mute").addEventListener("click", toggleMute);
  $("spk").addEventListener("click", toggleSpeaker);

  const ptt = $("ptt");
  const hold = (on) => {
    if (!pttMode || !localStream) return;
    micLive = on;
    setMic(on);
    ptt.classList.toggle("hot", on);
    ptt.textContent = on ? "Talking…" : "Hold to talk";
    socket?.emit("state", { muted: !on, ptt: true, speaking: on });
  };
  for (const ev of ["pointerdown", "touchstart"]) {
    ptt.addEventListener(ev, (e) => {
      e.preventDefault();
      ptt.setPointerCapture?.(e.pointerId);
      hold(true);
    });
  }
  for (const ev of ["pointerup", "pointercancel", "touchend", "touchcancel"]) {
    ptt.addEventListener(ev, (e) => {
      e.preventDefault();
      hold(false);
    });
  }
  ptt.addEventListener("contextmenu", (e) => e.preventDefault());

  async function join() {
    $("lobby-err").hidden = true;
    displayName = ($("name").value || "").trim() || "Phone";
    room = ($("room").value || "event").trim().toLowerCase() || "event";
    pttMode = document.querySelector('input[name="mode"]:checked')?.value !== "open";
    const wantFilter = $("filter").checked;
    localStorage.setItem(
      "church-comms",
      JSON.stringify({ name: displayName, room, filter: wantFilter })
    );

    try {
      localStream = await openMic(wantFilter);
    } catch (err) {
      showErr("Mic permission failed. Use https:// and allow the microphone.");
      return;
    }

    setMic(!pttMode);
    micLive = !pttMode;
    joined = false;

    socket?.close();
    socket = io({ transports: ["websocket"] });
    socket.on("connect", sendJoin);
    socket.on("connect_error", () => {
      if (joined) setStatus("Reconnecting…", true);
      else showErr("Could not reach the comms server. Still trying…");
    });
    socket.on("disconnect", (reason) => {
      // The server already dropped us from the channel. Clear the dead calls;
      // socket.io reconnects by itself and "connect" rejoins.
      for (const id of [...peers.keys()]) removePeer(id);
      if (reason === "io server disconnect" || reason === "io client disconnect") return;
      setStatus("Reconnecting…", true);
    });
    socket.on("kicked", () => {
      leave();
      showErr("Removed from the channel by the desk.");
    });
    socket.on("signal", onSignal);
    // Only the phone that joins sends offers. Existing phones wait for them,
    // so both sides never offer at once.
    socket.on("peer-joined", (p) => addPeer(p.id, p.name, false));
    socket.on("peer-left", (p) => removePeer(p.id));
    socket.on("peer-state", onPeerState);
  }

  function sendJoin() {
    const s = socket;
    s.emit("join", { room, name: displayName }, (res) => {
      if (s !== socket) return;
      if (!res?.ok) {
        const msg = res?.error || "Join failed";
        leave();
        showErr(msg);
        return;
      }
      const first = !joined;
      joined = true;
      selfId = res.id;
      $("lobby-err").hidden = true;
      if (first) {
        $("lobby").hidden = true;
        $("talk").hidden = false;
        $("who").textContent = displayName;
        $("chan").textContent = room;
        $("ptt").hidden = !pttMode;
        $("open-note").hidden = pttMode;
      }
      setStatus(filterOn ? "Connected · noise filter on" : "Connected · noise filter off");
      renderPeers();
      const talking = pttMode ? false : micLive;
      socket.emit("state", { muted: !talking, ptt: pttMode, speaking: talking });
      for (const p of res.peers || []) addPeer(p.id, p.name, true);
      keepAwake();
    });
  }

  function setStatus(text, warn = false) {
    $("status").textContent = text;
    $("status").classList.toggle("warn", warn);
  }

  // Stop the screen locking while connected. A locked phone drops off the channel.
  async function keepAwake() {
    if (!joined || document.visibilityState !== "visible" || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock?.request("screen");
      wakeLock?.addEventListener("release", () => {
        wakeLock = null;
      });
    } catch {
      /* not supported or refused; nothing else to do */
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") keepAwake();
  });

  async function openMic(wantFilter) {
    rawStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: !wantFilter },
        autoGainControl: { ideal: true },
        channelCount: 1,
        voiceIsolation: { ideal: wantFilter },
      },
      video: false,
    });
    if (!wantFilter) {
      filterOn = false;
      return rawStream;
    }
    try {
      return await enhance(rawStream);
    } catch (err) {
      console.warn("noise filter failed, using browser suppression", err);
      filterOn = false;
      try {
        await rawStream.getAudioTracks()[0]?.applyConstraints({
          noiseSuppression: true,
          echoCancellation: true,
        });
      } catch {
        /* ignore */
      }
      return rawStream;
    }
  }

  async function enhance(raw) {
    audioCtx = new AudioContext({ sampleRate: 48000 });
    if (audioCtx.state === "suspended") await audioCtx.resume();

    const src = audioCtx.createMediaStreamSource(raw);
    const hp = audioCtx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 100;
    hp.Q.value = 0.7;
    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 7800;
    lp.Q.value = 0.7;
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -26;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.12;
    const dest = audioCtx.createMediaStreamDestination();

    let node = src;
    node.connect(hp);
    node = hp;
    node.connect(lp);
    node = lp;

    if (audioCtx.sampleRate === 48000) {
      await audioCtx.audioWorklet.addModule("/rnnoise-worklet.js");
      const nn = new AudioWorkletNode(audioCtx, "rnnoise", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
      });
      node.connect(nn);
      node = nn;
      filterOn = true;
    } else {
      filterOn = true;
    }

    node.connect(comp);
    comp.connect(dest);
    return dest.stream;
  }

  function showErr(msg) {
    $("lobby-err").hidden = false;
    $("lobby-err").textContent = msg;
  }

  function setMic(on) {
    localStream?.getAudioTracks().forEach((t) => {
      t.enabled = on;
    });
    $("mute").textContent = on ? "Mute" : "Unmute";
  }

  function toggleMute() {
    if (pttMode) return;
    micLive = !micLive;
    setMic(micLive);
    socket?.emit("state", { muted: !micLive, ptt: false, speaking: micLive });
  }

  function toggleSpeaker() {
    speakerOn = !speakerOn;
    $("spk").textContent = speakerOn ? "Speaker on" : "Speaker off";
    for (const el of remoteAudio.values()) el.muted = !speakerOn;
  }

  function addPeer(id, name, offer) {
    if (id === selfId || peers.has(id)) return;
    const pc = new RTCPeerConnection(ICE);
    const meta = { pc, name: name || "Phone", muted: true, speaking: false };
    peers.set(id, meta);
    localStream?.getTracks().forEach((t) => pc.addTrack(t, localStream));
    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit("signal", { to: id, data: { candidate: e.candidate } });
    };
    pc.ontrack = (e) => attachRemote(id, e.streams[0] || new MediaStream([e.track]));
    meta.offerer = offer;
    pc.onconnectionstatechange = () => {
      clearTimeout(meta.repairTimer);
      if (pc.connectionState === "failed") repair(id);
      // "disconnected" often recovers by itself; repair only if it sticks.
      if (pc.connectionState === "disconnected") meta.repairTimer = setTimeout(() => repair(id), 5000);
      renderPeers();
    };
    renderPeers();
    if (offer) negotiate(id);
  }

  // Restart the call link. Only the side that made the original offer does it,
  // so the two phones don't both restart at once.
  function repair(id) {
    const meta = peers.get(id);
    if (!meta || !meta.offerer || !socket?.connected) return;
    if (!["failed", "disconnected"].includes(meta.pc.connectionState)) return;
    negotiate(id, true).catch((err) => console.warn("repair", err));
  }

  async function negotiate(id, iceRestart = false) {
    const meta = peers.get(id);
    if (!meta) return;
    const offer = await meta.pc.createOffer({ iceRestart });
    await meta.pc.setLocalDescription(offer);
    socket.emit("signal", { to: id, data: { sdp: meta.pc.localDescription } });
  }

  async function onSignal({ from, data }) {
    if (!peers.has(from)) addPeer(from, "Phone", false);
    const pc = peers.get(from).pc;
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
      console.warn("signal", err);
    }
  }

  function onPeerState({ id, muted, speaking, name }) {
    const meta = peers.get(id);
    if (!meta) return;
    if (typeof muted === "boolean") meta.muted = muted;
    if (typeof speaking === "boolean") meta.speaking = speaking;
    if (name) meta.name = name;
    renderPeers();
  }

  function attachRemote(id, stream) {
    let el = remoteAudio.get(id);
    if (!el) {
      el = document.createElement("audio");
      el.autoplay = true;
      el.playsInline = true;
      el.setAttribute("playsinline", "");
      document.body.appendChild(el);
      remoteAudio.set(id, el);
    }
    el.srcObject = stream;
    el.muted = !speakerOn;
    el.play().catch(() => {
      // iPhones block sound that starts without a tap. Ask for one.
      soundBlocked = true;
      setStatus("Tap anywhere to turn on sound", true);
    });
  }

  document.addEventListener("pointerdown", () => {
    if (!soundBlocked) return;
    soundBlocked = false;
    for (const el of remoteAudio.values()) el.play().catch(() => {});
    if (socket?.connected) setStatus(filterOn ? "Connected · noise filter on" : "Connected · noise filter off");
  });

  function removePeer(id) {
    const meta = peers.get(id);
    clearTimeout(meta?.repairTimer);
    meta?.pc.close();
    peers.delete(id);
    const el = remoteAudio.get(id);
    if (el) {
      el.srcObject = null;
      el.remove();
      remoteAudio.delete(id);
    }
    renderPeers();
  }

  function renderPeers() {
    const ul = $("peers");
    ul.innerHTML = "";
    if (!peers.size) {
      const li = document.createElement("li");
      li.textContent = "Waiting for others on this channel…";
      ul.appendChild(li);
      return;
    }
    for (const [id, meta] of peers) {
      const li = document.createElement("li");
      if (meta.speaking) li.classList.add("speaking");
      li.innerHTML = `<span>${escapeHtml(meta.name)}</span><span>${
        meta.speaking ? "talking" : meta.muted ? "listen" : "live"
      }</span>`;
      li.dataset.id = id;
      ul.appendChild(li);
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function stopLocal() {
    localStream?.getTracks().forEach((t) => t.stop());
    rawStream?.getTracks().forEach((t) => t.stop());
    localStream = null;
    rawStream = null;
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    filterOn = false;
  }

  function leave() {
    joined = false;
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    socket?.emit("leave");
    socket?.close();
    socket = null;
    for (const id of [...peers.keys()]) removePeer(id);
    stopLocal();
    $("talk").hidden = true;
    $("lobby").hidden = false;
    $("ptt").classList.remove("hot");
  }

  window.addEventListener("pagehide", leave);
})();
