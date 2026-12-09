/* =========================================================
   VRCOE — VRChat Optimization Estimator · clickable prototype
   Plain HTML/CSS/JS, hash-routed single page app.
   Data lives in memory and (when available) localStorage.
   ========================================================= */
(() => {
  'use strict';

  /* ---------------- Utilities ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const uid = p => p + Math.random().toString(36).slice(2, 9);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = n => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const shortDate = d => { const [, m, day] = d.split('-').map(Number); return `${MONTHS[m - 1]} ${day}`; };
  const longDate = d => { const [y, m, day] = d.split('-').map(Number); return `${MONTHS[m - 1]} ${day}, ${y}`; };
  const clock = dt => { let h = dt.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad2(dt.getMinutes())} ${ap}`; };
  /** Short label for a message time: today → "10:42 AM", this year → "Nov 21", else "Nov 21, 2025" */
  const whenShort = ts => { const d = new Date(ts), n = new Date();
    if (d.toDateString() === n.toDateString()) return clock(d);
    return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === n.getFullYear() ? '' : ', ' + d.getFullYear()}`; };
  const whenLong = ts => { const d = new Date(ts); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} at ${clock(d)}`; };
  const tsOf = (date, hm = '09:00') => new Date(`${date}T${hm}:00`).getTime();
  const deepCopy = o => JSON.parse(JSON.stringify(o));
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hashStr(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  const maskEmail = e => e.replace(/^(.{3}).*(@.*)$/, '$1•••$2');

  /* ---------------- VRChat performance model ----------------
     Limits are [Excellent, Good, Medium, Poor]; anything above Poor is Very Poor.
     "mob" = Android / iOS (mobile) limits; null = component not supported on mobile.
     These follow VRChat's published performance-rank tables and are estimates. */
  const RANKS = ['Excellent', 'Good', 'Medium', 'Poor', 'Very Poor'];
  const RANK_CLS = ['excellent', 'good', 'medium', 'poor', 'verypoor'];
  const STATS = [
    { k: 'triangles', label: 'Triangle count', key: true, pc: [32000, 70000, 70000, 70000], mob: [7500, 10000, 15000, 20000],
      tip: 'How many polygons (triangles) the avatar\'s meshes contain. More triangles = more work for every GPU that renders you.',
      fix: 'Decimate hidden or dense areas (hair, clothing layers) in Blender, and delete faces nobody will see.' },
    { k: 'skinnedMeshes', label: 'Skinned Meshes', pc: [1, 2, 8, 16], mob: [1, 1, 2, 2],
      tip: 'Meshes that deform with bones. Each one is a separate, expensive skinning pass.',
      fix: 'Join meshes that share an armature into one object before exporting.' },
    { k: 'basicMeshes', label: 'Basic Meshes', key: true, pc: [4, 8, 16, 24], mob: [1, 1, 2, 2],
      tip: 'Static (non-skinned) meshes, like props attached to a bone.',
      fix: 'Merge props into the main skinned mesh, or remove ones that are rarely toggled on.' },
    { k: 'bounds', label: 'Avatar Boundaries', type: 'bounds', pc: [[2.5, 2.5, 2.5], [5, 6, 5], [5, 6, 5], [5, 6, 5]], mob: [[2.5, 2.5, 2.5], [4, 4, 4], [5, 6, 5], [5, 6, 5]],
      tip: 'The size (in meters, X × Y × Z) of the box that contains your whole avatar, including particles and far-flung bones.',
      fix: 'Check for stray vertices or bones far from the body, and shrink oversized particle bounds.' },
    { k: 'materials', label: 'Material Count', key: true, pc: [4, 8, 16, 32], mob: [1, 1, 2, 4],
      tip: 'Material slots across all meshes. Each material is usually at least one extra draw call.',
      fix: 'Atlas textures so several parts can share one material.' },
    { k: 'animators', label: 'Animator count', pc: [1, 4, 16, 32], mob: [1, 1, 1, 2],
      tip: 'Animator components on the avatar (the avatar descriptor already counts as one).',
      fix: 'Move extra animators into layers of the main FX controller.' },
    { k: 'toggles', label: 'Toggle count', info: true,
      tip: 'Menu toggles you\'ve set up. Not part of VRChat\'s rank, but many toggles often means many hidden meshes and materials.' },
    { k: 'downloadMB', label: 'Download size', unit: 'MB', key: true, cap: { pc: 200, mob: 10 },
      tip: 'Compressed upload size. This is a hard cap: VRChat rejects avatars above 200 MB on PC or 10 MB on Android/iOS.',
      fix: 'Lower texture resolution and enable crunch compression; remove unused audio clips.' },
    { k: 'textureMB', label: 'Texture memory', unit: 'MB', key: true, pc: [40, 75, 110, 150], mob: [10, 18, 25, 40],
      tip: 'How much video memory your textures take up once loaded. A big cause of low frame rates in crowded instances.',
      fix: 'Drop 4K textures to 2K (or 1K for small parts) and atlas where you can.' },
    { k: 'pbComponents', label: 'Physbone Components', pc: [4, 8, 16, 32], mob: [0, 4, 6, 8],
      tip: 'PhysBone scripts that make hair, ears, tails and clothing move.',
      fix: 'Combine chains under one PhysBone with multi-child settings.' },
    { k: 'pbTransforms', label: 'Physbone Transforms', pc: [16, 64, 128, 256], mob: [0, 16, 32, 64],
      tip: 'Total bones driven by PhysBones.',
      fix: 'Remove every other bone in long chains, or exclude tip bones.' },
    { k: 'pbColliders', label: 'Physbone Colliders', pc: [4, 8, 16, 32], mob: [0, 4, 8, 16],
      tip: 'Colliders that PhysBones can bump into (hands, head, chest…).',
      fix: 'Keep only colliders that visibly matter, like hands and head.' },
    { k: 'pbChecks', label: 'Physbone Collision Check Count', pc: [32, 128, 256, 512], mob: [0, 16, 32, 64],
      tip: 'Roughly colliders × bones they affect. This is what physics actually costs each frame.',
      fix: 'Limit which PhysBones listen to which colliders.' },
    { k: 'contacts', label: 'Contact Count', pc: [8, 16, 24, 32], mob: [2, 4, 8, 16],
      tip: 'Contact senders and receivers (used for headpats, boops, interactions).',
      fix: 'Remove unused contact receivers from old prefabs.' },
    { k: 'lights', label: 'Lights', pc: [0, 0, 0, 1], mob: null,
      tip: 'Real-time light components. Very expensive; not supported on Android/iOS.',
      fix: 'Bake the look into an emission texture instead.' },
    { k: 'bones', label: 'Bones', key: true, pc: [75, 150, 256, 400], mob: [75, 90, 150, 150],
      tip: 'Total bones in the armature, including ones you don\'t animate.',
      fix: 'Merge or delete unused bones (e.g. with a "merge to parent" tool).' },
    { k: 'particleSystems', label: 'Particle Systems', pc: [0, 4, 8, 16], mob: null,
      tip: 'Particle system components. Not supported on Android/iOS.',
      fix: 'Remove or put particle effects behind a default-off toggle.' },
    { k: 'totalParticles', label: 'Total Max Particles', pc: [0, 1000, 2500, 5000], mob: null,
      tip: 'Sum of "max particles" across all systems: the worst case that can be on screen.',
      fix: 'Lower Max Particles on each system.' },
    { k: 'meshParticleTris', label: 'Mesh Particle Triangles', pc: [0, 1000, 5000, 10000], mob: null,
      tip: 'Triangles of meshes emitted as particles, at the worst case.',
      fix: 'Use simpler meshes or billboards for particles.' },
    { k: 'particleTrails', label: 'Particle Trails', type: 'bool', pc: [0, 0, 1, 1], mob: null,
      tip: 'Whether any particle system uses trails.', fix: 'Disable the Trails module.' },
    { k: 'particleCollisions', label: 'Particle Collisions', type: 'bool', pc: [0, 1, 1, 1], mob: null,
      tip: 'Whether any particle system collides with the world.', fix: 'Disable the Collision module.' },
    { k: 'audio', label: 'Audio Sources', key: true, pc: [1, 4, 8, 8], mob: null,
      tip: 'Audio source components. Not supported on Android/iOS.',
      fix: 'Share one audio source between several sounds.' },
    { k: 'cloth', label: 'Cloth Meshes', pc: [0, 1, 1, 1], mob: null,
      tip: 'Unity Cloth components. Expensive, not supported on Android/iOS.',
      fix: 'Replace Cloth with PhysBones.' },
    { k: 'trailRenderers', label: 'Trail Renderers', pc: [1, 2, 4, 8], mob: null,
      tip: 'Trail renderer components. Not supported on Android/iOS.',
      fix: 'Remove trails or reduce to one.' },
  ];
  const RANKED = STATS.filter(s => !s.info);
  const INFO_STATS = STATS.filter(s => s.info);

  /** Rank of a stat: 0-4 index, 'strip' (unsupported on mobile but present), or -1 (n/a) */
  function rankOf(s, v, plat) {
    if (s.info) return -1;
    if (s.cap) return v <= s.cap[plat] ? 0 : 4;
    const lim = s[plat];
    if (lim === null) return (Array.isArray(v) ? 0 : Number(v)) > 0 ? 'strip' : -1;
    for (let i = 0; i < 4; i++) {
      if (s.type === 'bounds') { if (v.every((d, j) => d <= lim[i][j])) return i; }
      else if (Number(v) <= lim[i]) return i;
    }
    return 4;
  }
  function poorLimit(s, plat) { if (s.cap) return s.cap[plat]; if (!s[plat]) return null; return s[plat][3]; }
  function ratioOf(s, v, plat) {
    const L = poorLimit(s, plat);
    if (L === null || L === undefined) return 0;
    if (s.type === 'bounds') return Math.max(...v.map((d, j) => d / L[j]));
    if (s.type === 'bool') return v ? 1 : 0;
    return L === 0 ? (v > 0 ? 2 : 0) : v / L;
  }
  function overall(stats, plat) {
    if (!stats) return null;
    let worst = 0;
    for (const s of STATS) { const r = rankOf(s, stats[s.k], plat); if (typeof r === 'number' && r > worst) worst = r; }
    return worst;
  }
  function statValue(s, v) {
    if (s.type === 'bounds') return `(${v.map(fmt).join(', ')})`;
    if (s.type === 'bool') return v ? 'TRUE' : 'FALSE';
    return fmt(v) + (s.unit ? ' ' + s.unit : '');
  }
  function limitText(s, plat) {
    const L = poorLimit(s, plat);
    if (s.info) return '';
    if (L === null) return 'not supported';
    if (s.type === 'bounds') return `(${L.map(fmt).join(', ')})`;
    if (s.type === 'bool') return 'TRUE';
    return fmt(L) + (s.unit ? ' ' + s.unit : '');
  }
  const rv = r => r === 'strip' ? 2.5 : r;
  function issues(stats, plat, minRank = 2) {
    if (!stats) return [];
    return STATS.map(s => ({ s, v: stats[s.k], r: rankOf(s, stats[s.k], plat), ratio: ratioOf(s, stats[s.k], plat) }))
      .filter(x => x.r === 'strip' || (typeof x.r === 'number' && x.r >= minRank))
      .sort((a, b) => (rv(b.r) - rv(a.r)) || (b.ratio - a.ratio));
  }
  const rankPill = (r, prefix = '') => r === null || r === undefined
    ? `<span class="rank na">${prefix}Not recorded</span>`
    : `<span class="rank ${RANK_CLS[r]}">${prefix}${RANKS[r]}</span>`;
  const rankBadge = r => `<span class="rank ${RANK_CLS[r]}" title="${RANKS[r]}">${r === 4 ? 'VP' : RANKS[r][0]}</span>`;

  /* ---------------- Documentation markup ----------------
     Docs are stored as light markup so the developer account can edit them:
     "## Heading", "- bullet", "| table | row |", "![caption](assets/img.jpg)", **bold**, *italic*. */
  function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>'); }
  function md(src) {
    return String(src || '').trim().split(/\n\s*\n/).map(block => {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      if (!lines.length) return '';
      if (lines[0].startsWith('## ')) return `<h2>${inline(lines[0].slice(3))}</h2>` + (lines.length > 1 ? `<p>${inline(lines.slice(1).join(' '))}</p>` : '');
      if (lines.every(l => l.startsWith('- '))) return `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
      if (lines.every(l => l.startsWith('|'))) {
        const rows = lines.filter(l => !/^\|[\s\-:|]+\|?$/.test(l)).map(l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
        const [head, ...body] = rows;
        return `<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      }
      const img = /^!\[(.*)\]\((.+)\)$/.exec(lines[0]);
      if (img && lines.length === 1) {
        const src = /^(assets\/|data:image\/)/.test(img[2]) ? img[2] : '';
        return src ? `<figure><img src="${esc(src)}" alt="${esc(img[1])}"><figcaption>${inline(img[1])}</figcaption></figure>` : '';
      }
      return `<p>${inline(lines.join(' '))}</p>`;
    }).join('\n');
  }

  /* ---------------- Seed data ---------------- */
  const blank = () => ({ triangles: 0, skinnedMeshes: 0, basicMeshes: 0, bounds: [1, 1.8, 0.6], materials: 0, animators: 1, toggles: 0, downloadMB: 0, textureMB: 0, pbComponents: 0, pbTransforms: 0, pbColliders: 0, pbChecks: 0, contacts: 0, lights: 0, bones: 0, particleSystems: 0, totalParticles: 0, meshParticleTris: 0, particleTrails: 0, particleCollisions: 0, audio: 0, cloth: 0, trailRenderers: 0 });
  const mk = o => Object.assign(blank(), o);
  const defSettings = () => ({ twoFA: false, emailCritical: false, docNotifs: true, avatarNotifs: true });
  const defPrivacy = () => ({ profilePublic: true, showAvatars: true, showStats: true, searchable: true });
  const account = o => Object.assign({ role: 'user', password: null, vrcLinked: '', bio: '', pfpAvatar: null, bannerAvatar: null, displayed: [], settings: defSettings(), privacy: defPrivacy(), created: '2026-08-01' }, o);

  const SEED_DOCS = () => [
    { slug: 'wireframe', title: 'What it takes to make a wireframe', blurb: 'How the creator made VRCOE\'s wireframe, sitemap, and Web App One', date: '2026-11-18', img: 'assets/doc-wireframe.jpg',
      hero: 'A rounded corner, a darkened image, a dozen screens/pages, the things nobody thinks about until they try creating them.',
      body: `Picture this; You're making a page for your next big pitch, sketching a page that has rounded corners, a shadow, letting cards scroll nearly with the curved edges, and a dropshadow to give it all a little bit of personality.

![Early VRCOE wireframes: Dashboard and New Avatar.](assets/doc-wireframe.jpg)

It's a perfectly normal page, the kind you could mock up before lunch, or put together on a website full of CSS properties. Though, for applications such as this, it has to work on hundreds of different resolutions, 19:9, 4:3, etc.

Pages themselves are easy to create, however, wire framing them, prototyping them, and making sure they work on other devices is the hard part. Having to match up to user expectations, how the average user would use the app, all of these things are key deciding factors in how an application should look.` },
    { slug: 'ranks', title: 'Understanding performance ranks', blurb: 'What Excellent → Very Poor means, and which stats matter most', date: '2026-11-10', img: '',
      hero: 'A beginner-friendly tour of VRChat\'s performance ranking and the numbers behind it.',
      body: `Every avatar in VRChat gets a **performance rank**: Excellent, Good, Medium, Poor or Very Poor. Your rank is decided by your *single worst stat*. One oversized texture can drag an otherwise Excellent avatar down to Poor.

## Why it matters
Other players can hide avatars below a rank they choose. On Android and iOS, avatars ranked Very Poor are blocked by default, so a lot of people simply won't see you.

## The stats that usually decide your rank

| Stat | PC "Poor" limit | Android/iOS "Poor" limit |
| Triangles | 70,000 | 20,000 |
| Texture memory | 150 MB | 40 MB |
| Material slots | 32 | 4 |
| Skinned meshes | 16 | 2 |
| Bones | 400 | 150 |
| PhysBone components | 32 | 8 |

## How VRCOE helps

- Hover the **?** next to any stat on an avatar page for a plain-language explanation.
- The **What to fix first** list sorts problems from worst to mildest, so you can tackle one thing at a time.
- Record a new version after each change and use **Compare versions** to see exactly what improved.

Limits shown in VRCOE follow VRChat's published performance-rank tables. VRChat can change them, so double-check the official docs before a big release.` },
    { slug: 'quest', title: 'Making an avatar Android & iOS ready', blurb: 'Platform limits, stripped components, and a checklist for mobile builds', date: '2026-10-28', img: '',
      hero: 'Mobile headsets and phones have much stricter limits. Here\'s how to plan for them from the start.',
      body: `PC avatars have generous limits. Android (Quest) and iOS use the same, much tighter, mobile limits, and some components aren't supported there at all.

## Components removed on mobile
Lights, particle systems, audio sources, cloth and trail renderers are stripped from mobile builds. VRCOE flags them as **Removed on Android/iOS** so you know what will silently disappear.

## A quick checklist

- Keep triangles at or below 10,000 for a Good rank (20,000 is the Poor limit).
- Aim for one skinned mesh and one material using a single atlas.
- Stay under 10 MB download size. That's a hard upload cap.
- Use mobile-compatible shaders (VRChat/Mobile).

## Compare your builds
On any avatar page, open **Compare platforms** to see your PC and Android/iOS stats side by side with the mobile limit for each one.` },
  ];

  const SEED = () => ({
    v: 4,
    session: null,
    announcement: null,
    dismissed: {},
    accounts: [
      account({ id: 'a_alex', username: 'Alex123_Creator', displayName: 'HelloIAmAlex', email: 'alex.morgan@example.com', vrcLinked: 'Alex123_Creator', bio: 'Avatar creator · Blender + Unity · making things that run on every headset.', pfpAvatar: 'vrcat', bannerAvatar: 'vrcat', displayed: ['vrcat', 'jimothy', 'skeleton', 'alex'], created: '2026-08-01' }),
      account({ id: 'a_emily', username: 'EmilyCarter3D', displayName: 'Emily ✦ learning 3D', email: 'emily.carter@example.com', bio: 'Beginner 3D artist. Still figuring out what all these numbers mean!', displayed: ['emily_bunny'], created: '2026-10-02' }),
      account({ id: 'a_jordan', username: 'JordanQuestReady', displayName: 'Jordan W.', email: 'jordan.w@example.com', bio: 'Quest-first avatars so everyone can see you.', displayed: ['jordan_fox'], privacy: { profilePublic: true, showAvatars: true, showStats: false, searchable: true }, created: '2026-09-12' }),
      account({ id: 'a_taylor', username: 'TaylorCommissions', displayName: 'Taylor Bennett', email: 'taylor.b@example.com', bio: 'Freelance avatar commissions.', displayed: ['taylor_client'], privacy: { profilePublic: false, showAvatars: false, showStats: false, searchable: false }, created: '2026-07-20' }),
      account({ id: 'a_dev', username: 'VRCOE_Dev', displayName: 'VRCOE Developer', email: 'dev@vrcoe.example', role: 'dev', bio: 'Prototype developer account. Sends announcements and maintains the documentation.', created: '2026-07-01' }),
    ],
    avatars: [
      { id: 'alex', owner: 'a_alex', name: 'Alex', desc: '(MarinoDev) (Shader: Poiyomi 7.3.0)', img: 'assets/alex.jpg', source: 'id', avatarId: 'avtr_3f1c9a2e-7b44-4d0e-9a51-2c6e8d0b7f13', favorite: true,
        warnings: ['Graphic Violence'], features: { sdk3: true, eyelook: true, visemes: true }, created: '2026-09-02',
        versions: [
          { id: 'a1', label: 'v1.0', date: '2026-09-02', notes: 'Initial upload from Unity. No Android build yet.',
            pc: mk({ triangles: 92410, skinnedMeshes: 4, basicMeshes: 6, bounds: [1.1, 1.9, 0.8], materials: 14, animators: 6, toggles: 18, downloadMB: 48.2, textureMB: 132, pbComponents: 22, pbTransforms: 180, pbColliders: 12, pbChecks: 340, contacts: 14, bones: 312, particleSystems: 3, totalParticles: 1800, particleTrails: 1, audio: 2, trailRenderers: 1 }), mob: null },
          { id: 'a2', label: 'v1.1', date: '2026-10-14', notes: 'Decimated hair & cape in Blender, merged materials into a 4K atlas. First Android build.',
            pc: mk({ triangles: 68900, skinnedMeshes: 2, basicMeshes: 6, bounds: [1.1, 1.9, 0.8], materials: 8, animators: 4, toggles: 16, downloadMB: 31.5, textureMB: 74, pbComponents: 16, pbTransforms: 120, pbColliders: 10, pbChecks: 220, contacts: 14, bones: 268, particleSystems: 2, totalParticles: 1200, particleTrails: 1, audio: 2, trailRenderers: 1 }),
            mob: mk({ triangles: 18400, skinnedMeshes: 2, basicMeshes: 2, bounds: [1.1, 1.9, 0.8], materials: 4, animators: 1, toggles: 6, downloadMB: 9.1, textureMB: 22, pbComponents: 8, pbTransforms: 60, pbColliders: 8, pbChecks: 60, contacts: 8, bones: 150 }) },
          { id: 'a3', label: 'v1.2', date: '2026-11-21', notes: 'Removed sword particle trail, trimmed PhysBones. Android build now uses a single 2K atlas.',
            pc: mk({ triangles: 64120, skinnedMeshes: 2, basicMeshes: 6, bounds: [1.1, 1.9, 0.8], materials: 8, animators: 4, toggles: 16, downloadMB: 27.8, textureMB: 60, pbComponents: 8, pbTransforms: 64, pbColliders: 8, pbChecks: 128, contacts: 16, bones: 150, particleSystems: 1, totalParticles: 600, audio: 2, trailRenderers: 1 }),
            mob: mk({ triangles: 9600, skinnedMeshes: 1, basicMeshes: 1, bounds: [1.1, 1.9, 0.8], materials: 1, animators: 1, toggles: 6, downloadMB: 6.4, textureMB: 9.6, pbComponents: 4, pbTransforms: 16, pbColliders: 4, pbChecks: 16, contacts: 4, bones: 90 }) },
        ] },
      { id: 'vrcat', owner: 'a_alex', name: 'VRCat', desc: 'Thank you for supporting VRChat!', img: 'assets/vrcat.jpg', source: 'file', favorite: false,
        warnings: [], features: { sdk3: true, eyelook: false, visemes: true }, created: '2026-10-30',
        versions: [
          { id: 'v1', label: 'v0.9', date: '2026-10-30', notes: 'First pass, exported straight from Blender.',
            pc: mk({ triangles: 14200, skinnedMeshes: 2, basicMeshes: 1, bounds: [0.7, 1.2, 0.6], materials: 4, toggles: 3, downloadMB: 7.9, textureMB: 21, pbComponents: 4, pbTransforms: 18, pbColliders: 2, pbChecks: 20, contacts: 4, bones: 70 }),
            mob: mk({ triangles: 14200, skinnedMeshes: 2, basicMeshes: 1, bounds: [0.7, 1.2, 0.6], materials: 4, toggles: 3, downloadMB: 7.9, textureMB: 21, pbComponents: 4, pbTransforms: 18, pbColliders: 2, pbChecks: 20, contacts: 4, bones: 70 }) },
          { id: 'v2', label: 'v1.0', date: '2026-11-02', notes: 'Joined meshes, one 1K texture atlas.',
            pc: mk({ triangles: 7400, skinnedMeshes: 1, basicMeshes: 0, bounds: [0.7, 1.2, 0.6], materials: 1, toggles: 3, downloadMB: 3.2, textureMB: 5.3, pbComponents: 2, pbTransforms: 10, pbColliders: 2, pbChecks: 12, contacts: 2, bones: 52 }),
            mob: mk({ triangles: 7400, skinnedMeshes: 1, basicMeshes: 0, bounds: [0.7, 1.2, 0.6], materials: 1, toggles: 3, downloadMB: 3.2, textureMB: 5.3, pbComponents: 0, pbTransforms: 0, pbColliders: 0, pbChecks: 0, contacts: 2, bones: 52 }) },
        ] },
      { id: 'skeleton', owner: 'a_alex', name: 'Mr Noble Skeleton', desc: 'A Skeleton Bartender/ Butler', img: 'assets/skeleton.jpg', source: 'id', avatarId: 'avtr_9b2e44d1-0c6a-4f8e-b3a7-5d1e2f9c0a64', favorite: false,
        warnings: ['Extreme Horror'], features: { sdk3: true, eyelook: true, visemes: false }, created: '2026-08-11',
        versions: [
          { id: 's1', label: 'v1.0', date: '2026-08-11', notes: 'Commission delivery for client.',
            pc: mk({ triangles: 58200, skinnedMeshes: 3, basicMeshes: 9, bounds: [0.9, 1.9, 0.7], materials: 11, animators: 3, toggles: 12, downloadMB: 36.4, textureMB: 96, pbComponents: 10, pbTransforms: 70, pbColliders: 6, pbChecks: 140, contacts: 10, bones: 190, particleSystems: 2, totalParticles: 900, audio: 3 }),
            mob: mk({ triangles: 24100, skinnedMeshes: 2, basicMeshes: 3, bounds: [0.9, 1.9, 0.7], materials: 5, animators: 1, toggles: 4, downloadMB: 11.2, textureMB: 34, pbComponents: 6, pbTransforms: 40, pbColliders: 6, pbChecks: 70, contacts: 6, bones: 150 }) },
          { id: 's2', label: 'v1.1', date: '2026-11-08', notes: 'Client asked for a tray prop + drink toggles. Android build trimmed to stay under 10 MB.',
            pc: mk({ triangles: 61800, skinnedMeshes: 3, basicMeshes: 11, bounds: [0.9, 1.9, 0.7], materials: 12, animators: 3, toggles: 15, downloadMB: 38.9, textureMB: 101, pbComponents: 10, pbTransforms: 70, pbColliders: 6, pbChecks: 140, contacts: 12, bones: 194, particleSystems: 2, totalParticles: 900, audio: 3 }),
            mob: mk({ triangles: 17800, skinnedMeshes: 2, basicMeshes: 2, bounds: [0.9, 1.9, 0.7], materials: 4, animators: 1, toggles: 4, downloadMB: 8.7, textureMB: 24, pbComponents: 6, pbTransforms: 32, pbColliders: 6, pbChecks: 48, contacts: 6, bones: 150, audio: 1 }) },
        ] },
      { id: 'jimothy', owner: 'a_alex', name: 'Jimothy', desc: 'Become your local Seattle cryptid in this Jimothy avatar, made by Graelyth! Don\'t forget to check out Ball Mode for an alternative way of traveling. Have a wonderful Jimothy Summer!', img: 'assets/jimothy.jpg', source: 'file', favorite: false,
        warnings: ['Sexually Suggestive'], features: { sdk3: true, eyelook: true, visemes: true }, created: '2026-11-25',
        versions: [
          { id: 'j1', label: 'v1.0', date: '2026-11-25', notes: 'Imported from .unitypackage. Ball Mode included. No Android build yet.',
            pc: mk({ triangles: 118400, skinnedMeshes: 5, basicMeshes: 14, bounds: [1.4, 1.6, 1.8], materials: 19, animators: 5, toggles: 27, downloadMB: 72.6, textureMB: 188, pbComponents: 26, pbTransforms: 210, pbColliders: 14, pbChecks: 420, contacts: 20, lights: 1, bones: 356, particleSystems: 6, totalParticles: 3400, meshParticleTris: 1200, particleCollisions: 1, audio: 5, trailRenderers: 2 }), mob: null },
        ] },
      { id: 'emily_bunny', owner: 'a_emily', name: 'Bunny Beginner', desc: 'My first avatar! Learning Blender as I go.', img: '', source: 'file', favorite: true, warnings: [], features: { sdk3: true, eyelook: false, visemes: true }, created: '2026-11-15',
        versions: [{ id: 'e1', label: 'v1.0', date: '2026-11-15', notes: 'First upload.', pc: genStats('emily-bunny', 'pc'), mob: null }] },
      { id: 'jordan_fox', owner: 'a_jordan', name: 'Quest Fox', desc: 'Built for Quest first, then scaled up for PC.', img: '', source: 'id', avatarId: 'avtr_1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', favorite: false, warnings: [], features: { sdk3: true, eyelook: true, visemes: true }, created: '2026-10-05',
        versions: [{ id: 'f1', label: 'v2.0', date: '2026-11-28', notes: 'Shared atlas between PC and Quest builds.', pc: genStats('jordan-fox', 'pc'), mob: genStats('jordan-fox-m', 'mob') }] },
      { id: 'taylor_client', owner: 'a_taylor', name: 'Client Commission #12', desc: 'Work in progress for a client.', img: '', source: 'file', favorite: false, warnings: [], features: { sdk3: true, eyelook: true, visemes: true }, created: '2026-11-20',
        versions: [{ id: 't1', label: 'v0.3', date: '2026-11-20', notes: 'Rough pass for client review.', pc: genStats('taylor-12', 'pc'), mob: null }] },
    ],
    collections: [{ id: 'c1', owner: 'a_alex', name: 'Avatar Collection 1', desc: 'Current projects!', avatarIds: ['alex', 'vrcat', 'skeleton', 'jimothy'] }],
    inbox: [
      { id: 'm3', to: 'a_alex', from: 'System', subject: 'Daily avatar summary: Alex was updated to v1.2', ts: tsOf('2026-11-21', '18:05'), read: false, archived: false,
        body: 'Hello!\n\nAlex was updated to v1.2 today.\n\n• Windows: Good (no change)\n• Android / iOS: Poor → Good\n• Triangle count (Android): 18,400 → 9,600\n\nNice work. Open the avatar to compare versions side by side.', link: '#/avatar/alex' },
      { id: 'm1', to: 'a_alex', from: 'System', subject: 'A new update was posted in documentations.', ts: tsOf('2026-11-18', '10:30'), read: false, archived: false,
        body: 'Hello!\n\nOn 11/18/2026 an update was posted in documentations.', link: '#/doc/wireframe' },
      { id: 'm0', to: 'a_alex', from: 'VRCOE Team', subject: 'Welcome to VRCOE!', ts: tsOf('2026-08-01', '12:00'), read: true, archived: false,
        body: 'Welcome aboard!\n\nStart by creating an avatar from the Projects tab. You can link an avatar ID from your VRChat account, or upload an FBX / .unitypackage file to get an estimate.\n\nNew to performance ranks? The documentation has a beginner-friendly guide.', link: '#/doc/ranks' },
    ],
    docs: SEED_DOCS(),
  });

  const WARNINGS = ['Adult Themes', 'Graphic Violence', 'Sexually Suggestive', 'Excessive Gore', 'Extreme Horror'];

  /* ---------------- State & persistence ---------------- */
  const KEY = 'vrcoe-prototype-v4', OLD_KEY = 'vrcoe-prototype-v3';
  let state = null;
  try { state = JSON.parse(localStorage.getItem(KEY)); } catch (e) { state = null; }
  if (!state || state.v !== 4) state = migrate();
  function migrate() {
    const fresh = SEED();
    let old = null;
    try { old = JSON.parse(localStorage.getItem(OLD_KEY)); } catch (e) { old = null; }
    if (!old || old.v !== 3) return fresh;
    // Carry the previous single-user prototype data over to Alex's account.
    const alex = fresh.accounts.find(a => a.id === 'a_alex');
    const ou = old.user || {};
    Object.assign(alex, { username: ou.username || alex.username, displayName: ou.displayName || alex.displayName, email: ou.email || alex.email, bio: ou.bio ?? alex.bio, vrcLinked: ou.vrcLinked ?? alex.vrcLinked, displayed: ou.displayed || alex.displayed, settings: Object.assign(defSettings(), old.settings || {}) });
    fresh.avatars = (old.avatars || []).map(a => Object.assign({ owner: 'a_alex' }, a)).concat(fresh.avatars.filter(a => a.owner !== 'a_alex'));
    fresh.collections = (old.collections || []).map(c => Object.assign({ owner: 'a_alex' }, c));
    // Old messages only stored a date; keep their creation order inside a day.
    fresh.inbox = (old.inbox || []).map((m, i) => Object.assign({ to: 'a_alex', ts: tsOf(m.date || todayISO()) + i * 60000 }, m));
    fresh.session = old.loggedIn ? 'a_alex' : null;
    return fresh;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable or full */ } }
  save();

  const me = () => state.accounts.find(a => a.id === state.session) || null;
  const isDev = () => me()?.role === 'dev';
  const acct = id => state.accounts.find(a => a.id === id);
  const acctByName = n => state.accounts.find(a => a.username.toLowerCase() === String(n).toLowerCase());
  const getAvatar = id => state.avatars.find(a => a.id === id);
  const mine = a => !!a && a.owner === state.session;
  const myAvatars = () => state.avatars.filter(a => a.owner === state.session);
  const myCollections = () => state.collections.filter(c => c.owner === state.session);
  const myInbox = () => state.inbox.filter(m => m.to === state.session);
  const latest = a => a.versions[a.versions.length - 1];
  const lastDate = a => latest(a).date;
  const byRecent = (x, y) => lastDate(y).localeCompare(lastDate(x));
  const imgOf = id => getAvatar(id)?.img || '';
  /** Can the current viewer see this avatar's performance stats? */
  const statsVisible = a => mine(a) || isDev() || acct(a.owner)?.privacy.showStats !== false;

  function sendMessage(to, from, subject, body, link = '') {
    const m = { id: uid('m'), to, from, subject, body, link, ts: Date.now(), read: false, archived: false };
    state.inbox.push(m); return m;
  }

  /* ---------------- UI helpers ---------------- */
  const app = $('#app');
  let toastTimer;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800); }

  function openModal({ title, body, foot = '', onMount, wide }) {
    const root = $('#modalRoot');
    root.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mTitle" ${wide ? 'style="width:min(860px,100%)"' : ''}>
      <div class="modal-head"><h2 id="mTitle">${title}</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">×</button></div>
      <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
    root.hidden = false;
    const first = root.querySelector('.modal-body input:not([type=checkbox]):not([type=file]), .modal-body textarea, .modal-body select');
    if (first) setTimeout(() => first.focus(), 30);
    if (onMount) onMount(root);
  }
  function closeModal() { const r = $('#modalRoot'); r.hidden = true; r.innerHTML = ''; }

  function fallbackArt(name, cls) {
    const h = hashStr(name || '?') % 360;
    const initials = String(name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
    return `<div class="${cls} fallback" style="background:linear-gradient(135deg,#0D0C24,hsl(${h} 55% 45%))">${esc(initials)}</div>`;
  }
  const thumb = (a, cls = 'thumb') => a.img ? `<img class="${cls}" src="${esc(a.img)}" alt="" loading="lazy">` : fallbackArt(a.name, cls);
  function avatarCard(a, extra = '') {
    const v = latest(a);
    const showRanks = statsVisible(a);
    return `<a class="card ${extra}" href="#/avatar/${a.id}" data-id="${a.id}">
      ${thumb(a)}
      ${showRanks ? `<div class="rank-strip">${rankPill(overall(v.pc, 'pc'), 'PC · ')}${rankPill(overall(v.mob, 'mob'), 'Mobile · ')}</div>` : ''}
      ${a.favorite && mine(a) ? '<span class="fav" aria-label="Favorite">★</span>' : ''}
      <div class="body"><div class="name">${esc(a.name)}</div><div class="desc">${esc(a.desc)}</div></div></a>`;
  }
  function collectionCard(c) {
    const imgs = c.avatarIds.map(getAvatar).filter(Boolean).slice(0, 4);
    const cells = imgs.map(a => a.img ? `<img src="${esc(a.img)}" alt="">` : `<div style="background:hsl(${hashStr(a.name) % 360} 50% 40%)"></div>`).join('');
    return `<a class="card" href="#/collection/${c.id}">
      <div class="thumb mosaic n${imgs.length}">${cells || '<div class="mosaic-empty">Empty</div>'}</div>
      <div class="body"><div class="name">${esc(c.name)}</div><div class="desc">${esc(c.desc || '')} · ${c.avatarIds.length} avatar${c.avatarIds.length === 1 ? '' : 's'}</div></div></a>`;
  }
  function docCard(d) {
    return `<a class="card" href="#/doc/${d.slug}">
      ${d.img ? `<img class="thumb" src="${esc(d.img)}" alt="">` : `<div class="thumb fallback doc-fallback"><span>${esc(d.title)}</span></div>`}
      <div class="body"><div class="name">${esc(d.title)}</div><div class="desc">${esc(d.blurb)}</div></div></a>`;
  }
  const pfpHTML = (u, cls) => { const src = imgOf(u.pfpAvatar); return src ? `<img class="${cls}" src="${esc(src)}" alt="">` : fallbackArt(u.displayName || u.username, cls); };
  const bannerStyle = u => { const src = imgOf(u.bannerAvatar); return src ? `background-image:url('${esc(src)}')` : `background:linear-gradient(135deg,var(--dark),var(--top) 55%,var(--main))`; };
  const searchBox = (id, ph = 'Search…', val = '') => `<label class="search local"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><input type="search" id="${id}" placeholder="${ph}" value="${esc(val)}" aria-label="${ph}"></label>`;
  const matches = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase());
  const unreadCount = () => myInbox().filter(m => !m.read && !m.archived).length;
  const switchBtn = (on, attrs) => `<button class="switch" role="switch" aria-checked="${on}" ${attrs}><span class="knob"></span></button>`;
  const publicCreators = () => state.accounts.filter(a => a.id !== state.session && a.role !== 'dev' && a.privacy.profilePublic && a.privacy.searchable);

  /* ---------------- Views ---------------- */
  const views = {};

  /* ---- Logged-out cards (login / register / forgot share one look) ---- */
  /* A/B test: index.html picks 'a' or 'b' before the app loads (see the script in <head>). */
  const VARIANT = window.VRCOE_VARIANT === 'b' ? 'b' : 'a';
  /** Send a custom event to Microsoft Clarity, if it loaded. */
  const track = name => { try { if (typeof window.clarity === 'function') window.clarity('event', name); } catch (e) { /* analytics is optional */ } };

  /* ---- Measured task: log in, open an avatar, and look at its Lights stat or its overall quality ----
     Completes once per visit (browser tab) when a logged-in visitor on an avatar page:
       • opens the Lights "?" explanation, or
       • rests the pointer on the Lights row/fix item or the Overall Performance Rank panel for TASK_DWELL ms, or
       • scrolls the page and then keeps one of those on screen (60%+) for TASK_DWELL ms.
     Just landing on the page doesn't count, because the quality panel is already on screen on most desktops.
     Time is measured from page load, so it includes logging in. */
  const TASK_KEY = 'vrcoe-task-completed', TASK_DWELL = 1500;
  let taskDone = (() => { try { return sessionStorage.getItem(TASK_KEY) === '1'; } catch (e) { return false; } })();
  let taskObserver = null, taskScrolled = false, taskCleanup = [];
  const taskTimers = new Map(), taskVisible = new Set();
  const timeBucket = ms => { const sec = ms / 1000; return sec < 10 ? '0-10s' : sec < 30 ? '10-30s' : sec < 60 ? '30-60s' : '60s+'; };
  function completeTask(via) {
    if (taskDone || !me() || !location.hash.startsWith('#/avatar/')) return;
    taskDone = true;
    try { sessionStorage.setItem(TASK_KEY, '1'); } catch (e) { /* ignore */ }
    stopTaskWatch();
    try {
      if (typeof window.clarity === 'function') {
        window.clarity('set', 'time_to_complete', timeBucket(performance.now()));
        window.clarity('set', 'completed_via', via);
        window.clarity('event', 'completed');
      }
    } catch (e) { /* analytics is optional */ }
  }
  const startDwell = (key, via) => { if (!taskTimers.has(key)) taskTimers.set(key, setTimeout(() => completeTask(via), TASK_DWELL)); };
  const stopDwell = key => { clearTimeout(taskTimers.get(key)); taskTimers.delete(key); };
  function stopTaskWatch() {
    if (taskObserver) taskObserver.disconnect(); taskObserver = null;
    taskTimers.forEach(clearTimeout); taskTimers.clear(); taskVisible.clear();
    taskCleanup.forEach(f => f()); taskCleanup = [];
  }
  function watchTask() {
    stopTaskWatch();
    if (taskDone || !me()) return;
    taskScrolled = false;
    const els = $$('[data-task]', app);
    if ('IntersectionObserver' in window) {
      taskObserver = new IntersectionObserver(entries => entries.forEach(en => {
        const el = en.target;
        if (en.isIntersecting) { taskVisible.add(el); if (taskScrolled) startDwell(el, el.dataset.task); }
        else { taskVisible.delete(el); stopDwell(el); }
      }), { threshold: 0.6 });
      els.forEach(el => taskObserver.observe(el));
    }
    const startY = window.scrollY;
    const onScroll = () => { if (!taskScrolled && Math.abs(window.scrollY - startY) > 40) { taskScrolled = true; taskVisible.forEach(el => startDwell(el, el.dataset.task)); } };
    window.addEventListener('scroll', onScroll, { passive: true });
    taskCleanup.push(() => window.removeEventListener('scroll', onScroll));
    els.forEach(el => {
      const key = 'hover:' + el.dataset.task;
      const enter = () => startDwell(key, el.dataset.task + '_hover'), leave = () => stopDwell(key);
      el.addEventListener('pointerenter', enter); el.addEventListener('pointerleave', leave);
      taskCleanup.push(() => { el.removeEventListener('pointerenter', enter); el.removeEventListener('pointerleave', leave); });
    });
  }

  views.login = () => VARIANT === 'b' ? `
    <div class="login-wrap ab-b"><div class="ab-split">
      <section class="pitch" aria-labelledby="pitchTitle">
        <h1 id="pitchTitle">Find out if your avatar works on PC, Quest and iPhone.</h1>
        <p>VRCOE turns your avatar's stats into a clear performance rank for every platform, then tells you what to fix first.</p>
        <ul class="pitch-list">
          <li>See your Windows, Android and iOS rank side by side</li>
          <li>Get a “what to fix first” list in plain language</li>
          <li>Compare versions to prove each change helped</li>
        </ul>
        <button class="btn demo-btn" type="button" data-action="demo-login">Try it with a sample avatar</button>
        <div class="pitch-note">No account needed. Opens a sample creator's avatar.</div>
      </section>
      ${loginForm()}
    </div></div>` : `<div class="login-wrap">${loginForm()}</div>`;
  const loginForm = () => `<form class="login-card" id="loginForm" novalidate>
      <h1>Welcome to VRChat Optimization Estimator</h1>
      <div class="login-fields">
        <div class="field"><label for="lUser">Username or Email</label><input class="input" id="lUser" placeholder="Username or Email..." autocomplete="username"></div>
        <div class="field"><label for="lPass">Password</label><input class="input" id="lPass" type="password" placeholder="Password" autocomplete="current-password"></div>
        <div class="field err" id="lErr" role="alert"></div>
      </div>
      <button class="btn" type="submit">Log In</button>
      <div class="or">Or continue with</div>
      <button class="btn" type="button" data-action="vrc-login">VRChat Login</button>
      <div class="login-foot"><a href="#/forgot">Can't log in?</a><a href="#/register">Register</a></div>
      <div class="proto-note">Prototype accounts: <button type="button" class="linkish light" data-action="fill-login" data-u="Alex123_Creator">Alex123_Creator</button> or the developer account <button type="button" class="linkish light" data-action="fill-login" data-u="VRCOE_Dev">VRCOE_Dev</button>. Any password works for these.</div>
    </form>`;

  views.register = () => `
    <div class="login-wrap"><form class="login-card" id="registerForm" novalidate>
      <h1>Create your VRCOE account</h1>
      <div class="login-fields">
        <div class="field"><label for="gUser">Username</label><input class="input" id="gUser" maxlength="24" placeholder="Enter_your_unique_username_here" autocomplete="username"></div>
        <div class="field"><label for="gEmail">Email</label><input class="input" id="gEmail" type="email" placeholder="you@example.com" autocomplete="email"></div>
        <div class="field"><label for="gPass">Password</label><input class="input" id="gPass" type="password" placeholder="At least 8 characters" autocomplete="new-password"></div>
        <div class="field"><label for="gPass2">Confirm password</label><input class="input" id="gPass2" type="password" placeholder="Type it again" autocomplete="new-password"></div>
        <div class="field err" id="gErr" role="alert"></div>
      </div>
      <button class="btn" type="submit">Create Account</button>
      <div class="or">Or continue with</div>
      <button class="btn" type="button" data-action="vrc-login">VRChat Login</button>
      <div class="login-foot center"><span>Already have an account?</span><a href="#/dashboard">Log In</a></div>
    </form></div>`;

  views.forgot = () => `
    <div class="login-wrap"><form class="login-card" id="forgotForm" novalidate>
      <h1>Can't log in?</h1>
      <p class="login-sub">Enter the email on your account and we'll send you a link to reset your password.</p>
      <div class="login-fields">
        <div class="field"><label for="rEmail">Email</label><input class="input" id="rEmail" type="email" placeholder="you@example.com" autocomplete="email"></div>
        <div class="field err" id="rErr" role="alert"></div>
      </div>
      <button class="btn" type="submit">Send Reset Link</button>
      <div class="login-foot center"><a href="#/dashboard">← Back to Log In</a></div>
    </form></div>`;

  views.dashboard = () => {
    const u = me();
    const recent = myAvatars().sort(byRecent).slice(0, 3);
    const docs = [...state.docs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
    const flagged = myAvatars().filter(a => { const v = latest(a); return !v.mob || overall(v.mob, 'mob') >= 3 || overall(v.pc, 'pc') >= 3; });
    const ann = state.announcement && state.dismissed[u.id] !== state.announcement.ts ? state.announcement : null;
    return `<div class="page">
      <h1 class="page-title">Welcome back, ${esc(u.username)}!</h1>
      ${ann ? `<div class="announce"><div><b>Announcement from the VRCOE team</b> <span class="small muted">${whenShort(ann.ts)}</span><div>${esc(ann.text)}</div></div><button class="btn small light" data-action="dismiss-ann">Dismiss</button></div>` : ''}
      ${flagged.length ? `<div class="attention"><b>${flagged.length} avatar${flagged.length > 1 ? 's' : ''} could use attention:</b> ${flagged.map(a => `<a href="#/avatar/${a.id}">${esc(a.name)}</a>`).join(', ')} (Poor or worse, or no Android/iOS build yet).</div>` : ''}
      <h2 class="section-title">Recent Projects</h2>
      ${recent.length ? `<div class="grid">${recent.map(a => avatarCard(a)).join('')}</div>` : `<div class="empty">No projects yet. <a class="btn small" href="#/new">Create your first avatar</a></div>`}
      <h2 class="section-title">Recent Documentation/Updated Blogs</h2>
      <div class="grid">${docs.map(docCard).join('')}</div></div>`;
  };

  let projSort = 'recent';
  views.projects = (q = '') => {
    const f = a => matches(q, a.name, a.desc);
    const cols = myCollections().filter(c => matches(q, c.name, c.desc));
    const recent = myAvatars().filter(f).sort(byRecent).slice(0, 3);
    const worst = a => Math.max(overall(latest(a).pc, 'pc'), overall(latest(a).mob, 'mob') ?? 5);
    const all = myAvatars().filter(f).sort(projSort === 'name' ? (a, b) => a.name.localeCompare(b.name)
      : projSort === 'worst' ? (a, b) => worst(b) - worst(a)
      : projSort === 'fav' ? (a, b) => (b.favorite - a.favorite) || byRecent(a, b) : byRecent);
    return `<div class="page">
      <h1 class="page-title">Welcome back, ${esc(me().username)}!</h1>
      <p class="row" style="margin:14px 0"><a class="btn" href="#/new">Create a new avatar</a> <span>or browse existing avatars below</span></p>
      ${searchBox('projSearch', 'Search avatars and collections…', q)}
      <h2 class="section-title">Avatar Collections <span class="count">${cols.length}</span></h2>
      <div class="grid">${cols.map(collectionCard).join('')}${q ? '' : '<button class="card add-card" data-action="new-collection">+ New collection</button>'}</div>
      ${q || !recent.length ? '' : `<h2 class="section-title">Recent Avatars</h2><div class="grid">${recent.map(a => avatarCard(a)).join('')}</div>`}
      <h2 class="section-title" style="justify-content:space-between">
        <span class="row">All Projects <span class="count">${all.length}</span></span>
        <label class="row small" style="font-weight:600">Sort
          <select class="select" id="projSort" style="width:auto;padding:4px 8px">
            ${[['recent', 'Recently updated'], ['name', 'Name'], ['worst', 'Needs most work'], ['fav', 'Favorites first']].map(([v, l]) => `<option value="${v}" ${projSort === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label></h2>
      ${all.length ? `<div class="grid">${all.map(a => avatarCard(a)).join('')}</div>` : `<div class="empty">${q ? `No avatars match “${esc(q)}”.` : 'No avatars yet.'}</div>`}</div>`;
  };

  views.collection = (id) => {
    const c = state.collections.find(x => x.id === id && x.owner === state.session);
    if (!c) return notFound();
    const list = c.avatarIds.map(getAvatar).filter(Boolean);
    return `<div class="page">
      <div class="crumbs"><a href="#/projects">Projects</a> <span aria-hidden="true">›</span> ${esc(c.name)}</div>
      <p class="row" style="margin:14px 0"><a class="btn" href="#/new">Create a new avatar</a> <span>or browse existing avatars below</span></p>
      ${searchBox('colSearch', 'Search this collection…')}
      <h2 class="section-title" style="justify-content:space-between;flex-wrap:wrap">
        <span>${esc(c.name)} <span class="muted small" style="font-weight:400">${esc(c.desc || '')}</span></span>
        <span class="row"><button class="btn small light" data-action="manage-collection" data-id="${c.id}">Add / remove avatars</button><button class="btn small light" data-action="edit-collection" data-id="${c.id}">Rename</button><button class="btn small danger" data-action="delete-collection" data-id="${c.id}">Delete</button></span></h2>
      <div class="grid" id="colGrid">${list.length ? list.map(a => avatarCard(a)).join('') : '<div class="empty" style="grid-column:1/-1">This collection is empty. Use “Add / remove avatars” to fill it.</div>'}</div></div>`;
  };

  views.newAvatar = () => `<div class="page center-page">
    <div class="kicker">Let's start with a question..</div>
    <h1>How do you want to edit the avatar?</h1>
    <div class="choice-row">
      <a class="choice" href="#/link"><strong>Link Avatar ID</strong>(Currently Logged in as ${esc(me().vrcLinked || me().username)})<br><span class="small">Stats stay in sync with your VRChat uploads</span></a>
      <span class="or-big">or</span>
      <a class="choice" href="#/upload"><strong>Upload avatar mesh or unity file</strong>(FBX, unitypackage)<br><span class="small">Get an estimate before you upload</span></a>
    </div></div>`;

  views.link = () => `<div class="page center-page" style="padding-top:30px">
    <h1 style="margin-bottom:4px">Enter your avatar ID</h1>
    <p style="font-weight:600;margin:0 0 14px">Make sure the avatar ID is uploaded under your connected VRChat account, or VRCOE will be unable to access it!</p>
    <form class="idform" id="linkForm" novalidate>
      <input class="input" id="avId" placeholder="Enter Avatar ID Here..." autocomplete="off" spellcheck="false" style="background:#fff">
      <div class="field err" id="idErr" role="alert" style="margin:6px 0 0"></div>
      <div class="small muted" style="margin:6px 0 12px">Format: avtr_xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx · <button type="button" class="linkish" data-action="example-id">use an example ID</button></div>
      <button class="btn big" type="submit" id="linkBtn">Continue</button>
    </form></div>`;

  const UPLOAD_NOTE = 'Avatar Files are not saved. Data will be read, such as triangle count, basic mesh, lights, and audios. after that the file is removed from our system. <b>(FBX files do not contain full VRChat data! You may not get an accurate estimate!)</b>';
  const dropzoneHTML = (idp = '') => `
      <label class="dropzone" id="${idp}dropzone" tabindex="0">
        <input type="file" id="${idp}fileInput" accept=".fbx,.unitypackage" hidden>
        <span id="${idp}dzText">Drag and drop file or click to open explorer.<br>(FBX, unitypackage)</span>
      </label>
      <div class="row" style="justify-content:center;margin-bottom:12px">
        <span style="font-weight:600">This file is the</span>
        <div class="seg" role="group" aria-label="Build platform">
          <button type="button" data-action="up-plat" data-plat="pc" aria-pressed="true">PC build</button>
          <button type="button" data-action="up-plat" data-plat="mob" aria-pressed="false">Android / iOS build</button>
        </div>
      </div>
      <div class="progress" id="${idp}upProg" hidden><span></span></div>
      <div class="field err" id="${idp}upErr" role="alert"></div>`;
  views.upload = () => `<div class="page center-page" style="padding-top:30px">
    <h1 style="margin-bottom:4px">Upload your avatar file</h1>
    <p style="max-width:560px;margin:0 auto 4px;font-weight:500">${UPLOAD_NOTE}</p>
    <form id="uploadForm">${dropzoneHTML()}<button class="btn big" type="submit" id="upBtn" disabled>Continue</button></form></div>`;

  /* ---- Avatar page ---- */
  let av = { id: null, plat: 'pc', tab: 'history', a: null, b: null, cplat: 'pc' };
  const ICONS = {
    win: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 5.5 10 4.5v7H3zM11 4.4 21 3v8.5H11zM3 12.5h7v7l-7-1zM11 12.5h10V21l-10-1.4z"/></svg>',
    and: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 9h12v8a1 1 0 0 1-1 1h-1v3h-2v-3h-4v3H8v-3H7a1 1 0 0 1-1-1zM4 9h1.5v6H4zM18.5 9H20v6h-1.5zM6.2 8a6 6 0 0 1 11.6 0zM9 5.5a.7.7 0 1 0 0 1.4.7.7 0 0 0 0-1.4m6 0a.7.7 0 1 0 0 1.4.7.7 0 0 0 0-1.4"/></svg>',
    ios: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5a4.3 4.3 0 0 0-3.4-1.8c-1.4-.2-2.8.8-3.5.8s-1.8-.8-3-.8a4.5 4.5 0 0 0-3.8 2.3c-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7 2-1.1 2.8-2.3a9.4 9.4 0 0 0 1.2-2.6 3.9 3.9 0 0 1-2.4-3.7M14.2 5.8A4 4 0 0 0 15.1 3a4.1 4.1 0 0 0-2.7 1.4 3.8 3.8 0 0 0-1 2.7 3.4 3.4 0 0 0 2.8-1.3"/></svg>',
  };
  views.avatar = (id) => {
    const a = getAvatar(id);
    if (!a) return notFound();
    const owner = acct(a.owner), own = mine(a);
    if (!own && !isDev() && !owner?.privacy.profilePublic) return privateNotice();
    if (av.id !== id) av = { id, plat: 'pc', tab: 'history', a: null, b: null, cplat: 'pc' };
    const v = latest(a);
    const pr = overall(v.pc, 'pc'), mr = overall(v.mob, 'mob');
    const stats = av.plat === 'pc' ? v.pc : v.mob;
    const why = (st, plat) => { if (!st) return 'No build recorded yet'; const is = issues(st, plat, 0).filter(x => typeof x.r === 'number'); const worst = is[0]; return worst && worst.r > 0 ? `Limited by ${worst.s.label.toLowerCase()}` : 'All stats within Excellent'; };
    const featureChips = [['sdk3', 'SDK 3.0'], ['eyelook', 'Eyelook'], ['visemes', 'Visemes']]
      .map(([k, l]) => `<span class="chip static ${a.features[k] ? '' : 'off'}" title="${a.features[k] ? 'Enabled' : 'Not set up'}">${l}</span>`).join('');
    const top = issues(stats, av.plat).slice(0, 5);
    const showStats = statsVisible(a);
    const crumbs = own ? `<a href="#/projects">Projects</a> <span aria-hidden="true">›</span> ${esc(a.name)}`
      : `<a href="#/u/${esc(owner.username)}">@${esc(owner.username)}</a> <span aria-hidden="true">›</span> ${esc(a.name)}`;

    return `<div class="page">
      <div class="crumbs">${crumbs}</div>
      ${!own && isDev() && !owner?.privacy.showStats ? '<div class="dev-note">Developer view: this creator hides performance stats from other users.</div>' : ''}
      <div class="avatar-top">
        <section class="panel avatar-hero">
          <div class="img-wrap">${a.img ? `<img src="${esc(a.img)}" alt="${esc(a.name)} avatar preview">` : fallbackArt(a.name, 'hero-fallback')}
            ${own ? `<button class="star-btn ${a.favorite ? 'on' : ''}" data-action="fav" aria-pressed="${a.favorite}" aria-label="Favorite"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9z" stroke-linejoin="round"/></svg></button>` : ''}</div>
          <div class="caption"><h1>${esc(a.name)}</h1>
            <div class="source">${own ? (a.source === 'id' ? `Linked · ${esc(a.avatarId)}` : 'From file upload') : `By @${esc(owner.username)}`} · ${esc(v.label)} · updated ${shortDate(v.date)}</div>
            ${own ? `<div class="row" style="justify-content:center;margin-top:10px">
              ${a.source === 'id' ? `<button class="btn light small" data-action="sync">Sync from VRChat</button>` : ''}
              <button class="btn light small" data-action="record">${a.source === 'file' ? 'Upload / record changes' : 'Record changes'}</button>
              <button class="btn light small" data-action="edit-avatar">Edit details</button></div>` : ''}</div>
        </section>
        <div class="stack">
          <section class="panel"><h2>Full Avatar Description</h2><div class="desc-text">${esc(a.desc) || '<span class="muted">No description yet.</span>'}</div></section>
          <section class="panel"><div class="panel-head"><h2>Selected Content Warnings</h2><button class="info-btn" data-tip="Content warnings tell VRChat users what your avatar contains so they can choose to hide it.${own ? ' Change them in Edit details.' : ''}" aria-label="About content warnings">i</button></div>
            ${a.warnings.length ? `<div class="chips">${a.warnings.map(w => `<span class="chip static warn">${esc(w)}</span>`).join('')}</div>` : '<div class="muted-light">No content warnings selected.</div>'}
            ${own ? '<button class="linkish light small" data-action="edit-avatar" style="margin-top:10px">Change in Edit details</button>' : ''}</section>
        </div>
      </div>

      ${!showStats ? `<section class="panel perf"><h2>Performances</h2><div class="all-good">@${esc(owner.username)} keeps performance stats private.</div></section>` : `
      <section class="panel perf"><h2 style="margin-left:2%">Performances</h2>
        <div class="perf-inner">
          <div class="panel inner" data-task="quality"><h3>Overall Performance Rank/Features</h3>
            <div class="platform-ranks">
              <div class="plat"><span class="pname">${ICONS.win} Windows</span>${rankPill(pr)}<span class="why">${why(v.pc, 'pc')}</span></div>
              <div class="plat"><span class="pname">${ICONS.and} Android</span>${rankPill(mr)}<span class="why">${why(v.mob, 'mob')}</span></div>
              <div class="plat"><span class="pname">${ICONS.ios} iOS</span>${rankPill(mr)}<span class="why">${v.mob ? 'Uses the same mobile limits as Android' : 'No build recorded yet'}</span></div>
            </div>
            <div class="chips" style="margin:14px 0 10px">${featureChips}</div>
            <div class="note">${a.source === 'id' ? 'This avatar was uploaded with avatar ID, it\'ll update with VRChat uploads' : 'This avatar was uploaded with file uploads, it\'ll update with new uploads.'}</div>
            ${v.partial ? '<div class="note" style="color:var(--verypoor);font-weight:600">This version was read from an FBX file, which doesn\'t contain full VRChat data. Some stats are estimates or missing.</div>' : ''}
          </div>

          <div class="panel inner">
            <div class="panel-head" style="flex-wrap:wrap"><h3>What to fix first</h3>${platSeg('plat', av.plat)}</div>
            ${!stats ? noBuild(own) : top.length ? `<ol class="priority-list">${top.map((x, i) => `<li ${x.s.k === 'lights' ? 'data-task="lights"' : ''}><span class="num">${i + 1}</span><span><b>${x.s.label}</b>: ${statValue(x.s, x.v)} <span class="muted">/ ${limitText(x.s, av.plat)}</span><br><span class="tip">${x.r === 'strip' ? 'Not supported here, so it will be removed from this build.' : esc(x.s.fix || '')}</span></span>${x.r === 'strip' ? '<span class="rank na">Removed</span>' : rankPill(x.r)}</li>`).join('')}</ol>`
              : `<div class="all-good">Every stat is Good or better on ${av.plat === 'pc' ? 'PC' : 'Android/iOS'}. Nice work!</div>`}
          </div>

          <div class="panel inner"><div class="panel-head" style="flex-wrap:wrap"><h3>Performance Breakdown</h3>${platSeg('plat', av.plat)}</div>
            ${!stats ? noBuild(own) : `<div class="small muted" style="margin-bottom:8px">Value / ${av.plat === 'pc' ? 'PC' : 'Android & iOS'} “Poor” limit. Hover or tap <b>?</b> for an explanation.</div>
            <div class="breakdown">${RANKED.map(s => statRow(s, stats[s.k], av.plat)).join('')}</div>
            <div class="extra-stats">${INFO_STATS.map(s => `<span class="extra"><b>${s.label}:</b> ${statValue(s, stats[s.k])} <button class="q" data-tip="<b>${esc(s.label)}</b><br>${esc(s.tip)}" aria-label="What is ${esc(s.label)}?">?</button></span>`).join('')}<span class="muted small">Not part of VRChat's rank, shown for reference.</span></div>`}
          </div>

          <div class="panel inner" id="history">
            <div class="tabs-row" role="tablist">
              ${[['history', 'Version history'], ['versions', 'Compare versions'], ['platforms', 'Compare platforms']].map(([k, l]) => `<button role="tab" data-action="tab" data-tab="${k}" aria-selected="${av.tab === k}">${l}</button>`).join('')}
            </div>
            ${av.tab === 'history' ? historyView(a, own) : av.tab === 'versions' ? compareVersions(a) : comparePlatforms(a, own)}
          </div>
        </div>
      </section>`}</div>`;
  };
  const platSeg = (action, cur) => `<div class="seg" role="group" aria-label="Platform"><button data-action="${action}" data-plat="pc" aria-pressed="${cur === 'pc'}">PC</button><button data-action="${action}" data-plat="mob" aria-pressed="${cur === 'mob'}">Android / iOS</button></div>`;
  const noBuild = own => `<div class="all-good">No Android/iOS build recorded for this avatar yet.${own ? ' <button class="btn small" data-action="record" data-plat="mob" style="margin-left:6px">Add mobile stats</button>' : ''}</div>`;

  function statRow(s, v, plat) {
    const r = rankOf(s, v, plat);
    const ratio = Math.min(ratioOf(s, v, plat), 1);
    const color = r === 'strip' ? '#8a86a8' : r === -1 ? 'transparent' : `var(--${RANK_CLS[r]})`;
    const flag = r === 'strip' || r >= 3;
    const lt = limitText(s, plat);
    return `<div class="stat ${s.key ? 'key' : ''} ${flag ? 'flag' : ''} ${r === 4 ? 'vp' : ''}" ${s.k === 'lights' ? 'data-task="lights"' : ''}>
      <span class="label">${s.label} <button class="q" data-tip="<b>${esc(s.label)}</b><br>${esc(s.tip)}${s.fix ? `<br><br><b>Tip:</b> ${esc(s.fix)}` : ''}" aria-label="What is ${esc(s.label)}?">?</button></span>
      <span class="val"><b>${statValue(s, v)}</b>${lt ? ` <span class="lim">/ ${lt}</span>` : ''} ${r === 'strip' ? '<span class="rank na" title="Removed on Android/iOS">Removed</span>' : typeof r === 'number' && r >= 0 ? rankBadge(r) : ''}</span>
      <span class="bar"><span style="width:${Math.max(ratio * 100, v ? 3 : 0)}%;background:${color}"></span></span></div>`;
  }

  function historyView(a, own) {
    const vs = [...a.versions].reverse();
    return `<div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="muted small">${a.versions.length} version${a.versions.length > 1 ? 's' : ''} recorded</span>${own ? '<button class="btn small" data-action="record">+ Record new version</button>' : ''}</div>
      <div class="versions">${vs.map((v, i) => `<div class="ver ${i === 0 ? 'current' : ''}">
        <div class="vh">${esc(v.label)} ${i === 0 ? '<span class="rank good">Current</span>' : ''} <span class="vdate">${longDate(v.date)}</span>
          <span class="row" style="gap:4px">${rankPill(overall(v.pc, 'pc'), 'PC · ')}${rankPill(overall(v.mob, 'mob'), 'Mobile · ')}</span></div>
        <div class="vnotes">${esc(v.notes)}</div>
        ${i < vs.length - 1 ? `<button class="linkish small" data-action="cmp-prev" data-v="${v.id}">Compare with ${esc(vs[i + 1].label)} →</button>` : ''}
        ${own && a.versions.length > 1 ? `<button class="linkish small danger-link" data-action="del-version" data-v="${v.id}">Delete</button>` : ''}
      </div>`).join('')}</div>`;
  }

  function deltaCell(s, va, vb) {
    if (va === undefined || vb === undefined) return '<td class="delta same">–</td>';
    if (s.type === 'bounds') { const d = Math.max(...vb) - Math.max(...va); return `<td class="delta ${d < 0 ? 'better' : d > 0 ? 'worse' : 'same'}">${d === 0 ? '–' : (d > 0 ? '+' : '') + fmt(d) + ' m'}</td>`; }
    const d = Number(vb) - Number(va);
    if (!d) return '<td class="delta same">–</td>';
    const pct = Number(va) ? ` (${d > 0 ? '+' : ''}${Math.round(d / Number(va) * 100)}%)` : '';
    const better = s.info ? 'same' : d < 0 ? 'better' : 'worse';
    return `<td class="delta ${better}">${d > 0 ? '+' : ''}${s.type === 'bool' ? (d > 0 ? 'on' : 'off') : fmt(d)}${s.type === 'bool' ? '' : pct}</td>`;
  }
  /** A comparison cell that turns red when the value is Very Poor (orange when Poor). */
  function valCell(s, v, plat) {
    const r = rankOf(s, v, plat);
    const cls = r === 4 ? 'cell-vp' : r === 3 ? 'cell-p' : '';
    return `<td class="${cls}">${statValue(s, v)}${r === 4 ? ' <span class="rank verypoor">Very Poor</span>' : r === 3 ? ' <span class="rank poor">Poor</span>' : ''}</td>`;
  }

  function compareVersions(a) {
    if (a.versions.length < 2) return `<div class="all-good">Only one version so far. Record a new version after your next change to compare before and after.</div>`;
    const ids = a.versions.map(v => v.id);
    if (!ids.includes(av.a)) av.a = ids[ids.length - 2];
    if (!ids.includes(av.b)) av.b = ids[ids.length - 1];
    const A = a.versions.find(v => v.id === av.a), B = a.versions.find(v => v.id === av.b);
    const p = av.cplat, sa = A[p], sb = B[p];
    const opts = sel => a.versions.map(v => `<option value="${v.id}" ${v.id === sel ? 'selected' : ''}>${esc(v.label)} · ${shortDate(v.date)}</option>`).join('');
    let body;
    if (!sa || !sb) body = `<div class="all-good">${!sa ? esc(A.label) : esc(B.label)} has no ${p === 'pc' ? 'PC' : 'Android/iOS'} stats recorded.</div>`;
    else {
      const ra = overall(sa, p), rb = overall(sb, p);
      const improved = RANKED.filter(s => s.type !== 'bounds' && Number(sb[s.k]) < Number(sa[s.k])).length;
      const worsened = RANKED.filter(s => s.type !== 'bounds' && Number(sb[s.k]) > Number(sa[s.k])).length;
      const culprits = RANKED.filter(s => rankOf(s, sb[s.k], p) === 4);
      body = `<p class="small" style="margin:0 0 8px">Overall: ${rankPill(ra)} → ${rankPill(rb)} · <span class="delta better">${improved} improved</span> · <span class="delta worse">${worsened} got worse</span></p>
      ${culprits.length ? `<div class="culprits"><b>Why ${esc(B.label)} is Very Poor:</b> ${culprits.map(s => esc(s.label)).join(', ')}. These rows are marked in red below.</div>` : ''}
      <div style="overflow:auto"><table class="cmp"><thead><tr><th>Stat</th><th>${esc(A.label)}</th><th>${esc(B.label)}</th><th>Change</th></tr></thead><tbody>
      ${STATS.map(s => `<tr class="${!s.info && rankOf(s, sb[s.k], p) === 4 ? 'row-vp' : ''}"><td>${s.label}</td>${valCell(s, sa[s.k], p)}${valCell(s, sb[s.k], p)}${deltaCell(s, sa[s.k], sb[s.k])}</tr>`).join('')}</tbody></table></div>`;
    }
    return `<div class="compare-ctrl"><label class="small" for="cmpA"><b>Before</b></label><select class="select" id="cmpA">${opts(av.a)}</select>
      <label class="small" for="cmpB"><b>After</b></label><select class="select" id="cmpB">${opts(av.b)}</select>${platSeg('cplat', av.cplat)}</div>${body}`;
  }

  function comparePlatforms(a, own) {
    const v = latest(a);
    if (!v.mob) return `<div class="all-good">No Android/iOS build recorded for ${esc(v.label)}.${own ? ' Add mobile stats to compare them against PC. <button class="btn small" data-action="record" data-plat="mob" style="margin-left:6px">Add mobile stats</button>' : ''}</div>`;
    const todo = issues(v.mob, 'mob', 2);
    return `<p class="small" style="margin:0 0 8px">${esc(v.label)} · Windows ${rankPill(overall(v.pc, 'pc'))} vs Android/iOS ${rankPill(overall(v.mob, 'mob'))}</p>
      <div style="overflow:auto"><table class="cmp"><thead><tr><th>Stat</th><th>PC build</th><th>Android/iOS build</th><th>Mobile limit (Poor)</th><th>Mobile status</th></tr></thead><tbody>
      ${STATS.map(s => { const r = rankOf(s, v.mob[s.k], 'mob'); return `<tr class="${r === 4 ? 'row-vp' : ''}"><td>${s.label}</td><td>${statValue(s, v.pc[s.k])}</td><td>${statValue(s, v.mob[s.k])}</td><td>${limitText(s, 'mob') || '–'}</td><td>${r === 'strip' ? '<span class="rank na">Removed</span>' : r === -1 ? '–' : rankPill(r)}</td></tr>`; }).join('')}
      </tbody></table></div>
      <h4 style="margin:14px 0 6px">To reach Good on Android/iOS</h4>
      ${todo.length ? `<ul class="small" style="margin:0;padding-left:18px">${todo.map(x => `<li><b>${x.s.label}</b>: ${x.r === 'strip' ? 'remove it (unsupported on mobile)' : `bring ${statValue(x.s, x.v)} down to ${x.s.type === 'bounds' ? `(${x.s.mob[1].join(', ')})` : fmt(x.s.mob[1]) + (x.s.unit ? ' ' + x.s.unit : '')} or less`}</li>`).join('')}</ul>` : '<div class="all-good">This build already meets Good on every mobile stat.</div>'}
      ${own ? '<div class="row" style="margin-top:12px"><button class="btn small" data-action="save-comparison">Save comparison to inbox</button></div>' : ''}`;
  }

  /* ---- Inbox ---- */
  let showArchived = false;
  const MAIL_ICON = '<svg viewBox="0 0 48 36"><rect x="2" y="2" width="44" height="32" rx="3"/><path d="m3 4 21 16L45 4"/></svg>';
  views.inbox = () => {
    const list = myInbox().filter(m => !!m.archived === showArchived).sort((a, b) => b.ts - a.ts);
    return `<div class="page narrow">
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><h1 class="page-title" style="margin:0">Inbox</h1>
        <div class="seg"><button data-action="inbox-filter" data-a="0" aria-pressed="${!showArchived}">Inbox</button><button data-action="inbox-filter" data-a="1" aria-pressed="${showArchived}">Archived</button></div></div>
      <div class="panel inbox-panel">${list.length ? list.map(m => `<button class="msg ${m.read ? 'read' : 'unread'}" data-action="open-msg" data-id="${m.id}">${MAIL_ICON}<span><span class="from">${esc(m.from)}</span><br><span class="small">${esc(m.subject)}</span></span><span class="date" title="${whenLong(m.ts)}">${whenShort(m.ts)}</span></button>`).join('')
        : `<div class="empty" style="color:var(--light)">${showArchived ? 'No archived messages.' : 'You\'re all caught up!'}</div>`}</div></div>`;
  };
  views.message = (id) => {
    const m = myInbox().find(x => x.id === id);
    if (!m) return notFound();
    if (!m.read) { m.read = true; save(); }
    return `<div class="page narrow"><div class="panel msg-detail">
      <div class="row"><a class="btn" href="#/inbox">Back</a><button class="btn" data-action="mark-unread" data-id="${m.id}">Mark as Unread</button><button class="btn" data-action="archive" data-id="${m.id}">${m.archived ? 'Unarchive' : 'Archive'}</button></div>
      <article class="paper">
        <h1>${esc(m.subject)}</h1><div class="paper-meta">${whenLong(m.ts)} · from ${esc(m.from)}</div>
        <div class="paper-body">${esc(m.body)}</div>
      </article>
      ${m.link ? `<a class="btn dark" href="${esc(m.link)}">Open →</a>` : ''}</div></div>`;
  };

  /* ---- Profiles ---- */
  views.profile = (edit) => {
    const u = me();
    const shown = u.displayed.map(getAvatar).filter(Boolean);
    const priv = !u.privacy.profilePublic;
    return `<div class="page narrow">
      ${priv ? '<div class="dev-note">Your profile is private, so only you can see it. <a href="#/settings">Change in Settings → Privacy</a></div>' : ''}
      <section class="panel profile-card ${edit ? 'editing' : ''}">
        <div class="banner" style="${bannerStyle(u)}">${edit ? '<button class="img-edit" data-action="pick-banner">Change banner</button>' : ''}</div>
        <div class="profile-head">
          <div class="pfp-wrap">${pfpHTML(u, 'pfp')}${edit ? '<button class="img-edit round" data-action="pick-pfp" aria-label="Change profile picture">Change</button>' : ''}</div>
          ${edit ? '' : `<div class="pname-block"><div class="disp">${esc(u.displayName)}${u.role === 'dev' ? ' <span class="rank dev">Developer</span>' : ''}</div><div class="handle">@${esc(u.username)}</div><div class="bio">${esc(u.bio)}</div></div>`}
        </div>
        ${edit ? `<div class="edit-form">
            <div class="field"><label for="pDisp">Display name</label><input class="input" id="pDisp" value="${esc(u.displayName)}" maxlength="32"></div>
            <div class="field"><label for="pUser">Username</label><div class="at-input"><span>@</span><input class="input" id="pUser" value="${esc(u.username)}" maxlength="24"></div></div>
            <div class="field"><label for="pBio">Description</label><textarea class="textarea" id="pBio" maxlength="200">${esc(u.bio)}</textarea></div>
            <p class="small edit-hint">Profile picture and banner use one of your avatars. Click “Change” on either to pick one.</p>
          </div>` : ''}
        <div class="profile-actions">${edit ? '<a class="btn ghost-light big" href="#/profile">Cancel</a><button class="btn big" data-action="save-profile">Save &amp; Back</button>' : '<a class="btn big" href="#/profile/edit">Edit Profile</a>'}</div>
      </section>
      <section class="panel displayed" style="margin-top:16px"><h2>Displayed Avatars</h2>
        ${!u.privacy.showAvatars && !edit ? '<div class="small" style="color:var(--light);margin-bottom:8px">Hidden from visitors (Settings → Privacy). Only you can see this list.</div>' : ''}
        <div class="grid" style="max-width:640px;margin:0 auto">${shown.map(a => edit ? `<button class="card removable" data-action="undisplay" data-id="${a.id}" aria-label="Remove ${esc(a.name)} from profile">${thumb(a)}<div class="body"><div class="name">${esc(a.name)}</div><div class="desc">${esc(a.desc)}</div></div></button>` : avatarCard(a)).join('')}</div>
        ${edit ? '<div style="text-align:center;margin-top:12px;color:var(--light)"><button class="plus-btn" data-action="add-display" aria-label="Add avatar to profile">+</button><div class="small" style="font-weight:600">Click on an avatar to remove it, click the + button to add one.</div></div>' : ''}
        ${!shown.length && !edit ? '<div class="empty" style="color:var(--light)">No avatars displayed yet.</div>' : ''}
      </section></div>`;
  };

  views.user = (name) => {
    const u = acctByName(name);
    if (!u) return notFound();
    if (u.id === state.session) { location.replace('#/profile'); return ''; }
    if (!u.privacy.profilePublic && !isDev()) return privateNotice();
    const shown = u.displayed.map(getAvatar).filter(a => a && a.owner === u.id);
    const canSeeAvatars = u.privacy.showAvatars || isDev();
    return `<div class="page narrow">
      ${isDev() && (!u.privacy.profilePublic || !u.privacy.showAvatars) ? '<div class="dev-note">Developer view: this profile is hidden from regular users in part or in full.</div>' : ''}
      <section class="panel profile-card">
        <div class="banner" style="${bannerStyle(u)}"></div>
        <div class="profile-head"><div class="pfp-wrap">${pfpHTML(u, 'pfp')}</div>
          <div class="pname-block"><div class="disp">${esc(u.displayName)}${u.role === 'dev' ? ' <span class="rank dev">Developer</span>' : ''}</div><div class="handle">@${esc(u.username)}</div><div class="bio">${esc(u.bio)}</div></div></div>
        ${isDev() ? `<div class="profile-actions"><button class="btn" data-action="dev-msg-user" data-id="${u.id}">Send message</button></div>` : ''}
      </section>
      <section class="panel displayed" style="margin-top:16px"><h2>Displayed Avatars</h2>
        ${!canSeeAvatars ? '<div class="empty" style="color:var(--light)">This creator keeps their avatars private.</div>'
          : shown.length ? `<div class="grid" style="max-width:640px;margin:0 auto">${shown.map(a => avatarCard(a)).join('')}</div>` : '<div class="empty" style="color:var(--light)">No avatars displayed yet.</div>'}
      </section></div>`;
  };
  const privateNotice = () => `<div class="page center-page"><h1>This profile is private</h1><p>The creator has chosen to hide their profile and avatars.</p><a class="btn" href="#/dashboard">Go home</a></div>`;

  /* ---- Settings ---- */
  const openSecs = { account: true, security: true, privacy: true, prefs: true, data: false };
  views.settings = () => {
    const u = me(), s = u.settings, p = u.privacy;
    const mask = e => e.replace(/^(.{3}).*(\.[a-z]+)$/i, (m, a, b) => a + '*'.repeat(14) + b);
    const tog = (k, label, desc = '', group = 'settings') => { const on = (group === 'settings' ? s : p)[k];
      return `<div class="set-item switch-row"><div><div class="k">${label}</div>${desc ? `<div class="v">${desc}</div>` : ''}</div><div class="switch-wrap">${switchBtn(on, `data-action="toggle-set" data-g="${group}" data-k="${k}" aria-label="${esc(label)}"`)}<span class="state">${on ? 'On' : 'Off'}</span></div></div>`; };
    const sec = (id, title, body) => `<section class="panel settings-sec ${openSecs[id] ? '' : 'closed'}"><button class="sec-head" data-action="sec" data-id="${id}" aria-expanded="${openSecs[id]}"><span>${title}</span><span class="tri" aria-hidden="true"></span></button><div class="sec-body">${body}</div></section>`;
    return `<div class="page narrow">
      ${sec('account', 'Account Info', `
        <div class="set-item"><div class="k">Account Username</div><div class="v">${esc(u.username)}</div></div>
        <div class="set-item"><div class="k">Account Password</div><div class="v">***********</div><button class="btn small light" data-action="reset-pass">Request Reset</button></div>
        <div class="set-item"><div class="k">Account Email</div><div class="v">${esc(mask(u.email))}</div><button class="btn small light" data-action="change-email">Change Email</button></div>
        <div class="set-item"><div class="k">Linked VRChat Account</div><div class="v">${esc(u.vrcLinked || 'Not linked')}</div><button class="btn small light" data-action="vrc-link">${u.vrcLinked ? 'Unlink' : 'Link account'}</button></div>
        <div class="set-item"><div class="k">Log Out</div><button class="btn small danger" data-action="logout">Log Out</button></div>`)}
      ${sec('security', 'Security', tog('twoFA', 'Two-Factor Authentication', 'Ask for a code from your authenticator app when you log in.') + tog('emailCritical', 'Send email for critical changes', 'Email changes, deleted versions and deleted avatars also go to your email.'))}
      ${sec('privacy', 'Privacy', tog('profilePublic', 'Public profile', 'When off, other creators see “This profile is private” instead of your profile and avatars.', 'privacy')
        + tog('showAvatars', 'Show my displayed avatars', 'Let visitors see the avatars you picked for your profile.', 'privacy')
        + tog('showStats', 'Show performance stats to others', 'When off, visitors see your avatars\' pictures and descriptions, but not ranks or stats.', 'privacy')
        + tog('searchable', 'Appear in creator search', 'Let other people find your profile from the search bar.', 'privacy'))}
      ${sec('prefs', 'Preferences', tog('docNotifs', 'Receive Inbox Notifications For Documentation Changes') + tog('avatarNotifs', 'Receive Inbox Notifications for Avatar Changes (Daily summarizing)'))}
      ${sec('data', 'Prototype data', `<div class="set-item"><div class="k">Reset demo data</div><div class="v">Restores every sample account, avatar, message and doc.</div><button class="btn small danger" data-action="reset-demo">Reset</button></div>`)}
    </div>`;
  };

  /* ---- Docs ---- */
  views.docs = (q = '') => {
    const list = state.docs.filter(d => matches(q, d.title, d.blurb, d.body));
    const recent = [...state.docs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1);
    return `<div class="page"><div class="row" style="justify-content:space-between"><h1 class="page-title">Create with VRCOE</h1>${isDev() ? '<button class="btn" data-action="doc-new">+ New doc</button>' : ''}</div>
      <p class="subtitle">Learn with documentation and resources for all creators.</p>
      ${searchBox('docSearch', 'Search documentation…', q)}
      ${q || !recent.length ? '' : `<h2 class="section-title">Recently Updated</h2><div class="grid">${recent.map(docCard).join('')}</div>`}
      <h2 class="section-title">All Documentation <span class="count">${list.length}</span></h2>
      ${list.length ? `<div class="grid">${list.map(docCard).join('')}</div>` : `<div class="empty">No docs match “${esc(q)}”.</div>`}</div>`;
  };
  views.doc = (slug) => {
    const d = state.docs.find(x => x.slug === slug);
    if (!d) return notFound();
    return `<div class="page" style="max-width:none">
      <div class="doc-hero ${d.img ? '' : 'plain'}" ${d.img ? `style="background-image:url('${esc(d.img)}')"` : ''}><div class="inner"><h1>${esc(d.title)}</h1><p>${esc(d.hero)}</p></div></div>
      <article class="doc-body"><div class="doc-meta">Updated ${longDate(d.date)}${isDev() ? ` · <button class="linkish" data-action="doc-edit" data-slug="${esc(d.slug)}">Edit this page</button>` : ''}</div>${md(d.body)}<a class="back-link" href="#/docs">← All documentation</a></article></div>`;
  };

  views.about = () => `<div class="page">
    <img class="about-logo" src="assets/logo.png" alt="VRCOE logo">
    <section class="panel about-panel"><h1>VRChat Optimization Estimator</h1>
      <p>VRChat Optimization Estimator (VRCOE) is designed to help avatar creators improve their workflow, understand performance requirements, and develop better optimization practices. By providing accessible performance tracking and organizational tools, VRCOE helps creators make informed decisions about their avatars while developing skills that can benefit them across a variety of creative fields, including 3D modeling, game development, and commissioned artwork.</p>
      <p>VRCOE allows users to create and manage individual avatar profiles, record important performance statistics, track optimization changes between versions, and access helpful documentation. By presenting technical information in an organized and easy-to-understand interface, the application aims to make avatar optimization more approachable for beginners while providing useful tools for experienced creators.</p>
      <p>With an emphasis on usability, organization, and a consistent purple visual identity, VRCOE strives to make the optimization process more accessible, efficient, and rewarding for the VRChat creator community.</p>
      <div class="palette">${[['Light', '#F6F0FE'], ['Dark', '#0D0C24'], ['Main', '#7C6DE0'], ['Accent', '#C3B2FD']].map(([n, c]) => `<span class="swatch"><i style="background:${c}"></i>${n} ${c}</span>`).join('')}</div>
    </section></div>`;

  /* ---- Search ---- */
  const SCOPES = [['all', 'All'], ['avatars', 'Avatars'], ['collections', 'Collections'], ['docs', 'Docs'], ['creators', 'Creators']];
  function searchAll(q) {
    return {
      avatars: state.session ? myAvatars().filter(a => matches(q, a.name, a.desc, a.avatarId || '')) : [],
      collections: state.session ? myCollections().filter(c => matches(q, c.name, c.desc)) : [],
      docs: state.docs.filter(d => matches(q, d.title, d.blurb, d.body)),
      creators: state.session ? publicCreators().filter(u => matches(q, u.username, u.displayName)) : [],
    };
  }
  views.search = (q = '', scope = 'all') => {
    const r = searchAll(q);
    const want = k => scope === 'all' || scope === k;
    const total = Object.entries(r).reduce((n, [k, v]) => n + (want(k) ? v.length : 0), 0);
    const creatorCard = u => `<a class="card creator" href="#/u/${esc(u.username)}">${pfpHTML(u, 'thumb')}<div class="body"><div class="name">${esc(u.displayName)}</div><div class="desc">@${esc(u.username)}</div></div></a>`;
    return `<div class="page"><h1 class="page-title">Search results for “${esc(q)}”</h1>
      <div class="row" style="margin:6px 0 4px">${SCOPES.map(([k, l]) => `<a class="filter-chip ${scope === k ? 'on' : ''}" href="#/search/${encodeURIComponent(q)}/${k}">${l} <span>${k === 'all' ? Object.values(r).reduce((n, v) => n + v.length, 0) : r[k].length}</span></a>`).join('')}</div>
      <p class="subtitle">${total} result${total === 1 ? '' : 's'}</p>
      ${want('avatars') && r.avatars.length ? `<h2 class="section-title">Avatars</h2><div class="grid">${r.avatars.map(a => avatarCard(a)).join('')}</div>` : ''}
      ${want('collections') && r.collections.length ? `<h2 class="section-title">Collections</h2><div class="grid">${r.collections.map(collectionCard).join('')}</div>` : ''}
      ${want('docs') && r.docs.length ? `<h2 class="section-title">Documentation</h2><div class="grid">${r.docs.map(docCard).join('')}</div>` : ''}
      ${want('creators') && r.creators.length ? `<h2 class="section-title">Creators</h2><div class="grid">${r.creators.map(creatorCard).join('')}</div>` : ''}
      ${!total ? '<div class="empty">Nothing found. Try an avatar name, a collection, a creator, or a topic like “quest”.</div>' : ''}</div>`;
  };

  /* ---- Developer console ---- */
  let devTab = 'messages';
  views.dev = () => {
    if (!isDev()) return `<div class="page center-page"><h1>Developers only</h1><p>Log in with the developer account to use this page.</p><a class="btn" href="#/dashboard">Go home</a></div>`;
    const users = state.accounts.filter(a => a.role !== 'dev');
    const sent = state.inbox.filter(m => m.batch).reduce((acc, m) => { (acc[m.batch] = acc[m.batch] || { ...m, count: 0 }).count++; return acc; }, {});
    const batches = Object.values(sent).sort((a, b) => b.ts - a.ts);
    const totalVersions = state.avatars.reduce((n, a) => n + a.versions.length, 0);
    const dist = [0, 0, 0, 0, 0]; state.avatars.forEach(a => dist[overall(latest(a).pc, 'pc')]++);
    const tabs = [['messages', 'Messages'], ['docs', 'Documentation'], ['accounts', 'Accounts'], ['announce', 'Announcement'], ['stats', 'Platform stats']];
    let body = '';
    if (devTab === 'messages') body = `
      <form id="devMsgForm" class="panel inner dev-form" novalidate>
        <h3>Send a message</h3>
        <div class="field"><label for="dTo">To</label><select class="select" id="dTo"><option value="all">All accounts (${users.length})</option>${users.map(u => `<option value="${u.id}">@${esc(u.username)}</option>`).join('')}</select></div>
        <div class="field"><label for="dSubj">Subject</label><input class="input" id="dSubj" maxlength="120" placeholder="e.g. Scheduled maintenance this Friday"></div>
        <div class="field"><label for="dBody">Message</label><textarea class="textarea" id="dBody" maxlength="2000"></textarea></div>
        <div class="field"><label for="dLink">Link (optional)</label><select class="select" id="dLink"><option value="">No link</option><option value="#/docs">Documentation</option>${state.docs.map(d => `<option value="#/doc/${esc(d.slug)}">Doc: ${esc(d.title)}</option>`).join('')}<option value="#/settings">Settings</option></select></div>
        <div class="field err" id="dErr" role="alert"></div>
        <button class="btn" type="submit">Send message</button>
      </form>
      <div class="panel inner"><h3>Sent from the developer account</h3>
        ${batches.length ? `<table class="cmp"><thead><tr><th>Subject</th><th>Recipients</th><th>Sent</th></tr></thead><tbody>${batches.map(b => `<tr><td>${esc(b.subject)}</td><td>${b.count}</td><td>${whenShort(b.ts)}</td></tr>`).join('')}</tbody></table>` : '<div class="all-good">Nothing sent yet.</div>'}</div>`;
    if (devTab === 'docs') body = `<div class="panel inner"><div class="panel-head"><h3>Documentation pages</h3><button class="btn small" data-action="doc-new">+ New doc</button></div>
      <table class="cmp"><thead><tr><th>Title</th><th>Updated</th><th>Actions</th></tr></thead><tbody>
      ${state.docs.map(d => `<tr><td><a href="#/doc/${esc(d.slug)}">${esc(d.title)}</a></td><td>${longDate(d.date)}</td><td><button class="btn small light" data-action="doc-edit" data-slug="${esc(d.slug)}">Edit</button> <button class="btn small danger" data-action="doc-delete" data-slug="${esc(d.slug)}">Delete</button></td></tr>`).join('')}</tbody></table></div>`;
    if (devTab === 'accounts') body = `<div class="panel inner"><h3>Accounts</h3><div style="overflow:auto"><table class="cmp"><thead><tr><th>Username</th><th>Role</th><th>Avatars</th><th>Profile</th><th>Stats</th><th>Joined</th><th>Actions</th></tr></thead><tbody>
      ${state.accounts.map(u => `<tr><td>@${esc(u.username)}</td><td>${u.role === 'dev' ? 'Developer' : 'Creator'}</td><td>${state.avatars.filter(a => a.owner === u.id).length}</td><td>${u.privacy.profilePublic ? 'Public' : 'Private'}</td><td>${u.privacy.showStats ? 'Shown' : 'Hidden'}</td><td>${longDate(u.created)}</td>
        <td>${u.role === 'dev' ? '–' : `<a class="btn small light" href="#/u/${esc(u.username)}">View</a> <button class="btn small light" data-action="dev-msg-user" data-id="${u.id}">Message</button>`}</td></tr>`).join('')}</tbody></table></div></div>`;
    if (devTab === 'announce') body = `<form id="devAnnForm" class="panel inner dev-form" novalidate><h3>Site announcement</h3>
      <p class="small muted" style="margin-top:0">Shown at the top of every creator's Home page until they dismiss it.</p>
      <div class="field"><label for="annText">Announcement</label><textarea class="textarea" id="annText" maxlength="300">${esc(state.announcement?.text || '')}</textarea></div>
      <div class="field err" id="annErr" role="alert"></div>
      <div class="row"><button class="btn" type="submit">${state.announcement ? 'Update announcement' : 'Publish announcement'}</button>${state.announcement ? '<button class="btn danger" type="button" data-action="ann-clear">Remove</button>' : ''}</div></form>`;
    if (devTab === 'stats') body = `<div class="panel inner"><h3>Platform stats</h3><div class="stat-tiles">
      ${[['Accounts', state.accounts.length], ['Avatars', state.avatars.length], ['Recorded versions', totalVersions], ['Docs', state.docs.length], ['Messages sent', state.inbox.length]].map(([l, n]) => `<div class="tile"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>
      <h4 style="margin:14px 0 8px">Current PC rank across all avatars</h4>
      <div class="dist">${dist.map((n, i) => `<div class="dist-row"><span>${rankPill(i)}</span><span class="bar"><span style="width:${state.avatars.length ? n / state.avatars.length * 100 : 0}%;background:var(--${RANK_CLS[i]})"></span></span><b>${n}</b></div>`).join('')}</div></div>`;
    return `<div class="page"><h1 class="page-title">Developer console</h1><p class="subtitle">Prototype tools for the VRCOE team: message every account, maintain the docs, and keep an eye on the platform.</p>
      <div class="tabs-row" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-action="dev-tab" data-tab="${k}" aria-selected="${devTab === k}">${l}</button>`).join('')}</div>
      <div class="dev-body">${body}</div></div>`;
  };

  function notFound() { return `<div class="page center-page"><h1>Page not found</h1><p>That page doesn't exist (or was deleted).</p><a class="btn" href="#/dashboard">Go home</a></div>`; }

  /* ---------------- Router ---------------- */
  const NAV_FOR = { dashboard: 'dashboard', about: 'about', docs: 'docs', doc: 'docs', settings: 'settings', projects: 'projects', collection: 'projects', avatar: 'projects', new: 'projects', link: 'projects', upload: 'projects', profile: 'profile', inbox: 'inbox', msg: 'inbox', dev: 'dev' };
  const PUBLIC_ROUTES = ['about', 'docs', 'doc', 'register', 'forgot'];
  let lastHash = null, enterTimer;
  function route() {
    const hash = location.hash;
    const parts = (hash.replace(/^#\/?/, '') || 'dashboard').split('/');
    const [r, p1, p2] = parts.map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } });
    const loggedIn = !!me();
    if (!loggedIn) state.session = null;
    document.body.classList.toggle('logged-out', !loggedIn);
    document.body.classList.toggle('is-dev', isDev());
    closeSidebar(); hideTip(); closeUserMenu(); closeSearchDrop(); stopTaskWatch();
    // Only a real page change plays the entrance animation; re-renders from clicks or typing don't.
    const entering = hash !== lastHash; lastHash = hash;
    app.classList.toggle('enter', entering); clearTimeout(enterTimer);
    if (entering) enterTimer = setTimeout(() => app.classList.remove('enter'), 320);
    if (loggedIn && (r === 'register' || r === 'forgot')) { location.replace('#/dashboard'); return; }
    if (r === 'upload' && p1 && loggedIn) {
      const target = getAvatar(p1);
      location.replace(target ? '#/avatar/' + p1 : '#/projects');
      if (target && mine(target)) setTimeout(() => recordModal(target, null, 'upload'), 60);
      return;
    }
    let html;
    if (!loggedIn && !PUBLIC_ROUTES.includes(r)) html = views.login();
    else switch (r) {
      case 'dashboard': html = views.dashboard(); break;
      case 'register': html = views.register(); break;
      case 'forgot': html = views.forgot(); break;
      case 'projects': html = views.projects(); break;
      case 'collection': html = views.collection(p1); break;
      case 'new': html = views.newAvatar(); break;
      case 'link': html = views.link(); break;
      case 'upload': html = views.upload(); break;
      case 'avatar': html = views.avatar(p1); break;
      case 'inbox': html = views.inbox(); break;
      case 'msg': html = views.message(p1); break;
      case 'profile': html = views.profile(p1 === 'edit'); break;
      case 'u': html = views.user(p1); break;
      case 'settings': html = views.settings(); break;
      case 'docs': html = views.docs(); break;
      case 'doc': html = views.doc(p1); break;
      case 'about': html = views.about(); break;
      case 'search': html = views.search(p1 || '', SCOPES.some(s => s[0] === p2) ? p2 : 'all'); break;
      case 'dev': html = views.dev(); break;
      default: html = notFound();
    }
    if (!html) return;
    app.innerHTML = html;
    const nav = !loggedIn || (r === 'avatar' && !mine(getAvatar(p1))) ? null : NAV_FOR[r];
    $$('[data-nav]').forEach(el => el.classList.toggle('active', el.dataset.nav === nav));
    if (r === 'search') $('#globalSearchInput').value = p1 || ''; else $('#globalSearchInput').value = '';
    updateChrome();
    if (entering) { window.scrollTo(0, 0); app.focus({ preventScroll: true }); }
    mount(r, p1);
  }
  function rerender() { const y = window.scrollY; route(); window.scrollTo(0, y); }
  window.addEventListener('hashchange', route);

  function updateChrome() {
    const u = me();
    const n = u ? unreadCount() : 0, b = $('#inboxBadge'); b.hidden = !n; b.textContent = n;
    if (u) {
      $('#userChip').innerHTML = pfpHTML(u, 'chip-img');
      $('#userMenuHead').innerHTML = `<b>${esc(u.displayName)}</b><span>@${esc(u.username)}${u.role === 'dev' ? ' · Developer' : ''}</span>`;
    }
  }

  /* ---------------- Per-view wiring (inputs that need live listeners) ---------------- */
  function mount(r) {
    if (r === 'projects') {
      const inp = $('#projSearch');
      inp.addEventListener('input', () => { const pos = inp.selectionStart; app.innerHTML = views.projects(inp.value); mount('projects'); const n = $('#projSearch'); n.focus(); n.setSelectionRange(pos, pos); });
      $('#projSort').addEventListener('change', e => { projSort = e.target.value; app.innerHTML = views.projects($('#projSearch').value); mount('projects'); });
    }
    if (r === 'collection') {
      $('#colSearch')?.addEventListener('input', e => { const q = e.target.value; $$('#colGrid .card').forEach(c => { const a = getAvatar(c.dataset.id); c.hidden = !matches(q, a.name, a.desc); }); });
    }
    if (r === 'docs') {
      const inp = $('#docSearch');
      inp.addEventListener('input', () => { const pos = inp.selectionStart; app.innerHTML = views.docs(inp.value); mount('docs'); const n = $('#docSearch'); n.focus(); n.setSelectionRange(pos, pos); });
    }
    if (r === 'avatar') {
      watchTask();
      $('#cmpA')?.addEventListener('change', e => { av.a = e.target.value; rerender(); });
      $('#cmpB')?.addEventListener('change', e => { av.b = e.target.value; rerender(); });
    }
    if (r === 'upload') { upFile = null; upPlat = 'pc'; wireDropzone(document, '', f => { upFile = f; $('#upBtn').disabled = !f; }); }
  }

  /* ---------------- Upload & link flows ---------------- */
  let upPlat = 'pc', upFile = null;
  /** Wires a drop zone (page or modal). onFile(file|null) is called with a valid file or null. */
  function wireDropzone(root, idp, onFile) {
    const dz = $(`#${idp}dropzone`, root), fi = $(`#${idp}fileInput`, root), err = $(`#${idp}upErr`, root);
    const take = f => {
      err.textContent = '';
      if (!f) return;
      if (!/\.(fbx|unitypackage)$/i.test(f.name)) { err.textContent = 'That file type isn\'t supported. Please choose an .fbx or .unitypackage file.'; onFile(null); return; }
      $(`#${idp}dzText`, root).innerHTML = `<span class="fname">${esc(f.name)}</span><br><span class="small">${(f.size / 1048576).toFixed(2)} MB · click to choose a different file</span>`;
      onFile(f);
    };
    fi.addEventListener('change', () => take(fi.files[0]));
    dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', e => take(e.dataTransfer.files[0]));
  }
  /** Fake progress bar, then calls done(). */
  function runProgress(prog, done) {
    const bar = prog.firstElementChild; prog.hidden = false; let pct = 0;
    const t = setInterval(() => { pct += 12 + Math.random() * 18; bar.style.width = Math.min(pct, 100) + '%'; if (pct >= 100) { clearInterval(t); done(); } }, 160);
  }

  function genStats(seedStr, plat, partial) {
    const r = mulberry32(hashStr(seedStr));
    const R = (lo, hi) => Math.round(lo + r() * (hi - lo));
    const m = plat === 'mob';
    const st = mk({
      triangles: m ? R(6000, 24000) : R(25000, 110000), skinnedMeshes: m ? R(1, 3) : R(1, 6), basicMeshes: m ? R(0, 3) : R(0, 12),
      bounds: [+(0.6 + r()).toFixed(1), +(1.2 + r() * 0.9).toFixed(1), +(0.5 + r() * 0.6).toFixed(1)],
      materials: m ? R(1, 5) : R(3, 20), bones: m ? R(60, 170) : R(90, 380), lights: m ? 0 : R(0, 1), audio: m ? 0 : R(0, 4),
    });
    if (!partial) Object.assign(st, {
      animators: m ? 1 : R(1, 6), toggles: R(2, 24), downloadMB: +(m ? 3 + r() * 9 : 10 + r() * 60).toFixed(1), textureMB: +(m ? 6 + r() * 30 : 25 + r() * 140).toFixed(1),
      pbComponents: m ? R(0, 8) : R(4, 24), pbTransforms: m ? R(0, 60) : R(20, 200), pbColliders: m ? R(0, 8) : R(2, 16), pbChecks: m ? R(0, 60) : R(30, 400),
      contacts: m ? R(0, 8) : R(2, 24), particleSystems: m ? 0 : R(0, 5), totalParticles: m ? 0 : R(0, 3) * 500, trailRenderers: m ? 0 : R(0, 2),
    });
    return st;
  }
  const bump = label => { const mm = /^v?(\d+)\.(\d+)$/.exec(label || ''); return mm ? `v${mm[1]}.${+mm[2] + 1}` : 'v' + label + '.1'; };

  function finishUpload() {
    const f = upFile; if (!f) return;
    const partial = /\.fbx$/i.test(f.name);
    $('#upBtn').disabled = true; $('#upBtn').textContent = 'Reading file…';
    runProgress($('#upProg'), () => {
      const stats = genStats(f.name + f.size, upPlat, partial);
      const name = f.name.replace(/\.(fbx|unitypackage)$/i, '').replace(/[_-]+/g, ' ').trim() || 'New Avatar';
      const a = { id: uid('av'), owner: state.session, name, desc: '', img: '', source: 'file', favorite: false, warnings: [], features: { sdk3: !partial, eyelook: false, visemes: !partial }, created: todayISO(),
        versions: [{ id: uid('v'), label: 'v1.0', date: todayISO(), notes: `Created from ${f.name}. File was read and discarded.`, partial, pc: upPlat === 'pc' ? stats : genStats(f.name + 'pc', 'pc', partial), mob: upPlat === 'mob' ? stats : null }] };
      state.avatars.push(a); save(); upFile = null;
      toast(`${a.name} created. File removed from our system.`);
      location.hash = '#/avatar/' + a.id;
    });
  }

  function finishLink(id) {
    const btn = $('#linkBtn'); btn.disabled = true; btn.textContent = 'Contacting VRChat…';
    setTimeout(() => {
      const existing = state.avatars.find(a => a.avatarId === id);
      if (existing) { toast(mine(existing) ? 'That avatar is already linked. Opening it.' : 'That avatar ID belongs to another account.'); if (mine(existing)) location.hash = '#/avatar/' + existing.id; else { btn.disabled = false; btn.textContent = 'Continue'; } return; }
      const a = { id: uid('av'), owner: state.session, name: 'Linked Avatar ' + id.slice(5, 9).toUpperCase(), desc: '', img: '', source: 'id', avatarId: id, favorite: false, warnings: [], features: { sdk3: true, eyelook: true, visemes: true }, created: todayISO(),
        versions: [{ id: uid('v'), label: 'v1.0', date: todayISO(), notes: 'Linked from VRChat. PC and Android/iOS stats pulled automatically.', pc: genStats(id, 'pc'), mob: genStats(id + 'm', 'mob') }] };
      state.avatars.push(a); save();
      location.hash = '#/avatar/' + a.id;
      setTimeout(() => { toast('Avatar linked! Give it a name and description.'); editAvatarModal(a); }, 250);
    }, 1100);
  }

  function notifyAvatar(a, prev, v) {
    const owner = acct(a.owner);
    if (!owner?.settings.avatarNotifs) return;
    const line = (p, n) => { const r1 = overall(prev[p], p), r2 = overall(v[p], p); return `• ${n}: ${r1 === null ? 'Not recorded' : RANKS[r1]}${r1 === r2 ? ' (no change)' : ' → ' + (r2 === null ? 'Not recorded' : RANKS[r2])}`; };
    sendMessage(a.owner, 'System', `Daily avatar summary: ${a.name} was updated to ${v.label}`,
      `Hello!\n\n${a.name} was updated to ${v.label} today.\n\n${line('pc', 'Windows')}\n${line('mob', 'Android / iOS')}\n\nNotes: ${v.notes}`, '#/avatar/' + a.id);
  }
  /** Security-style notice; mentions the email copy when "Send email for critical changes" is on. */
  function securityNotice(to, subject, text, link = '') {
    const u = acct(to);
    const copy = u?.settings.emailCritical ? `\n\nA copy of this notice was also sent to ${maskEmail(u.email)}.` : '';
    sendMessage(to, 'System', subject, `Hello!\n\n${text}\n\nIf this wasn't you, change your password from Settings right away.${copy}`, link);
  }

  /* ---------------- Modals ---------------- */
  function statForm(prefix, stats) {
    const s0 = stats || blank();
    return `<div class="form-grid">${STATS.map(s => {
      const v = s0[s.k];
      const id = `${prefix}_${s.k}`;
      if (s.type === 'bool') return `<div class="field"><label for="${id}">${s.label}</label><select class="select input" id="${id}"><option value="0" ${!v ? 'selected' : ''}>FALSE</option><option value="1" ${v ? 'selected' : ''}>TRUE</option></select></div>`;
      if (s.type === 'bounds') return `<div class="field"><label for="${id}">${s.label} (x, y, z m)</label><input class="input" id="${id}" value="${v.join(', ')}"></div>`;
      return `<div class="field"><label for="${id}">${s.label}${s.unit ? ' (' + s.unit + ')' : ''}</label><input class="input" id="${id}" type="number" min="0" step="${s.unit ? '0.1' : '1'}" value="${v}"></div>`;
    }).join('')}</div>`;
  }
  function readStatForm(root, prefix) {
    const out = {};
    for (const s of STATS) {
      const el = root.querySelector(`#${prefix}_${s.k}`);
      if (s.type === 'bounds') { const parts = el.value.split(/[,\s]+/).filter(Boolean).map(Number); if (parts.length !== 3 || parts.some(n => isNaN(n) || n < 0)) throw new Error('Avatar Boundaries needs three numbers, like 1.1, 1.9, 0.8'); out[s.k] = parts; }
      else { const n = Number(el.value); if (isNaN(n) || n < 0) throw new Error(`${s.label} must be 0 or more`); out[s.k] = s.unit ? n : Math.round(n); }
    }
    return out;
  }

  function addVersion(a, prev, v) {
    a.versions.push(v); notifyAvatar(a, prev, v); save(); closeModal();
    av.id = a.id; av.tab = 'versions'; av.a = prev.id; av.b = v.id;
    rerender(); toast(`${v.label} saved. Here's how it compares to ${prev.label}.`);
    setTimeout(() => $('#history')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }

  /** Record changes. For file-upload avatars this also holds "Upload a new file" (mode 'upload'). */
  function recordModal(a, focusPlat, startMode) {
    const prev = latest(a);
    const canUpload = a.source === 'file';
    let mode = canUpload ? (startMode || (focusPlat ? 'manual' : 'upload')) : 'manual';
    let tab = focusPlat || 'pc', file = null;
    openModal({
      title: `Record changes · ${esc(a.name)}`, wide: true,
      body: `${canUpload ? `<div class="mode-switch seg" role="tablist" aria-label="How do you want to record changes?">
          <button type="button" data-mode="upload" aria-pressed="${mode === 'upload'}">Upload a new file</button>
          <button type="button" data-mode="manual" aria-pressed="${mode === 'manual'}">Enter stats manually</button></div>` : ''}
        <div class="row" style="margin:10px 0"><div class="field" style="margin:0;flex:0 0 140px"><label for="vLabel">Version</label><input class="input" id="vLabel" value="${esc(bump(prev.label))}"></div>
          <div class="field" style="margin:0;flex:1 1 260px"><label for="vNotes">What changed?</label><input class="input" id="vNotes" placeholder="e.g. Decimated hair to 8k tris, atlased body textures"></div></div>
        <div id="pane_upload" ${mode === 'upload' ? '' : 'hidden'}>
          <p class="small muted" style="margin:0 0 4px;text-align:center">${UPLOAD_NOTE}</p>
          ${canUpload ? dropzoneHTML('m_') : ''}
        </div>
        <div id="pane_manual" ${mode === 'manual' ? '' : 'hidden'}>
          <p class="small muted" style="margin-top:0">Values are pre-filled from ${esc(prev.label)}. Change what you changed in Unity, add a note, and save to create a new version.</p>
          <div class="row" style="justify-content:space-between;margin:8px 0"><div class="seg" role="tablist"><button type="button" data-mt="pc" aria-pressed="${tab === 'pc'}">PC build</button><button type="button" data-mt="mob" aria-pressed="${tab === 'mob'}">Android / iOS build</button></div>
            <label class="small row" style="gap:6px"><input type="checkbox" id="incMob" ${prev.mob || focusPlat === 'mob' ? 'checked' : ''}> Include Android/iOS build</label></div>
          <div id="mt_pc" ${tab === 'pc' ? '' : 'hidden'}>${statForm('pc', prev.pc)}</div>
          <div id="mt_mob" ${tab === 'mob' ? '' : 'hidden'}>${statForm('mob', prev.mob || prev.pc)}</div>
        </div>
        <div class="field err" id="vErr" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="vSave">${mode === 'upload' ? 'Upload & save version' : 'Save version'}</button>`,
      onMount(root) {
        const saveBtn = $('#vSave', root);
        root.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
          mode = b.dataset.mode; root.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', x === b));
          $('#pane_upload', root).hidden = mode !== 'upload'; $('#pane_manual', root).hidden = mode !== 'manual';
          saveBtn.textContent = mode === 'upload' ? 'Upload & save version' : 'Save version';
        }));
        root.querySelectorAll('[data-mt]').forEach(b => b.addEventListener('click', () => {
          tab = b.dataset.mt; root.querySelectorAll('[data-mt]').forEach(x => x.setAttribute('aria-pressed', x === b));
          $('#mt_pc', root).hidden = tab !== 'pc'; $('#mt_mob', root).hidden = tab !== 'mob';
          if (tab === 'mob') $('#incMob', root).checked = true;
        }));
        if (canUpload) { upPlat = 'pc'; wireDropzone(root, 'm_', f => { file = f; }); }
        saveBtn.addEventListener('click', () => {
          const err = $('#vErr', root); err.textContent = '';
          const label = $('#vLabel', root).value.trim();
          let notes = $('#vNotes', root).value.trim();
          if (!label) { err.textContent = 'Give this version a label, like v1.3.'; return; }
          if (a.versions.some(v => v.label === label)) { err.textContent = `${label} already exists. Pick another label.`; return; }
          if (mode === 'upload') {
            if (!file) { err.textContent = 'Choose an .fbx or .unitypackage file first.'; return; }
            const partial = /\.fbx$/i.test(file.name), plat = upPlat;
            saveBtn.disabled = true; saveBtn.textContent = 'Reading file…';
            runProgress($('#m_upProg', root), () => {
              const stats = genStats(file.name + file.size, plat, partial);
              const v = { id: uid('v'), label, date: todayISO(), notes: notes || `New ${plat === 'pc' ? 'PC' : 'Android/iOS'} file uploaded: ${file.name}`, partial,
                pc: plat === 'pc' ? stats : deepCopy(prev.pc), mob: plat === 'mob' ? stats : (prev.mob ? deepCopy(prev.mob) : null) };
              addVersion(a, prev, v);
            });
            return;
          }
          if (!notes) { err.textContent = 'Add a short note about what changed. Future you will thank you!'; $('#vNotes', root).focus(); return; }
          let pc, mob = null;
          try { pc = readStatForm(root, 'pc'); if ($('#incMob', root).checked) mob = readStatForm(root, 'mob'); } catch (e) { err.textContent = e.message; return; }
          addVersion(a, prev, { id: uid('v'), label, date: todayISO(), notes, pc, mob });
        });
      },
    });
  }

  function editAvatarModal(a) {
    const cols = myCollections();
    let newImg = null;
    openModal({
      title: 'Edit avatar details',
      body: `<div class="field"><label for="eName">Name</label><input class="input" id="eName" value="${esc(a.name)}" maxlength="48"></div>
        <div class="field"><label for="eDesc">Full description</label><textarea class="textarea" id="eDesc" maxlength="600">${esc(a.desc)}</textarea></div>
        <div class="field"><label>Content warnings</label><span class="hint">Select everything this avatar contains so VRChat users can choose to hide it.</span>
          <div class="chips" style="margin-top:4px">${WARNINGS.map(w => `<button type="button" class="chip" data-warn="${esc(w)}" aria-pressed="${a.warnings.includes(w)}">${w}</button>`).join('')}</div></div>
        <div class="field"><label for="eImg">Preview image</label><input type="file" id="eImg" accept="image/*"><span class="hint">Shown on cards and the avatar page. Resized in your browser.</span></div>
        <div class="field"><label>Features</label><div class="row">${[['sdk3', 'SDK 3.0'], ['eyelook', 'Eyelook'], ['visemes', 'Visemes']].map(([k, l]) => `<label class="row small" style="gap:4px"><input type="checkbox" data-feat="${k}" ${a.features[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
        ${cols.length ? `<div class="field"><label>Collections</label><div class="row">${cols.map(c => `<label class="row small" style="gap:4px"><input type="checkbox" data-col="${c.id}" ${c.avatarIds.includes(a.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div></div>` : ''}
        <div class="field"><label>Danger zone</label><div><button class="btn small danger" id="eDel">Delete avatar</button></div></div>
        <div class="field err" id="eErr" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="eSave">Save</button>`,
      onMount(root) {
        root.querySelectorAll('[data-warn]').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
        $('#eImg', root).addEventListener('change', e => {
          const f = e.target.files[0]; if (!f) return;
          const img = new Image(), rd = new FileReader();
          rd.onload = () => { img.onload = () => { const c = document.createElement('canvas'); const w = Math.min(560, img.width); c.width = w; c.height = Math.round(img.height * w / img.width); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); newImg = c.toDataURL('image/jpeg', 0.8); }; img.src = rd.result; };
          rd.readAsDataURL(f);
        });
        $('#eSave', root).addEventListener('click', () => {
          const name = $('#eName', root).value.trim();
          if (!name) { $('#eErr', root).textContent = 'Your avatar needs a name.'; return; }
          a.name = name; a.desc = $('#eDesc', root).value.trim();
          a.warnings = $$('[data-warn]', root).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.warn);
          if (newImg) a.img = newImg;
          root.querySelectorAll('[data-feat]').forEach(cb => a.features[cb.dataset.feat] = cb.checked);
          root.querySelectorAll('[data-col]').forEach(cb => { const c = state.collections.find(x => x.id === cb.dataset.col); const has = c.avatarIds.includes(a.id); if (cb.checked && !has) c.avatarIds.push(a.id); if (!cb.checked && has) c.avatarIds = c.avatarIds.filter(x => x !== a.id); });
          save(); closeModal(); rerender(); toast('Avatar details saved');
        });
        $('#eDel', root).addEventListener('click', () => confirmModal(`Delete ${esc(a.name)}?`, `This removes the avatar and all ${a.versions.length} recorded version${a.versions.length > 1 ? 's' : ''} from VRCOE. It can't be undone.`, 'Delete avatar', () => {
          state.avatars = state.avatars.filter(x => x.id !== a.id);
          state.collections.forEach(c => c.avatarIds = c.avatarIds.filter(x => x !== a.id));
          state.accounts.forEach(u => { u.displayed = u.displayed.filter(x => x !== a.id); if (u.pfpAvatar === a.id) u.pfpAvatar = null; if (u.bannerAvatar === a.id) u.bannerAvatar = null; });
          securityNotice(a.owner, `Avatar deleted: ${a.name}`, `${a.name} and its ${a.versions.length} recorded version${a.versions.length > 1 ? 's were' : ' was'} deleted on ${whenLong(Date.now())}.`);
          save(); location.hash = '#/projects'; toast(`${a.name} deleted. A notice was sent to your inbox.`);
        }));
      },
    });
  }

  function confirmModal(title, msg, okLabel, onOk, okClass = 'danger') {
    openModal({ title, body: `<p style="margin:0">${msg}</p>`, foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn ${okClass}" id="cOk">${okLabel}</button>`,
      onMount(root) { $('#cOk', root).addEventListener('click', () => { closeModal(); onOk(); }); } });
  }

  function pickAvatarsModal(title, selected, onSave, hint) {
    const sel = new Set(selected);
    openModal({ title, body: `${hint ? `<p class="small muted" style="margin-top:0">${hint}</p>` : ''}<div class="pick-grid">${myAvatars().map(a => `<button class="pick" data-id="${a.id}" aria-pressed="${sel.has(a.id)}">${thumb(a, 'thumb')}<span>${esc(a.name)}</span></button>`).join('')}</div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="pSave">Save</button>`,
      onMount(root) {
        root.querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => { const id = b.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id); b.setAttribute('aria-pressed', sel.has(id)); }));
        $('#pSave', root).addEventListener('click', () => { onSave(myAvatars().map(a => a.id).filter(id => sel.has(id))); closeModal(); });
      } });
  }
  /** Pick one of your avatars to use as profile picture or banner. */
  function pickOneAvatarModal(title, current, onPick) {
    const list = myAvatars();
    openModal({ title, body: list.length ? `<p class="small muted" style="margin-top:0">Choose one of your avatars. Its preview image is used.</p><div class="pick-grid">${list.map(a => `<button class="pick" data-id="${a.id}" aria-pressed="${a.id === current}">${thumb(a, 'thumb')}<span>${esc(a.name)}${a.img ? '' : ' <em class="muted">(no image yet)</em>'}</span></button>`).join('')}
        <button class="pick none" data-id="" aria-pressed="${!current}"><div class="thumb fallback" style="background:linear-gradient(135deg,var(--dark),var(--main))">—</div><span>Use default</span></button></div>`
        : '<div class="all-good">You don\'t have any avatars yet. Create one from Projects first.</div>',
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button>${list.length ? '<button class="btn" id="p1Save">Use this</button>' : ''}`,
      onMount(root) {
        let pick = current || '';
        root.querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => { pick = b.dataset.id; root.querySelectorAll('.pick').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
        $('#p1Save', root)?.addEventListener('click', () => { onPick(pick || null); closeModal(); });
      } });
  }

  function collectionModal(c) {
    openModal({ title: c ? 'Rename collection' : 'New collection',
      body: `<div class="field"><label for="cName">Name</label><input class="input" id="cName" value="${esc(c ? c.name : '')}" placeholder="e.g. Client: Noble Bar" maxlength="40"></div>
        <div class="field"><label for="cDesc">Short description</label><input class="input" id="cDesc" value="${esc(c ? c.desc : '')}" placeholder="Optional" maxlength="80"></div><div class="field err" id="cErr" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="cSave">${c ? 'Save' : 'Create'}</button>`,
      onMount(root) { $('#cSave', root).addEventListener('click', () => {
        const name = $('#cName', root).value.trim(); if (!name) { $('#cErr', root).textContent = 'Give the collection a name.'; return; }
        if (c) { c.name = name; c.desc = $('#cDesc', root).value.trim(); save(); closeModal(); rerender(); toast('Collection updated'); }
        else { const nc = { id: uid('c'), owner: state.session, name, desc: $('#cDesc', root).value.trim(), avatarIds: [] }; state.collections.push(nc); save(); closeModal(); location.hash = '#/collection/' + nc.id;
          setTimeout(() => pickAvatarsModal('Add avatars to ' + esc(nc.name), [], ids => { nc.avatarIds = ids; save(); rerender(); toast('Collection saved'); }), 200); }
      }); } });
  }

  function changeEmailModal() {
    const u = me();
    openModal({ title: 'Change account email',
      body: `<p class="small muted" style="margin-top:0">For your security, confirm your password before we send a confirmation link to the new address.</p>
        <div class="field"><label for="ceCur">Current email</label><input class="input" id="ceCur" value="${esc(maskEmail(u.email))}" disabled></div>
        <div class="field"><label for="cePass">Password</label><input class="input" id="cePass" type="password" autocomplete="current-password"></div>
        <div class="field"><label for="ceNew">New email</label><input class="input" id="ceNew" type="email" autocomplete="email" placeholder="you@example.com"></div>
        <div class="field err" id="ceErr" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="ceGo">Confirm password &amp; send link</button>`,
      onMount(root) { $('#ceGo', root).addEventListener('click', () => {
        const pw = $('#cePass', root).value, ne = $('#ceNew', root).value.trim(), err = $('#ceErr', root);
        if (!pw) { err.textContent = 'Enter your password to continue.'; $('#cePass', root).focus(); return; }
        if (u.password && pw !== u.password) { err.textContent = 'That password is incorrect.'; return; }
        if (!/^\S+@\S+\.\S+$/.test(ne)) { err.textContent = 'Enter a valid new email address.'; return; }
        if (ne.toLowerCase() === u.email.toLowerCase()) { err.textContent = 'That\'s already your email.'; return; }
        securityNotice(u.id, 'Email change requested', `Someone (hopefully you) asked to change this account's email to ${ne}. It will switch over once the link sent to that address is confirmed.`, '#/settings');
        u.pendingEmail = ne; save(); closeModal(); updateChrome();
        toast(`Password confirmed. A confirmation link was sent to ${ne}.`);
      }); } });
  }

  function docEditorModal(d) {
    const isNew = !d;
    openModal({ title: isNew ? 'New documentation page' : 'Edit documentation page', wide: true,
      body: `<div class="field"><label for="dTitle">Title</label><input class="input" id="dTitle" value="${esc(d?.title || '')}" maxlength="80"></div>
        <div class="field"><label for="dBlurb">Card summary</label><input class="input" id="dBlurb" value="${esc(d?.blurb || '')}" maxlength="140"></div>
        <div class="field"><label for="dHero">Header subtitle</label><input class="input" id="dHero" value="${esc(d?.hero || '')}" maxlength="200"></div>
        <div class="field"><label for="dBody2">Page content</label><textarea class="textarea mono" id="dBody2" style="min-height:260px">${esc(d?.body || '')}</textarea>
          <span class="hint">Separate paragraphs with a blank line. "## " starts a heading, "- " a bullet, "| a | b |" a table row, ![caption](assets/file.jpg) an image, **bold**, *italic*.</span></div>
        <label class="row small" style="gap:6px"><input type="checkbox" id="dNotify" checked> Notify creators who turned on documentation notifications</label>
        <div class="field err" id="dErr2" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="dSave">${isNew ? 'Publish page' : 'Save changes'}</button>`,
      onMount(root) { $('#dSave', root).addEventListener('click', () => {
        const title = $('#dTitle', root).value.trim(), body = $('#dBody2', root).value.trim(), err = $('#dErr2', root);
        if (!title) { err.textContent = 'Give the page a title.'; return; }
        if (!body) { err.textContent = 'Add some content.'; return; }
        const fields = { title, blurb: $('#dBlurb', root).value.trim(), hero: $('#dHero', root).value.trim(), body, date: todayISO() };
        let doc = d;
        if (isNew) { let slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'doc'; while (state.docs.some(x => x.slug === slug)) slug += '-2'; doc = { slug, img: '', ...fields }; state.docs.push(doc); }
        else Object.assign(d, fields);
        let n = 0;
        if ($('#dNotify', root).checked) state.accounts.filter(u => u.role !== 'dev' && u.settings.docNotifs).forEach(u => { sendMessage(u.id, 'System', isNew ? `New documentation: ${title}` : `Documentation updated: ${title}`, `Hello!\n\n${isNew ? 'A new documentation page was posted' : 'A documentation page was updated'} on ${whenLong(Date.now())}: “${title}”.`, '#/doc/' + doc.slug); n++; });
        save(); closeModal(); location.hash = '#/doc/' + doc.slug; rerender();
        toast(`${isNew ? 'Page published' : 'Page saved'}${n ? `, ${n} creator${n > 1 ? 's' : ''} notified` : ''}.`);
      }); } });
  }

  function devMessageModal(toId) {
    const u = acct(toId);
    openModal({ title: `Message @${esc(u.username)}`,
      body: `<div class="field"><label for="dmSubj">Subject</label><input class="input" id="dmSubj" maxlength="120"></div>
        <div class="field"><label for="dmBody">Message</label><textarea class="textarea" id="dmBody"></textarea></div><div class="field err" id="dmErr" role="alert"></div>`,
      foot: `<button class="btn ghost" data-action="close-modal">Cancel</button><button class="btn" id="dmGo">Send</button>`,
      onMount(root) { $('#dmGo', root).addEventListener('click', () => {
        const s = $('#dmSubj', root).value.trim(), b = $('#dmBody', root).value.trim();
        if (!s || !b) { $('#dmErr', root).textContent = 'Add a subject and a message.'; return; }
        const m = sendMessage(u.id, 'VRCOE Team', s, b); m.batch = uid('b'); save(); closeModal(); rerender(); toast(`Message sent to @${u.username}`);
      }); } });
  }

  /* ---------------- Tooltips ---------------- */
  const tipEl = document.createElement('div'); tipEl.className = 'tooltip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl);
  let tipFor = null;
  function showTip(el) {
    const task = el.closest('[data-task]'); if (task) completeTask(task.dataset.task + '_tip');
    tipFor = el; tipEl.innerHTML = el.dataset.tip; tipEl.classList.add('show');
    const r = el.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), innerWidth - tw - 8);
    let y = r.bottom + 8; if (y + th > innerHeight - 8) y = r.top - th - 8;
    tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px';
  }
  function hideTip() { tipFor = null; tipEl.classList.remove('show'); }
  document.addEventListener('mouseover', e => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); else if (tipFor) hideTip(); });
  document.addEventListener('focusin', e => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
  document.addEventListener('focusout', e => { if (e.target.closest('[data-tip]')) hideTip(); });
  window.addEventListener('scroll', hideTip, { passive: true });

  /* ---------------- Sidebar (mobile) ---------------- */
  function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('show'); }
  $('#menuToggle').addEventListener('click', () => { $('#sidebar').classList.toggle('open'); $('#scrim').classList.toggle('show'); });
  $('#scrim').addEventListener('click', closeSidebar);

  /* ---------------- User menu (top right) ---------------- */
  function closeUserMenu() { $('#userMenu').hidden = true; $('#userChip').setAttribute('aria-expanded', 'false'); }
  $('#userChip').addEventListener('click', e => {
    e.stopPropagation();
    const open = $('#userMenu').hidden; closeSearchDrop();
    $('#userMenu').hidden = !open; $('#userChip').setAttribute('aria-expanded', String(open));
    if (open) $('#userMenu a, #userMenu button')?.focus();
  });

  /* ---------------- Global search with dropdown ---------------- */
  const gs = $('#globalSearchInput'), drop = $('#searchDrop');
  let dropScope = 'all', dropIdx = -1;
  function closeSearchDrop() { drop.hidden = true; dropIdx = -1; gs.setAttribute('aria-expanded', 'false'); }
  function renderSearchDrop() {
    const q = gs.value.trim();
    const r = searchAll(q);
    const want = k => dropScope === 'all' || dropScope === k;
    const item = (href, img, title, sub) => `<a class="sd-item" href="${href}" role="option">${img}<span><b>${esc(title)}</b><span>${esc(sub)}</span></span></a>`;
    const groups = [];
    if (want('avatars') && r.avatars.length) groups.push(['Avatars', r.avatars.slice(0, 4).map(a => item(`#/avatar/${a.id}`, thumb(a, 'sd-thumb'), a.name, `${latest(a).label} · PC ${RANKS[overall(latest(a).pc, 'pc')]}`))]);
    if (want('collections') && r.collections.length) groups.push(['Collections', r.collections.slice(0, 3).map(c => item(`#/collection/${c.id}`, `<span class="sd-thumb sd-icon">▦</span>`, c.name, `${c.avatarIds.length} avatars`))]);
    if (want('docs') && r.docs.length) groups.push(['Documentation', r.docs.slice(0, 3).map(d => item(`#/doc/${d.slug}`, `<span class="sd-thumb sd-icon">¶</span>`, d.title, d.blurb))]);
    if (want('creators') && r.creators.length) groups.push(['Creators', r.creators.slice(0, 3).map(u => item(`#/u/${encodeURIComponent(u.username)}`, pfpHTML(u, 'sd-thumb round'), u.displayName, '@' + u.username))]);
    const scopes = SCOPES.filter(([k]) => state.session || k === 'all' || k === 'docs');
    drop.innerHTML = `<div class="sd-scopes" role="group" aria-label="Search in">${scopes.map(([k, l]) => `<button type="button" class="filter-chip ${dropScope === k ? 'on' : ''}" data-scope="${k}">${l}</button>`).join('')}</div>
      ${!q ? `<div class="sd-hint">${state.session ? 'Recent avatars' : 'Documentation'}</div>` : ''}
      ${groups.length ? groups.map(([h, items]) => `${q ? `<div class="sd-hint">${h}</div>` : ''}${items.join('')}`).join('') : `<div class="sd-empty">No matches for “${esc(q)}”.</div>`}
      ${q ? `<a class="sd-all" href="#/search/${encodeURIComponent(q)}/${dropScope}" role="option">See all results for “${esc(q)}” →</a>` : ''}`;
    drop.hidden = false; dropIdx = -1; gs.setAttribute('aria-expanded', 'true');
  }
  gs.addEventListener('focus', () => { closeUserMenu(); renderSearchDrop(); });
  gs.addEventListener('input', renderSearchDrop);
  gs.addEventListener('keydown', e => {
    const items = $$('a', drop);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (drop.hidden) renderSearchDrop();
      dropIdx = (dropIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((it, i) => it.classList.toggle('active', i === dropIdx)); items[dropIdx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && dropIdx >= 0 && items[dropIdx]) { e.preventDefault(); location.hash = items[dropIdx].getAttribute('href'); gs.blur(); closeSearchDrop(); }
    else if (e.key === 'Escape') { closeSearchDrop(); gs.blur(); }
  });
  drop.addEventListener('mousedown', e => { if (e.target.closest('[data-scope]')) e.preventDefault(); });
  drop.addEventListener('click', e => {
    const sc = e.target.closest('[data-scope]'); if (sc) { dropScope = sc.dataset.scope; renderSearchDrop(); gs.focus(); return; }
    if (e.target.closest('a')) closeSearchDrop();
  });
  $('#globalSearch').addEventListener('submit', e => {
    e.preventDefault();
    const q = gs.value.trim(); if (!q) return;
    closeSearchDrop(); gs.blur();
    location.hash = '#/search/' + encodeURIComponent(q) + '/' + dropScope;
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#globalSearch')) closeSearchDrop();
    if (!e.target.closest('#userMenu') && !e.target.closest('#userChip')) closeUserMenu();
  }, true);

  /* ---------------- Delegated clicks ---------------- */
  function logIn(u, how, dest = '#/dashboard') { track(how); state.session = u.id; save(); location.hash = dest; route(); toast(`Welcome back, ${u.username}!`); }
  function logOutConfirm() { confirmModal('Log out?', 'You can log back in any time. Your avatars stay saved.', 'Log Out', () => { state.session = null; save(); av.id = null; location.hash = '#/dashboard'; route(); }); }

  document.addEventListener('click', e => {
    const q = e.target.closest('[data-tip]');
    if (q && q.tagName === 'BUTTON') { e.preventDefault(); tipFor === q && tipEl.classList.contains('show') ? hideTip() : showTip(q); return; }
    if (e.target.id === 'modalRoot') { closeModal(); return; }
    const t = e.target.closest('[data-action]'); if (!t) return;
    const act = t.dataset.action;
    const a = av.id ? getAvatar(av.id) : null;
    const u = me();
    switch (act) {
      case 'close-modal': closeModal(); break;
      case 'vrc-login': logIn(acct('a_alex'), 'login_vrchat'); break;
      case 'demo-login': logIn(acct('a_alex'), 'login_demo', '#/avatar/alex'); break;
      case 'fill-login': $('#lUser').value = t.dataset.u; $('#lPass').focus(); break;
      case 'logout': closeUserMenu(); logOutConfirm(); break;

      case 'new-collection': collectionModal(null); break;
      case 'edit-collection': collectionModal(state.collections.find(c => c.id === t.dataset.id)); break;
      case 'manage-collection': { const c = state.collections.find(x => x.id === t.dataset.id); pickAvatarsModal('Avatars in ' + esc(c.name), c.avatarIds, ids => { c.avatarIds = ids; save(); rerender(); toast('Collection updated'); }, 'Select the avatars that belong in this collection.'); break; }
      case 'delete-collection': { const c = state.collections.find(x => x.id === t.dataset.id); confirmModal(`Delete “${esc(c.name)}”?`, 'The avatars inside are not deleted. Only the collection is removed.', 'Delete collection', () => { state.collections = state.collections.filter(x => x !== c); save(); location.hash = '#/projects'; toast('Collection deleted'); }); break; }

      case 'example-id': $('#avId').value = 'avtr_' + [8, 4, 4, 4, 12].map(n => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')).join('-'); $('#idErr').textContent = ''; break;
      case 'up-plat': upPlat = t.dataset.plat; $$('[data-action="up-plat"]').forEach(b => b.setAttribute('aria-pressed', b === t)); break;

      case 'fav': a.favorite = !a.favorite; save(); rerender(); toast(a.favorite ? 'Added to favorites' : 'Removed from favorites'); break;
      case 'plat': av.plat = t.dataset.plat; rerender(); break;
      case 'cplat': av.cplat = t.dataset.plat; rerender(); break;
      case 'tab': av.tab = t.dataset.tab; rerender(); break;
      case 'cmp-prev': { const i = a.versions.findIndex(v => v.id === t.dataset.v); av.a = a.versions[i - 1].id; av.b = a.versions[i].id; av.tab = 'versions'; rerender(); break; }
      case 'del-version': { const v = a.versions.find(x => x.id === t.dataset.v); confirmModal(`Delete ${esc(v.label)}?`, 'This removes the recorded stats for this version. It can\'t be undone. A notice will be sent to your inbox.', 'Delete version', () => {
        a.versions = a.versions.filter(x => x !== v);
        securityNotice(a.owner, `Version deleted: ${a.name} ${v.label}`, `${v.label} of ${a.name} (recorded ${longDate(v.date)}) was deleted on ${whenLong(Date.now())}.\n\nIts notes were: “${v.notes}”`, '#/avatar/' + a.id);
        save(); rerender(); toast(`${v.label} deleted. A notice was sent to your inbox.`); }); break; }
      case 'record': recordModal(a, t.dataset.plat); break;
      case 'edit-avatar': editAvatarModal(a); break;
      case 'sync': {
        t.disabled = true; t.textContent = 'Syncing…';
        setTimeout(() => { toast(`${a.name} is up to date with VRChat. No new uploads since ${shortDate(latest(a).date)}.`); rerender(); }, 900); break; }
      case 'save-comparison': {
        const v = latest(a);
        const todo = issues(v.mob, 'mob', 2).map(x => `• ${x.s.label}: ${x.r === 'strip' ? 'remove (unsupported on mobile)' : statValue(x.s, x.v) + ' → ' + (x.s.type === 'bounds' ? '(' + x.s.mob[1].join(', ') + ')' : fmt(x.s.mob[1]))}`).join('\n');
        sendMessage(a.owner, 'You', `PC vs Android/iOS comparison: ${a.name} ${v.label}`,
          `Saved comparison for ${a.name} ${v.label}.\n\nWindows: ${RANKS[overall(v.pc, 'pc')]}\nAndroid / iOS: ${RANKS[overall(v.mob, 'mob')]}\n\nRequired changes for Good on mobile:\n${todo || '• None. This build meets Good everywhere!'}`, '#/avatar/' + a.id);
        save(); updateChrome(); toast('Comparison saved to your inbox'); break; }

      case 'inbox-filter': showArchived = t.dataset.a === '1'; rerender(); break;
      case 'open-msg': location.hash = '#/msg/' + t.dataset.id; break;
      case 'mark-unread': { const m = myInbox().find(x => x.id === t.dataset.id); m.read = false; save(); location.hash = '#/inbox'; toast('Marked as unread'); break; }
      case 'archive': { const m = myInbox().find(x => x.id === t.dataset.id); m.archived = !m.archived; save(); location.hash = '#/inbox'; toast(m.archived ? 'Message archived' : 'Moved back to inbox'); break; }

      case 'save-profile': {
        const d = $('#pDisp').value.trim(), un = $('#pUser').value.trim();
        if (!d) { toast('Display name can\'t be empty'); return; }
        if (!/^[A-Za-z0-9_]{3,24}$/.test(un)) { toast('Usernames are 3–24 letters, numbers or underscores'); return; }
        const taken = acctByName(un); if (taken && taken.id !== u.id) { toast('That username is taken'); return; }
        Object.assign(u, { displayName: d, username: un, bio: $('#pBio').value.trim() }); save(); location.hash = '#/profile'; toast('Profile saved'); break; }
      case 'pick-pfp': pickOneAvatarModal('Profile picture', u.pfpAvatar, id => { u.pfpAvatar = id; save(); rerender(); toast('Profile picture updated'); }); break;
      case 'pick-banner': pickOneAvatarModal('Profile banner', u.bannerAvatar, id => { u.bannerAvatar = id; save(); rerender(); toast('Banner updated'); }); break;
      case 'undisplay': u.displayed = u.displayed.filter(x => x !== t.dataset.id); save(); rerender(); break;
      case 'add-display': pickAvatarsModal('Displayed avatars', u.displayed, ids => { u.displayed = ids; save(); rerender(); }, 'Choose which avatars appear on your public profile.'); break;

      case 'sec': openSecs[t.dataset.id] = !openSecs[t.dataset.id]; rerender(); break;
      case 'toggle-set': { const grp = t.dataset.g === 'privacy' ? u.privacy : u.settings; grp[t.dataset.k] = !grp[t.dataset.k]; save(); rerender(); toast('Setting updated'); break; }
      case 'reset-pass': securityNotice(u.id, 'Password reset requested', 'A password reset link was requested for this account.', '#/settings'); save(); updateChrome(); toast(`A password reset link was sent to ${maskEmail(u.email)}`); break;
      case 'change-email': changeEmailModal(); break;
      case 'vrc-link': u.vrcLinked = u.vrcLinked ? '' : u.username; save(); rerender(); toast(u.vrcLinked ? 'VRChat account linked' : 'VRChat account unlinked'); break;
      case 'reset-demo': confirmModal('Reset demo data?', 'Every account, avatar, version, collection, message and doc goes back to the original sample data.', 'Reset', () => { const keep = state.session; state = SEED(); state.session = keep && acct(keep) ? keep : null; save(); av.id = null; toast('Demo data restored'); location.hash = '#/dashboard'; route(); }); break;
      case 'dismiss-ann': state.dismissed[u.id] = state.announcement.ts; save(); rerender(); break;

      case 'dev-tab': devTab = t.dataset.tab; rerender(); break;
      case 'doc-new': docEditorModal(null); break;
      case 'doc-edit': docEditorModal(state.docs.find(d => d.slug === t.dataset.slug)); break;
      case 'doc-delete': { const d = state.docs.find(x => x.slug === t.dataset.slug); confirmModal(`Delete “${esc(d.title)}”?`, 'The page is removed for every creator. It can\'t be undone.', 'Delete page', () => { state.docs = state.docs.filter(x => x !== d); save(); rerender(); toast('Page deleted'); }); break; }
      case 'dev-msg-user': devMessageModal(t.dataset.id); break;
      case 'ann-clear': state.announcement = null; save(); rerender(); toast('Announcement removed'); break;
    }
  });

  /* ---------------- Delegated submits ---------------- */
  document.addEventListener('submit', e => {
    const f = e.target;
    if (f.id === 'loginForm') {
      e.preventDefault();
      const name = $('#lUser').value.trim(), p = $('#lPass').value, err = $('#lErr');
      if (!name || !p) { err.textContent = 'Enter your username or email and password.'; (!name ? $('#lUser') : $('#lPass')).focus(); return; }
      const u = acctByName(name) || state.accounts.find(a => a.email.toLowerCase() === name.toLowerCase());
      if (!u) { err.innerHTML = 'No account with that username or email. <a href="#/register">Register?</a>'; return; }
      if (u.password && u.password !== p) { err.textContent = 'That password is incorrect.'; return; }
      logIn(u, 'login_form');
    }
    if (f.id === 'registerForm') {
      e.preventDefault();
      const un = $('#gUser').value.trim(), em = $('#gEmail').value.trim(), pw = $('#gPass').value, pw2 = $('#gPass2').value, err = $('#gErr');
      if (!/^[A-Za-z0-9_]{3,24}$/.test(un)) { err.textContent = 'Usernames are 3–24 letters, numbers or underscores.'; return; }
      if (acctByName(un)) { err.textContent = 'That username is taken.'; return; }
      if (!/^\S+@\S+\.\S+$/.test(em)) { err.textContent = 'Enter a valid email address.'; return; }
      if (pw.length < 8) { err.textContent = 'Password must be at least 8 characters.'; return; }
      if (pw !== pw2) { err.textContent = 'The passwords don\'t match.'; return; }
      const nu = account({ id: uid('a_'), username: un, displayName: un, email: em, password: pw, created: todayISO() });
      state.accounts.push(nu);
      sendMessage(nu.id, 'VRCOE Team', 'Welcome to VRCOE!', 'Welcome aboard!\n\nStart by creating an avatar from the Projects tab. You can link an avatar ID from your VRChat account, or upload an FBX / .unitypackage file to get an estimate.', '#/doc/ranks');
      logIn(nu, 'register');
    }
    if (f.id === 'forgotForm') {
      e.preventDefault();
      const v = $('#rEmail').value.trim();
      if (!/^\S+@\S+\.\S+$/.test(v)) { $('#rErr').textContent = 'Enter a valid email address.'; return; }
      toast('If that email has an account, a reset link is on its way.'); location.hash = '#/dashboard';
    }
    if (f.id === 'linkForm') {
      e.preventDefault();
      const id = $('#avId').value.trim();
      if (!/^avtr_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) { $('#idErr').textContent = 'That doesn\'t look like an avatar ID. It should start with avtr_ followed by 32 letters/numbers in groups.'; return; }
      finishLink(id.toLowerCase());
    }
    if (f.id === 'uploadForm') { e.preventDefault(); finishUpload(); }
    if (f.id === 'devMsgForm') {
      e.preventDefault();
      const to = $('#dTo').value, s = $('#dSubj').value.trim(), b = $('#dBody').value.trim(), link = $('#dLink').value;
      if (!s || !b) { $('#dErr').textContent = 'Add a subject and a message.'; return; }
      const batch = uid('b');
      const targets = to === 'all' ? state.accounts.filter(a => a.role !== 'dev') : [acct(to)];
      targets.forEach(x => { const m = sendMessage(x.id, 'VRCOE Team', s, b, link); m.batch = batch; });
      save(); rerender(); toast(`Message sent to ${targets.length} account${targets.length > 1 ? 's' : ''}`);
    }
    if (f.id === 'devAnnForm') {
      e.preventDefault();
      const text = $('#annText').value.trim();
      if (!text) { $('#annErr').textContent = 'Write the announcement first.'; return; }
      state.announcement = { text, ts: Date.now() }; save(); rerender(); toast('Announcement published to every Home page');
    }
  });

  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#modalRoot').hidden) closeModal(); hideTip(); closeSidebar(); closeUserMenu(); } });

  route();
})();
