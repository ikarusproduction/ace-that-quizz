  // ------------------------------------------------------------------ board decor (original vector art)
  // Each terrain gets a toy-diorama backdrop drawn from small hand-built pieces (trees, floats, clouds, tents…),
  // scattered with a per-terrain seed in the free space between bases and paths, plus a ground texture.
  function seededRand(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const OL = 'stroke="#2b2240" stroke-opacity=".35" stroke-width="2"';
  const P = {
    tree: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-3" y="4" width="6" height="12" rx="2" fill="#8a5a33"/><circle r="13" fill="${r() < .5 ? "#3f9a4a" : "#4fae55"}" ${OL}/><circle cx="-4" cy="-5" r="4" fill="#fff" opacity=".25"/></g>`,
    pine: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-2.5" y="8" width="5" height="8" fill="#8a5a33"/><path d="M0,-16 L12,10 L-12,10 Z" fill="#2f7d44" ${OL}/><path d="M0,-16 L5,-5 L-5,-5 Z" fill="#fff" opacity=".2"/></g>`,
    flower: (x, y, s, r) => { const c = ["#f2845c", "#f6c343", "#e98ac4", "#fff"][Math.floor(r() * 4)]; return `<g transform="translate(${x},${y}) scale(${s})">${[0, 72, 144, 216, 288].map(a => `<circle cx="${5 * Math.cos(a * Math.PI / 180)}" cy="${5 * Math.sin(a * Math.PI / 180)}" r="3.6" fill="${c}"/>`).join("")}<circle r="2.6" fill="#f6c343"/></g>`; },
    bush: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><circle cx="-6" r="7" fill="#5cb85c"/><circle cx="6" r="7" fill="#5cb85c"/><circle cy="-5" r="8" fill="#6bc26b" ${OL}/></g>`,
    turret: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-8" y="-8" width="16" height="20" rx="2" fill="#e4dfd2" ${OL}/><path d="M-10,-8 L0,-22 L10,-8 Z" fill="${r() < .5 ? "#e4572e" : "#2f7fd8"}" ${OL}/><rect x="-3" y="2" width="6" height="10" rx="3" fill="#8a5a33"/></g>`,
    ring: (x, y, s, r) => { const c = ["#f2845c", "#f6c343", "#e98ac4", "#7ec8e3"][Math.floor(r() * 4)]; return `<g transform="translate(${x},${y}) scale(${s})"><circle r="11" fill="none" stroke="${c}" stroke-width="8"/><circle r="11" fill="none" stroke="#fff" stroke-width="8" stroke-dasharray="6 11" opacity=".9"/></g>`; },
    ripple: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".55"><path d="M-14,0 q7,-6 14,0 t14,0"/><path d="M-9,7 q5,-4 9,0 t9,0"/></g>`,
    palm: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M0,14 Q3,2 0,-8" stroke="#8a5a33" stroke-width="4" fill="none"/>${[-60, -20, 20, 60, 160].map(a => `<ellipse cx="0" cy="-8" rx="12" ry="4" fill="#3f9a4a" transform="rotate(${a} 0 -8) translate(10 0)"/>`).join("")}</g>`,
    cloud: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})" fill="#fff" opacity=".85"><circle cx="-9" cy="3" r="8"/><circle cx="9" cy="3" r="8"/><circle cy="-3" r="11"/><rect x="-17" y="3" width="34" height="8" rx="4"/></g>`,
    star: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M0,-8 L2.4,-2.4 L8,0 L2.4,2.4 L0,8 L-2.4,2.4 L-8,0 L-2.4,-2.4 Z" fill="#fff" opacity=".8"/></g>`,
    balloon: (x, y, s, r) => { const c = ["#f2845c", "#e98ac4", "#7ec8e3", "#f6c343", "#b8a1e3"][Math.floor(r() * 5)]; return `<g transform="translate(${x},${y}) scale(${s})"><path d="M0,10 q3,6 -1,14" stroke="#2b2240" stroke-opacity=".4" fill="none"/><ellipse rx="8" ry="10" fill="${c}" ${OL}/><ellipse cx="-3" cy="-4" rx="2" ry="3" fill="#fff" opacity=".5"/></g>`; },
    leaf: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s}) rotate(${Math.floor(r() * 360)})"><path d="M0,-16 C12,-8 12,8 0,16 C-12,8 -12,-8 0,-16 Z" fill="${r() < .5 ? "#2f8a45" : "#3aa055"}" ${OL}/><path d="M0,-14 L0,14" stroke="#1f6b33" stroke-width="1.5"/></g>`,
    lava: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><ellipse rx="16" ry="9" fill="#b8431c"/><ellipse rx="12" ry="6" fill="#f2845c"/><ellipse cx="-3" cy="-1" rx="5" ry="2.4" fill="#ffd166"/></g>`,
    volcano: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M-20,12 L-6,-12 L6,-12 L20,12 Z" fill="#7a5a44" ${OL}/><path d="M-6,-12 L6,-12 L3,-4 L0,-9 L-3,-3 Z" fill="#f2845c"/><circle cx="2" cy="-20" r="4" fill="#cfc6c0" opacity=".8"/><circle cx="-3" cy="-25" r="3" fill="#cfc6c0" opacity=".6"/></g>`,
    tomb: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s}) rotate(${(r() - .5) * 14})"><path d="M-8,12 L-8,-4 A8,8 0 0 1 8,-4 L8,12 Z" fill="#a9b4b8" ${OL}/><path d="M-3,-2 L3,-2 M0,-5 L0,4" stroke="#6d7a80" stroke-width="2"/></g>`,
    pumpkin: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><ellipse cx="-5" rx="6" ry="8" fill="#e8791f"/><ellipse cx="5" rx="6" ry="8" fill="#e8791f"/><ellipse rx="6" ry="9" fill="#f2913a" ${OL}/><rect x="-1.5" y="-12" width="3" height="5" rx="1" fill="#3f6b2f"/><path d="M-4,-1 L-2,-3 L0,-1 M0,-1 L2,-3 L4,-1 M-4,3 Q0,6 4,3" stroke="#ffd166" stroke-width="1.6" fill="none"/></g>`,
    lantern: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><circle r="10" fill="#ffd166" opacity=".28"/><rect x="-4" y="-6" width="8" height="11" rx="2" fill="#ffd166" ${OL}/><rect x="-5" y="-9" width="10" height="3" rx="1" fill="#2b2240"/></g>`,
    island: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><ellipse rx="17" ry="8" fill="#f1dfa2" ${OL}/>${P.palm(2, -8, .65)}</g>`,
    boat: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M-14,2 L14,2 L9,10 L-9,10 Z" fill="#8a5a33" ${OL}/><path d="M0,0 L0,-18" stroke="#5a3a20" stroke-width="2"/><path d="M1,-17 L13,-4 L1,-4 Z" fill="${r() < .5 ? "#fff" : "#e4572e"}" ${OL}/></g>`,
    rivet: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><circle r="3" fill="#8a93a6"/><circle cx="-1" cy="-1" r="1.2" fill="#c9d1e3"/></g>`,
    panel: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-14" y="-10" width="28" height="20" rx="3" fill="#4a5060" ${OL}/><rect x="-10" y="-6" width="8" height="5" rx="1" fill="#7ec8e3"/><circle cx="7" cy="-3" r="2.5" fill="#6bbf59"/><circle cx="7" cy="4" r="2.5" fill="#e4572e"/></g>`,
    antenna: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M0,12 L0,-10" stroke="#c9d1e3" stroke-width="2.5"/><path d="M-9,-6 A10,10 0 0 0 9,-6" stroke="#c9d1e3" stroke-width="2.5" fill="none"/><circle cy="-12" r="3" fill="#e4572e"/></g>`,
    shell: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s}) rotate(${(r() - .5) * 60})"><path d="M0,8 L-10,-4 A11,11 0 0 1 10,-4 Z" fill="#f6b8a8" ${OL}/><path d="M0,8 L-5,-8 M0,8 L0,-9 M0,8 L5,-8" stroke="#d98b77" stroke-width="1.4"/></g>`,
    starfish: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s}) rotate(${r() * 72})"><path d="M0,-12 L3,-3 L12,-3 L5,3 L8,12 L0,6 L-8,12 L-5,3 L-12,-3 L-3,-3 Z" fill="#f2845c" stroke-linejoin="round" ${OL}/></g>`,
    bucket: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M-9,-8 L9,-8 L6,10 L-6,10 Z" fill="${r() < .5 ? "#2f7fd8" : "#e4572e"}" ${OL}/><path d="M-9,-8 Q0,-20 9,-8" stroke="#2b2240" stroke-opacity=".5" fill="none" stroke-width="2"/></g>`,
    house: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-9" y="-4" width="18" height="14" fill="#fff7e6" ${OL}/><path d="M-12,-3 L0,-14 L12,-3 Z" fill="${r() < .5 ? "#e4572e" : "#1f6f78"}" ${OL}/><rect x="-3" y="3" width="6" height="7" fill="#8a5a33"/></g>`,
    track: (x, y, s, r) => `<g transform="translate(${x},${y}) scale(${s}) rotate(${Math.floor(r() * 4) * 45})">${[-12, -4, 4, 12].map(o => `<rect x="${o - 2}" y="-8" width="4" height="16" rx="1" fill="#8a5a33"/>`).join("")}<path d="M-16,-5 L16,-5 M-16,5 L16,5" stroke="#8a93a6" stroke-width="2.5"/></g>`,
    tent: (x, y, s, r) => { const c = ["#e4572e", "#2f7fd8", "#b8a1e3", "#f2845c"][Math.floor(r() * 4)]; return `<g transform="translate(${x},${y}) scale(${s})"><path d="M-14,12 L0,-14 L14,12 Z" fill="#fff" ${OL}/><path d="M-7,12 L0,-14 L-3,12 Z M3,12 L0,-14 L7,12 Z" fill="${c}"/><path d="M0,-14 L0,-20 L6,-17 Z" fill="${c}"/></g>`; },
    candy: (x, y, s) => `<g transform="translate(${x},${y}) scale(${s})"><path d="M0,4 L0,16" stroke="#fff7e6" stroke-width="2.5"/><circle r="8" fill="#e98ac4" ${OL}/><path d="M-5,-3 Q0,4 5,-3" stroke="#fff" stroke-width="2" fill="none"/></g>`,
  };
  const DECOR = {
    castle_plain: { ground: "grass", pieces: ["tree", "tree", "bush", "flower", "flower", "turret", "pine"] },
    tropical_pool: { ground: "water", pieces: ["ring", "ring", "ripple", "ripple", "ripple", "palm"] },
    cloud_city: { ground: "sky", pieces: ["cloud", "cloud", "cloud", "star", "star", "balloon"] },
    volcano_jungle: { ground: "moss", pieces: ["leaf", "leaf", "leaf", "lava", "volcano", "tree", "flower"] },
    cursed_graveyard: { ground: "dusk", pieces: ["tomb", "tomb", "tomb", "pumpkin", "lantern", "pine"] },
    pirate_sea: { ground: "water", pieces: ["ripple", "ripple", "ripple", "island", "boat"] },
    metalx_station: { ground: "metal", pieces: ["rivet", "rivet", "rivet", "panel", "antenna"] },
    battlefield: { ground: "sand", pieces: ["shell", "starfish", "bucket", "shell", "starfish"] },
    toy_train: { ground: "grass", pieces: ["track", "track", "house", "tree", "flower", "bush"] },
    bouncy_fair: { ground: "fair", pieces: ["tent", "balloon", "balloon", "candy", "flower"] },
  };
  function groundPattern(kind, id) {
    switch (kind) {
      case "grass": return `<pattern id="${id}" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M6,20 l2,-6 l2,6 M22,8 l2,-6 l2,6" stroke="rgba(255,255,255,.22)" stroke-width="1.6" fill="none"/></pattern>`;
      case "water": return `<pattern id="${id}" width="48" height="30" patternUnits="userSpaceOnUse"><path d="M2,15 q6,-5 12,0 t12,0" stroke="rgba(255,255,255,.22)" stroke-width="2" fill="none"/></pattern>`;
      case "sky": return `<pattern id="${id}" width="40" height="40" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r="1.6" fill="rgba(255,255,255,.45)"/><circle cx="28" cy="26" r="1" fill="rgba(255,255,255,.35)"/></pattern>`;
      case "moss": return `<pattern id="${id}" width="30" height="30" patternUnits="userSpaceOnUse"><circle cx="6" cy="7" r="3" fill="rgba(0,0,0,.08)"/><circle cx="21" cy="20" r="2" fill="rgba(255,255,255,.08)"/></pattern>`;
      case "dusk": return `<pattern id="${id}" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M6,22 l2,-5 l2,5" stroke="rgba(255,255,255,.12)" stroke-width="1.5" fill="none"/><circle cx="26" cy="9" r="1.2" fill="rgba(255,240,180,.35)"/></pattern>`;
      case "metal": return `<pattern id="${id}" width="56" height="56" patternUnits="userSpaceOnUse"><rect x="1" y="1" width="54" height="54" rx="4" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="2"/><circle cx="6" cy="6" r="1.8" fill="rgba(255,255,255,.18)"/><circle cx="50" cy="50" r="1.8" fill="rgba(255,255,255,.18)"/></pattern>`;
      case "sand": return `<pattern id="${id}" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="4" cy="5" r="1" fill="rgba(122,82,0,.18)"/><circle cx="15" cy="14" r="1.2" fill="rgba(255,255,255,.3)"/></pattern>`;
      default: return `<pattern id="${id}" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="2" fill="rgba(255,255,255,.3)"/><circle cx="18" cy="17" r="1.5" fill="rgba(242,132,92,.25)"/></pattern>`;
    }
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx - px, y = ay + t * dy - py;
    return Math.sqrt(x * x + y * y);
  }
  const decorCache = {};
  function decorSvg(tid, t, pts, vb, viewer, mini) {
    const key = tid + ":" + viewer + (mini ? ":m" : "");
    if (decorCache[key]) return decorCache[key];
    const d = DECOR[tid] || DECOR.castle_plain, r = seededRand(tid + viewer);
    const gid = "gd-" + tid + (mini ? "-m" : "");
    const out = [`<defs>${groundPattern(d.ground, gid)}</defs>`,
      `<rect x="${vb[0] + 6}" y="${vb[1] + 6}" width="${vb[2] - 12}" height="${vb[3] - 12}" rx="28" fill="url(#${gid})"/>`];
    const nodes = Object.values(pts), placed = [];
    const want = Math.round((vb[2] * vb[3]) / 5200);
    for (let tries = 0; tries < want * 30 && placed.length < want; tries++) {
      const x = vb[0] + 22 + r() * (vb[2] - 44), y = vb[1] + 22 + r() * (vb[3] - 44);
      const s = 0.75 + r() * 0.6;
      if (nodes.some(([nx, ny]) => Math.hypot(nx - x, ny - y) < 56 + 12 * s)) continue;
      if (t.edges.some(([a, b]) => segDist(x, y, pts[a][0], pts[a][1], pts[b][0], pts[b][1]) < 20 + 12 * s)) continue;
      if (placed.some(([px, py]) => Math.hypot(px - x, py - y) < 30)) continue;
      placed.push([x, y]);
      const piece = d.pieces[Math.floor(r() * d.pieces.length)];
      out.push(P[piece](Math.round(x), Math.round(y), s.toFixed(2), r));
    }
    return (decorCache[key] = `<g class="decor" opacity="${mini ? 1 : .92}">${out.join("")}</g>`);
  }

