  // ------------------------------------------------------------------ music (original, synthesized live)
  // "Toy Box Parade": 16 bars at 100 BPM in C major, looping. Marimba melody, glockenspiel doubling in the
  // chorus, ukulele strums, soft bass and toy percussion, all built from oscillators and noise: no audio file.
  const MUSIC = (function () {
    const BPM = 100, STEP = 60 / BPM / 2; // eighth note
    const CHORDS = ["C", "Am", "F", "G", "C", "Am", "Dm", "G", "F", "G", "Em", "Am", "F", "G", "C", "C"];
    const TRIAD = { C: ["C4", "E4", "G4"], Am: ["A3", "C4", "E4"], F: ["F3", "A3", "C4"], G: ["G3", "B3", "D4"], Dm: ["D4", "F4", "A4"], Em: ["E4", "G4", "B4"] };
    const ROOT = { C: "C2", Am: "A1", F: "F1", G: "G1", Dm: "D2", Em: "E2" };
    const MELODY = [
      "E5 _ G5 _ C6 _ G5 E5", "A5 _ G5 _ E5 _ . .", "F5 _ A5 _ C6 _ A5 F5", "G5 _ _ _ D5 E5 F5 G5",
      "E5 _ G5 _ C6 _ D6 C6", "A5 _ C6 _ E5 _ . G5", "F5 _ E5 _ D5 _ F5 _", "G5 _ _ _ . . B4 D5",
      "C6 _ A5 _ F5 _ A5 C6", "D6 _ B5 _ G5 _ . .", "E6 _ D6 _ B5 _ G5 _", "C6 _ _ _ A5 _ . .",
      "A5 C6 A5 F5 . A5 C6 D6", "D6 _ C6 _ B5 _ G5 _", "E5 G5 C6 E6 D6 _ C6 _", "C6 _ _ _ . . . .",
    ];
    const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const midi = n => 12 * (Number(n[n.length - 1]) + 1) + NOTE[n[0]] + (n[1] === "#" ? 1 : 0);
    const hz = m => 440 * Math.pow(2, (m - 69) / 12);
    // Pre-parse the melody into [step, midi, lengthInSteps].
    const notes = [];
    MELODY.forEach((bar, b) => {
      const tok = bar.split(" ");
      tok.forEach((t, i) => {
        if (t === "_" || t === ".") return;
        let len = 1;
        while (tok[i + len] === "_") len++;
        notes.push([b * 8 + i, midi(t), len]);
      });
    });
    const TOTAL = MELODY.length * 8;
    let noiseBuf = null;

    function noise(ac) {
      if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      let seed = 7;
      for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = seed / 1073741823.5 - 1; }
      return noiseBuf;
    }
    function env(ac, out, t, peak, attack, decay) {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
      g.connect(out);
      return g;
    }
    function osc(ac, type, f, t, dur, dest) {
      const o = ac.createOscillator();
      o.type = type; o.frequency.setValueAtTime(f, t);
      o.connect(dest); o.start(t); o.stop(t + dur + 0.05);
      return o;
    }
    const inst = {
      marimba(ac, out, t, m, len) {
        const f = hz(m), d = Math.min(0.9, 0.35 + len * 0.12);
        osc(ac, "sine", f, t, d, env(ac, out, t, 0.22, 0.004, d));
        osc(ac, "sine", f * 3.9, t, 0.12, env(ac, out, t, 0.05, 0.002, 0.1));
      },
      glock(ac, out, t, m) {
        const f = hz(m + 12);
        osc(ac, "sine", f, t, 1.2, env(ac, out, t, 0.06, 0.002, 1.1));
        osc(ac, "sine", f * 2.76, t, 0.5, env(ac, out, t, 0.02, 0.002, 0.4));
      },
      uke(ac, out, t, chord) {
        TRIAD[chord].forEach((n, i) => {
          const lp = ac.createBiquadFilter();
          lp.type = "lowpass"; lp.frequency.value = 2400;
          lp.connect(env(ac, out, t + i * 0.012, 0.05, 0.003, 0.32));
          osc(ac, "triangle", hz(midi(n)), t + i * 0.012, 0.35, lp);
        });
      },
      bass(ac, out, t, m) {
        osc(ac, "triangle", hz(m), t, 0.4, env(ac, out, t, 0.2, 0.006, 0.38));
      },
      kick(ac, out, t) {
        const g = env(ac, out, t, 0.25, 0.002, 0.18);
        const o = osc(ac, "sine", 130, t, 0.2, g);
        o.frequency.exponentialRampToValueAtTime(48, t + 0.16);
      },
      shaker(ac, out, t, accent) {
        const s = ac.createBufferSource(); s.buffer = noise(ac);
        const bp = ac.createBiquadFilter(); bp.type = "highpass"; bp.frequency.value = 6000;
        s.connect(bp); bp.connect(env(ac, out, t, accent ? 0.05 : 0.025, 0.003, 0.05));
        s.start(t, Math.random() * 0.3); s.stop(t + 0.08);
      },
      block(ac, out, t) {
        osc(ac, "square", 820, t, 0.05, env(ac, out, t, 0.025, 0.001, 0.04));
      },
    };
    /** Schedules one eighth-note step of the song at time t. */
    function step(ac, out, i, t) {
      const s = i % TOTAL, bar = Math.floor(s / 8), beat = s % 8, chord = CHORDS[bar];
      for (const [st, m, len] of notes) if (st === s) {
        inst.marimba(ac, out, t, m, len);
        if (bar >= 8) inst.glock(ac, out, t, m);
      }
      if (beat % 2 === 1) inst.uke(ac, out, t, chord);
      if (beat === 0 || beat === 4) inst.bass(ac, out, t, midi(ROOT[chord]) + (beat === 4 ? 7 : 0));
      if (beat === 0 || beat === 4) inst.kick(ac, out, t);
      if (beat === 2 || beat === 6) inst.block(ac, out, t);
      inst.shaker(ac, out, t, beat % 2 === 0);
    }
    function chain(ac, volume) {
      const master = ac.createGain(); master.gain.value = volume;
      const comp = ac.createDynamicsCompressor();
      master.connect(comp); comp.connect(ac.destination);
      return master;
    }

    let ac = null, master = null, timer = null, next = 0, idx = 0, playing = false;
    function tick() {
      while (next < ac.currentTime + 0.25) { step(ac, master, idx++, next); next += STEP; }
    }
    return {
      start() {
        if (playing || !opts.music) return;
        try {
          ac = ac || new (window.AudioContext || window.webkitAudioContext)();
          if (ac.state === "suspended") ac.resume();
          master = master || chain(ac, 0.55);
          next = ac.currentTime + 0.1; idx = 0;
          timer = setInterval(tick, 50);
          playing = true;
        } catch (e) { playing = false; }
      },
      stop() {
        if (timer) clearInterval(timer);
        timer = null; playing = false;
      },
      setOn(on) { opts.music = on; store.set("ptt-opts", opts); if (on) this.start(); else this.stop(); },
      /** Offline render of the whole loop (used to export a preview file). */
      async render(loops = 1) {
        const sr = 44100, seconds = TOTAL * STEP * loops + 1.5;
        const oc = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
        const out = chain(oc, 0.55);
        for (let i = 0; i < TOTAL * loops; i++) step(oc, out, i, 0.05 + i * STEP);
        return oc.startRendering();
      },
      get playing() { return playing; },
    };
  })();
  window.PTTMusic = MUSIC;
  if (opts.music === undefined) opts.music = true;
  // Browsers only allow sound after a tap: start the loop on the first interaction, pause it in the background.
  document.addEventListener("pointerdown", function firstTap() { MUSIC.start(); document.removeEventListener("pointerdown", firstTap); }, { once: true });
  document.addEventListener("visibilitychange", () => { if (document.hidden) MUSIC.stop(); else MUSIC.start(); });

