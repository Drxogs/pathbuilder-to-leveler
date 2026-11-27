// Pathbuilder → Leveler bookmark.
// Run on pathbuilder2e.com with a character open. It runs Pathbuilder's own Export JSON,
// reads each skill slot in the level list (the picks the export leaves out), then offers to
// open the converter with the character loaded, or to save it as one file.
// build-bookmarklet.mjs turns this file into the javascript: link in bookmarklet.txt.
(async () => {
  const CONVERTER = 'https://drxogs.github.io/pathbuilder-to-leveler/';
  const CONVERTER_ORIGIN = 'https://drxogs.github.io';
  if (!/pathbuilder2e\.com/.test(location.hostname)) { alert('Open your character in Pathbuilder 2e (pathbuilder2e.com), then click this bookmark.'); return; }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const RANKS = { untrained: 0, trained: 1, expert: 2, master: 3, legendary: 4 };
  const SLOT_RE = /^(?:\d+\s+)?(Skill Training|Skill Increase|Intelligence|Deity Skill|Skill)$/i;
  const leaf = (root, re) => [...root.querySelectorAll('*')].find((e) => e.childElementCount === 0 && re.test(e.textContent.trim()));
  const old = document.getElementById('pb2l-box'); if (old) old.remove();
  const box = document.createElement('div');
  box.id = 'pb2l-box';
  box.style.cssText = 'position:fixed;z-index:2147483647;top:16px;right:16px;max-width:340px;background:#1c1f29;color:#e7e9f0;border:1px solid #8e2236;border-radius:6px;padding:12px 14px;font:14px system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.5);display:grid;gap:10px';
  const msg = document.createElement('div');
  box.appendChild(msg);
  const say = (t) => { msg.textContent = t; };
  const button = (label, primary) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = `font:600 14px system-ui,sans-serif;padding:7px 12px;border-radius:4px;cursor:pointer;border:1px solid #e0788a;${primary ? 'background:#8e2236;color:#fff' : 'background:transparent;color:#e0788a'}`;
    return b;
  };
  document.body.appendChild(box);
  try {
    const sections = [...document.querySelectorAll('.subtitle-build')];
    if (!sections.length) throw new Error('No character is open. Load a character first, then click the bookmark again.');

    // 1. Pathbuilder's own Export JSON, then fetch that JSON by its ID
    say('Exporting the character from Pathbuilder…');
    const exportLink = [...document.querySelectorAll('.sidenav-link')].find((e) => e.textContent.trim() === 'Export JSON');
    if (!exportLink) throw new Error("Couldn't find Pathbuilder's Export JSON menu item.");
    exportLink.click();
    let modal = null;
    for (let i = 0; i < 150 && !modal; i++) { await wait(100); modal = [...document.querySelectorAll('.modal-content')].find((m) => m.offsetParent && /JSON ID/i.test(m.innerText)); }
    if (!modal) throw new Error('Pathbuilder did not finish exporting. Try again in a moment.');
    const id = (modal.innerText.match(/JSON ID\s*(\d+)/i) || [])[1];
    const finishedExport = leaf(modal, /^Finished$/i);
    if (finishedExport) finishedExport.click();
    if (!id) throw new Error("Couldn't read the JSON ID from Pathbuilder's export window.");
    const res = await fetch(`/json.php?id=${id}`);
    const exported = JSON.parse(await res.text());
    if (!exported || !exported.build) throw new Error('Pathbuilder returned an empty export.');
    await wait(300);

    // 2. Exact skill picks from each slot in the level list
    const header = [...document.querySelectorAll('.button-active-build')].map((e) => e.textContent.trim()).find((t) => /\s-\s.+\s\d+$/.test(t)) || '';
    const classLevel = header.split(' - ').pop();
    const levelLabel = leaf(document, /^Level$/);
    const charLevel = Number(levelLabel && levelLabel.nextElementSibling && levelLabel.nextElementSibling.textContent) || Number(exported.build.level) || 20;
    const visibleModal = () => [...document.querySelectorAll('.modal-content')].find((m) => m.offsetParent && m.querySelector('.prof-layout'));
    const slots = [];
    for (const h of sections) {
      const level = Number((h.textContent.match(/Level\s+(\d+)/) || [])[1]);
      if (!level || level > charLevel) continue;
      const aside = h.closest('aside'); if (!aside) continue;
      const buttons = [...aside.querySelectorAll('.cogButton')].filter((b) => !b.classList.contains('hidden') && SLOT_RE.test(b.innerText.trim().replace(/\s+/g, ' ')));
      for (const b of buttons) {
        const slot = b.innerText.trim().replace(/^\d+\s+/, '').replace(/\s+/g, ' ');
        say(`Reading level ${level}: ${slot}…`);
        b.click();
        let m = null;
        for (let i = 0; i < 30 && !m; i++) { await wait(100); m = visibleModal(); }
        if (!m) { slots.push({ level, slot, picks: [], error: 'did not open' }); continue; }
        const picks = [...m.querySelectorAll('.prof-layout')].filter((r) => { const n = r.querySelector('.prof-name'); return n && n.classList.contains('prof-selected'); }).map((r) => {
          const name = r.querySelector('.prof-name').textContent.replace(/\s*[+-]\d+\s*$/, '').trim();
          const imgEl = r.querySelector('.prof-img');
          const img = ((imgEl && imgEl.getAttribute('src')) || '').split('/').pop();
          return { skill: name, rank: RANKS[(img.match(/proficiency_(\w+)/) || [])[1]] ?? null };
        });
        slots.push({ level, slot, picks });
        const finished = leaf(m, /^(Finished|Done|Close)$/i);
        if (finished) finished.click();
        for (let i = 0; i < 20 && visibleModal(); i++) await wait(100);
        await wait(150);
      }
    }

    // 3. The character plus its picks, ready to hand to the converter or save
    const name = String(exported.build.name || '').trim();
    exported.levelerPicks = { format: 'pathbuilder-picks', version: 1, name, classLevel, level: charLevel, jsonId: id, readAt: new Date().toISOString(), slots };
    const base = /^unknown adventurer$/i.test(name) ? '' : name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '');
    const fileName = `${base || 'LevelerImport'}.json`;
    const n = slots.reduce((t, s) => t + s.picks.length, 0);
    say(`Ready: ${name || 'this character'} with ${n} skill picks.`);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const open = button('Open in converter', true);
    const save = button('Save file', false);
    const close = button('Close', false);
    row.append(open, save, close);
    box.appendChild(row);

    let received = false;
    let win = null;
    const send = () => { if (win && !win.closed && !received) win.postMessage({ type: 'pb2l-character', fileName, data: exported }, CONVERTER_ORIGIN); };
    window.addEventListener('message', (e) => {
      if (e.origin !== CONVERTER_ORIGIN) return;
      if (e.data && e.data.type === 'pb2l-ready') send();
      if (e.data && e.data.type === 'pb2l-received') { received = true; say(`Sent ${name || 'the character'} to the converter.`); setTimeout(() => box.remove(), 4000); }
    });
    open.addEventListener('click', () => {
      win = window.open(CONVERTER, 'pb2leveler');
      if (!win) { say('Your browser blocked the new tab. Allow pop-ups for pathbuilder2e.com, or use Save file.'); return; }
      say('Opening the converter…');
      const timer = setInterval(() => { if (received || !win || win.closed) clearInterval(timer); else send(); }, 500);
    });
    save.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
      a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      say(`Saved ${fileName} to your downloads. Drop it into the converter at ${CONVERTER}`);
    });
    close.addEventListener('click', () => box.remove());
  } catch (e) {
    say(`Couldn't finish: ${e.message}`);
    const close = button('Close', false);
    close.addEventListener('click', () => box.remove());
    box.appendChild(close);
  }
})();
