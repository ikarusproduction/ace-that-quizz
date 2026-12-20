  // ------------------------------------------------------------------ AI off the main thread
  // The engine source is embedded by build.py; a blob Worker runs the AI so taps and animations never stall.
  let aiWorker = null, aiSeq = 0;
  const aiWaiting = {};
  function workerMain() {
    let E = null;
    const bots = {};
    self.onmessage = e => {
      const m = e.data;
      if (m.init) { E = new self.PTT.Engine(new self.PTT.Content(m.troops, m.terrains)); return; }
      const bot = bots[m.level] || (bots[m.level] = new self.PTT.Ai(E, m.level));
      let cmd = null;
      try { cmd = bot.choose(m.state, m.side); } catch (err) { cmd = null; }
      self.postMessage({ id: m.id, cmd });
    };
  }
  function aiChoose(bot, s, side) {
    if (aiWorker === null) {
      try {
        if (!window.PTT_ENGINE_SRC) throw new Error("no source");
        const src = window.PTT_ENGINE_SRC + "\n;(" + workerMain.toString() + ")();";
        aiWorker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
        aiWorker.onmessage = e => { const r = aiWaiting[e.data.id]; delete aiWaiting[e.data.id]; if (r) r(e.data.cmd); };
        aiWorker.onerror = () => { aiWorker = false; for (const k of Object.keys(aiWaiting)) { const r = aiWaiting[k]; delete aiWaiting[k]; r(null); } };
        aiWorker.postMessage({ init: true, troops: DATA.troops, terrains: DATA.terrains });
      } catch (e) { aiWorker = false; }
    }
    const sync = () => bot.choose(s, side);
    if (!aiWorker) return new Promise(res => setTimeout(() => res(sync()), 0));
    return new Promise(res => {
      const id = ++aiSeq;
      const timer = setTimeout(() => { if (aiWaiting[id]) { delete aiWaiting[id]; res(sync()); } }, 15000);
      aiWaiting[id] = cmd => { clearTimeout(timer); res(cmd || sync()); };
      aiWorker.postMessage({ id, level: bot.level, state: s, side });
    });
  }

  // ------------------------------------------------------------------ two-player sync (shared by every transport)
  // Only commands travel: both devices run the same deterministic engine, so a move is a few dozen bytes.
  // Full states are exchanged only to start, resume, or heal a gap.
  function gameId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function remoteMove(m) {
    if (!G || !G.link || m.gid !== G.gid) return;
    if (m.seq <= G.s.seq) return;                 // duplicate or already known
    if (m.seq !== G.s.seq + 1) { G.link.needState(); return; } // gap: ask for the full state
    const prevActive = G.s.active;
    const r = engine.apply(G.s, m.cmd);
    if (r.error !== "None") { G.link.needState(); return; }
    handleEvents(r.events.map(e => (e.type === "TilesDrawn" && e.p !== G.mySide ? Object.assign({}, e, { tiles: [] }) : e)), prevActive);
  }
  function remoteState(m) {
    if (!G || m.gid !== G.gid || !m.state || m.state.seq <= G.s.seq) return;
    const prevActive = G.s.active;
    G.s = m.state;
    render();
    handleEvents([], prevActive);
  }
  function linkStatus(up) {
    if (!G || !G.link) return;
    if (G.link.up === up) return;
    G.link.up = up;
    toast(up ? "Adversaire reconnecté" : "Connexion perdue : reconnexion en cours…");
    render();
  }

  // ------------------------------------------------------------------ online: Claude room (instant) + db (persistence)
  const ON = { db: null, room: null, uid: null, ready: false };
  const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  function lobbyStatus(html) { $("lobbyStatus").innerHTML = html; }
  async function onlineInit() {
    if (ON.ready) return true;
    if (!window.claude || !window.claude.use) { lobbyStatus("Ce mode fonctionne quand le jeu est ouvert dans Claude. Hors ligne, utilisez l'application Android."); return false; }
    const timer = ms => new Promise(r => setTimeout(() => r(null), ms));
    ON.db = await Promise.race([window.claude.use("db"), timer(10000)]);
    if (!ON.db) { lobbyStatus("Le partage de partie n'est pas disponible pour vous sur cette page : il faut être connecté à Claude, avec un accès Éditeur au jeu."); return false; }
    ON.room = await Promise.race([window.claude.use("room"), timer(5000)]);
    let uid = null;
    try { const user = await window.claude.use("user"); uid = user ? await user.id() : null; } catch (e) { uid = null; }
    if (!uid) { uid = store.get("ptt-uid", null) || "dev-" + Math.random().toString(36).slice(2, 10); store.set("ptt-uid", uid); }
    ON.uid = uid; ON.ready = true;
    return true;
  }
  async function openLobby() {
    show("lobby");
    $("waitBox").hidden = true;
    $("lobbyActions").hidden = true;
    lobbyStatus("Connexion au service de partage…");
    if (await onlineInit()) {
      lobbyStatus("Créez une partie et donnez le code à votre adversaire, ou entrez son code. Chacun ouvre ce même jeu dans Claude sur son téléphone.");
      $("lobbyActions").hidden = false;
    }
  }
  $("createOnline").addEventListener("click", () => { SFX.click(); setup.mode = "online"; openSetup(); });
  $("joinOnline").addEventListener("click", () => { SFX.click(); onlineJoin($("codeIn").value.trim().toUpperCase()); });

  function claudeLink(code, ref) {
    const L = { up: true, room: null, unsubs: [], writing: false, dirty: false };
    const persist = async () => {
      if (L.writing) { L.dirty = true; return; }
      L.writing = true;
      for (let attempt = 0; ; attempt++) {
        L.dirty = false;
        try { await ref.update({ seq: G.s.seq, state: JSON.stringify(G.s), gid: G.gid }); } catch (e) {
          if (attempt < 3) { await new Promise(r => setTimeout(r, 600 + Math.random() * 600)); L.dirty = true; }
        }
        if (!L.dirty || !G || !G.link) break;
      }
      L.writing = false;
    };
    L.sendMove = (seq, cmd) => {
      if (L.room) L.room.emit("move", { gid: G.gid, seq, cmd }).catch(() => { /* the db copy below still delivers it */ });
      persist();
    };
    L.needState = async () => {
      try { const snap = await ref.get(); if (snap.exists) { const d = snap.data(); remoteState({ gid: d.gid, state: JSON.parse(d.state) }); } } catch (e) { }
    };
    L.close = () => { L.unsubs.forEach(u => { try { u(); } catch (e) { } }); if (L.room) L.room.leave().catch(() => { }); };
    if (ON.room) {
      ON.room.join("ptt-" + code.toLowerCase()).then(r => {
        L.room = r;
        L.unsubs.push(r.on("move", msg => { if (!(msg.isMe && msg.sameTab) && msg.data) remoteMove(msg.data); }));
      }).catch(() => { L.room = null; });
    }
    return L;
  }

  async function onlineCreate() {
    if (!(await onlineInit())) { openLobby(); return; }
    let code = "";
    for (let i = 0; i < 5; i++) code += CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)];
    const s = engine.newGame(setup.terrain, randomSeed(), { special: setup.special });
    ON.ref = ON.db.doc("games/" + code);
    try {
      await ON.ref.set({ v: 2, code, gid: gameId(), seq: 0, state: JSON.stringify(s), blue: ON.uid, red: "", created: Date.now() });
    } catch (e) { toast("Impossible de créer la partie (" + (e && e.code || "erreur") + ")."); return; }
    show("lobby");
    $("lobbyActions").hidden = true;
    $("waitBox").hidden = false;
    $("codeOut").textContent = code;
    lobbyStatus("Partie créée sur « " + esc(content.terrains[setup.terrain].name) + " ». Vous jouez les Bleus.");
    subscribe(code, 0);
  }
  async function onlineJoin(code) {
    if (!/^[A-Z0-9]{5}$/.test(code)) { toast("Le code fait 5 caractères."); return; }
    if (!(await onlineInit())) return;
    ON.ref = ON.db.doc("games/" + code);
    let snap;
    try { snap = await ON.ref.get(); } catch (e) { toast("Service indisponible, réessayez."); return; }
    if (!snap.exists) { toast("Aucune partie avec ce code."); return; }
    const d = snap.data();
    let side;
    if (d.blue === ON.uid) side = 0;
    else if (d.red === ON.uid) side = 1;
    else if (!d.red) {
      try { await ON.ref.update({ red: ON.uid }); } catch (e) { toast("Impossible de rejoindre : il faut un accès Éditeur au jeu."); return; }
      side = 1;
    } else { toast("Cette partie a déjà deux joueurs."); return; }
    subscribe(code, side);
  }
  async function onlineRejoin(code) {
    show("lobby");
    if (await onlineInit()) onlineJoin(code);
  }
  function subscribe(code, side) {
    let started = false, unsub = null;
    unsub = ON.ref.onSnapshot(snap => {
      if (!snap.exists) return;
      const d = snap.data();
      if (!started) {
        if (!d.red) return; // waiting for the second player
        started = true;
        G = null;
        startOnlineWith(code, side, d, unsub);
        return;
      }
      // Fallback path when a room message was missed (or the room is unavailable).
      if (G && G.mode === "online" && G.code === code && d.seq > G.s.seq) remoteState({ gid: d.gid, state: JSON.parse(d.state) });
    }, err => { toast("Connexion à la partie perdue (" + (err && err.code) + "). Revenez au menu pour la reprendre."); });
  }
  function startOnlineWith(code, side, d, unsub) {
    G = { mode: "online", s: JSON.parse(d.state), mySide: side, code, level: null, gid: d.gid };
    initGame();
    G.link = claudeLink(code, ON.ref);
    G.link.unsubs.push(unsub);
    SFX.win();
    toast(side === 0 ? "Votre adversaire est là !" : "Vous jouez les Rouges.");
    afterTurnChange();
  }

  // ------------------------------------------------------------------ offline: Android app (Bluetooth / Wi-Fi / hotspot)
  const NATIVE = window.PTTNative || null;
  const P2P = { transport: "bt", role: null, peer: null, pendingState: null, retry: null, found: {} };
  function nativeInfo() { try { return JSON.parse(NATIVE.info()); } catch (e) { return {}; } }
  function p2pStatus(html) { $("p2pStatus").innerHTML = html; }
  function p2pSetTransport(t) {
    P2P.transport = t;
    $("p2pSeg").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === t)));
    $("p2pManual").hidden = t !== "wifi";
    p2pStatus(t === "bt"
      ? "<b>Bluetooth</b> : activez le Bluetooth sur les deux téléphones (le mode avion peut rester actif). Un joueur crée la partie, l'autre la rejoint."
      : "<b>Wi-Fi</b> : les deux téléphones sur le même Wi-Fi, ou l'un connecté au partage de connexion de l'autre. Internet n'est pas nécessaire.");
  }
  function openP2p() {
    if (!NATIVE) { toast("Le jeu hors ligne nécessite l'application Android."); return; }
    show("p2p");
    $("p2pWait").hidden = true;
    $("p2pList").innerHTML = "";
    p2pSetTransport(P2P.transport);
  }
  $("p2pSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { SFX.click(); p2pSetTransport(b.dataset.v); } });
  $("p2pCreate").addEventListener("click", () => { SFX.click(); setup.mode = "p2p"; openSetup(); });
  $("p2pJoin").addEventListener("click", () => {
    SFX.click();
    P2P.role = "client"; P2P.found = {};
    $("p2pList").innerHTML = `<div class="effectbox thinking">Recherche des parties à proximité</div>`;
    NATIVE.scan(P2P.transport);
  });
  $("p2pConnectIp").addEventListener("click", () => {
    const v = $("p2pIp").value.trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(v)) { toast("Entrez l'adresse affichée sur le téléphone hôte, par exemple 192.168.43.1"); return; }
    P2P.role = "client";
    p2pConnect("wifi", v.includes(":") ? v : v + ":47778");
  });
  function p2pConnect(transport, addr) {
    P2P.peer = { transport, addr };
    $("p2pList").innerHTML = `<div class="effectbox thinking">Connexion</div>`;
    NATIVE.connect(transport, addr);
  }
  function p2pHost() {
    const s = engine.newGame(setup.terrain, randomSeed(), { special: setup.special });
    P2P.role = "host";
    P2P.pendingState = { gid: gameId(), state: s };
    show("p2p");
    $("p2pWait").hidden = false;
    $("p2pWaitTxt").textContent = "Ouverture de la partie…";
    const info = nativeInfo();
    NATIVE.host(P2P.transport, info.deviceName || "Pocket Toy Tactics");
  }
  function p2pResume(sv) {
    if (!NATIVE || !sv.p2p) { toast("Cette partie hors ligne se reprend dans l'application Android."); return; }
    G = { mode: "p2p", s: sv.state, mySide: sv.mySide, gid: sv.p2p.gid, level: null, p2p: sv.p2p };
    initGame();
    G.link = nativeLink();
    G.link.up = false;
    P2P.transport = sv.p2p.transport; P2P.role = sv.p2p.role; P2P.peer = sv.p2p.peer;
    if (P2P.role === "host") NATIVE.host(P2P.transport, nativeInfo().deviceName || "Pocket Toy Tactics");
    else p2pRetryLoop();
    render();
  }
  function p2pRetryLoop() {
    clearTimeout(P2P.retry);
    if (!G || G.mode !== "p2p" || G.link.up || P2P.role !== "client" || !P2P.peer) return;
    NATIVE.connect(P2P.peer.transport, P2P.peer.addr);
    P2P.retry = setTimeout(p2pRetryLoop, 4000);
  }
  function nativeSend(obj) { try { return NATIVE.send(JSON.stringify(obj)); } catch (e) { return false; } }
  function nativeLink() {
    return {
      up: true,
      sendMove(seq, cmd) { nativeSend({ t: "move", gid: G.gid, seq, cmd }); },
      needState() { nativeSend({ t: "need", gid: G.gid }); },
      close() { try { NATIVE.close(); } catch (e) { } clearTimeout(P2P.retry); },
    };
  }
  function p2pStart(gid, state, mySide) {
    G = { mode: "p2p", s: state, mySide, gid, level: null, p2p: { gid, transport: P2P.transport, role: P2P.role, peer: P2P.peer } };
    initGame();
    G.link = nativeLink();
    SFX.win();
    toast(mySide === 0 ? "Votre adversaire est connecté !" : "Connecté ! Vous jouez les Rouges.");
    afterTurnChange();
  }
  // Events from the Android layer.
  window.PTTNet = {
    onNative(raw) {
      let ev;
      try { ev = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return; }
      switch (ev.e) {
        case "hosting":
          $("p2pWait").hidden = false;
          $("p2pWaitTxt").innerHTML = ev.transport === "bt"
            ? `Sur l'autre téléphone : <b>Hors ligne → Bluetooth → Rejoindre</b>, puis choisissez <b>${esc(ev.name || "ce téléphone")}</b>.`
            : `Sur l'autre téléphone : <b>Hors ligne → Wi-Fi → Rejoindre</b>. S'il ne trouve pas la partie, tapez l'adresse <b>${esc(ev.addr || "?")}</b>.`;
          break;
        case "found": {
          if (P2P.found[ev.id]) break;
          P2P.found[ev.id] = ev;
          const list = $("p2pList");
          if (list.querySelector(".thinking")) list.innerHTML = "";
          const b = document.createElement("button");
          b.className = "btn";
          b.innerHTML = `<span class="lbl">${esc(ev.name || ev.id)}<span class="sub">${ev.transport === "bt" ? "Bluetooth" : "Wi-Fi"} · ${esc(ev.id)}</span></span>`;
          b.addEventListener("click", () => { SFX.click(); p2pConnect(ev.transport, ev.id); });
          list.appendChild(b);
          break;
        }
        case "scanDone":
          if (!Object.keys(P2P.found).length) $("p2pList").innerHTML = `<div class="effectbox">Aucune partie trouvée. Vérifiez que l'autre joueur a bien créé la partie${P2P.transport === "wifi" ? ", ou tapez son adresse ci-dessous" : " et que le Bluetooth est activé"}.</div>`;
          break;
        case "connected":
          if (G && G.mode === "p2p" && G.link) {
            linkStatus(true);
            clearTimeout(P2P.retry);
            nativeSend({ t: "state", gid: G.gid, state: G.s, host: 0 });
          } else if (P2P.role === "host" && P2P.pendingState) {
            const ps = P2P.pendingState;
            P2P.pendingState = null;
            nativeSend({ t: "state", gid: ps.gid, state: ps.state, host: 0 });
            p2pStart(ps.gid, ps.state, 0);
          } else {
            $("p2pList").innerHTML = `<div class="effectbox thinking">Connecté, réception de la partie</div>`;
          }
          break;
        case "message": {
          let m;
          try { m = JSON.parse(ev.text); } catch (e) { break; }
          if (m.t === "move") remoteMove(m);
          else if (m.t === "need" && G && G.gid === m.gid) nativeSend({ t: "state", gid: G.gid, state: G.s, host: 0 });
          else if (m.t === "state") {
            if (!G || G.mode !== "p2p") { p2pStart(m.gid, m.state, 1 - (m.host || 0)); }
            else if (G.gid === m.gid) remoteState(m);
            else if (P2P.role === "client") { G = null; p2pStart(m.gid, m.state, 1 - (m.host || 0)); }
          }
          break;
        }
        case "disconnected":
          if (G && G.mode === "p2p") { linkStatus(false); if (P2P.role === "client") P2P.retry = setTimeout(p2pRetryLoop, 1500); }
          else if (P2P.role === "client") $("p2pList").innerHTML = `<div class="effectbox">Connexion impossible (${esc(ev.reason || "?")}). Réessayez.</div>`;
          break;
        case "error":
          toast(ev.text || "Erreur de connexion");
          if (!G) p2pStatus(esc(ev.text || "Erreur"));
          break;
      }
    },
  };
  if (NATIVE) {
    // In the Android app: offline play replaces the Claude-only online mode.
    document.querySelector('[data-mode="online"]').hidden = true;
  } else {
    document.querySelector('[data-mode="p2p"]').hidden = true;
  }

