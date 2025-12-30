// ===== DOM =====
const inputEl  = document.getElementById('input');
const cardsEl  = document.getElementById('cards');
const statusEl = document.getElementById('status');
const diffEl   = document.getElementById('diff');

const targetEl = document.getElementById('target');
const chipsEl = document.getElementById('chips');
const chipHintEl = document.getElementById('chipHint');

// ===== Context Chips =====
const CONTEXT_TAGS = [
  "Urgent", "Time-sensitive", "Deadline today",
  "Reminder", "Follow-up", "Pending approval", "Awaiting response",
  "Escalation", "Delay impact", "Compliance-related",
  "First communication", "Sensitive topic", "Prior disagreement", "Appreciation / Thanks"
];

const selectedTags = new Set();
const MAX_TAGS = 3;

function renderChips() {
  if (!chipsEl) return;
  chipsEl.innerHTML = '';
  const atLimit = selectedTags.size >= MAX_TAGS;

  for (const tag of CONTEXT_TAGS) {
    const div = document.createElement('div');
    div.className = 'chip' + (selectedTags.has(tag) ? ' selected' : '');
    if (atLimit && !selectedTags.has(tag)) div.className += ' disabled';
    div.textContent = tag;

    div.onclick = () => {
      if (selectedTags.has(tag)) {
        selectedTags.delete(tag);
      } else {
        if (selectedTags.size >= MAX_TAGS) return;
        selectedTags.add(tag);
      }
      if (chipHintEl) chipHintEl.textContent = `Select up to 3 (${selectedTags.size} selected)`;
      renderChips();
    };

    chipsEl.appendChild(div);
  }
}

renderChips();
if (chipHintEl) chipHintEl.textContent = `Select up to 3 (${selectedTags.size} selected)`;

// ===== Target constraints =====
const TARGET_CONTEXT = {
  higher: "Audience is senior leadership. Be respectful, formal, concise, and non-confrontational. Avoid slang. Avoid commands. Use deferential but confident language. Keep it crisp.",
  peers: "Audience is peers. Be professional, direct, and collaborative. Avoid excessive deference. Maintain equality, clarity, and calm confidence.",
  subordinates: "Audience is subordinates. Be clear, structured, firm, and actionable. Avoid harshness. Use direct instructions with professionalism.",
  friends: "Audience is friends. Be casual, warm, and natural. Light tone is fine. Keep it short and friendly."
};

// ===== UI helpers =====
function setStatus(msg) { statusEl.textContent = msg; }

function makeWhyLine(targetKey, toneLabel, tags) {
  const who =
    targetKey === 'higher' ? 'senior leadership' :
    targetKey === 'peers' ? 'peers' :
    targetKey === 'subordinates' ? 'subordinates' : 'friends';

  const tagHint = tags.length
    ? ` while accounting for ${tags.slice(0, 2).join(" and ")}${tags.length > 2 ? " and more" : ""}`
    : '';

  // One sentence. No AI jargon.
  return `Shaped to suit communication with ${who}${tagHint}, maintaining a ${toneLabel.toLowerCase()} tone.`;
}

function makeCard(label) {
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `
    <div class="tone">
      <span>${label}</span>
      <span class="muted" data-ms>-</span>
    </div>
    <div class="out muted"></div>

    <div style="margin-top:8px; font-size:12px; color:#666;">
      <span style="font-style:italic;">Why this version?</span>
      <span class="why"></span>
    </div>

    <div class="diff muted" style="margin-top:6px;display:none;"></div>
  `;
  cardsEl.appendChild(div);
  return div;
}

function simpleDiff(src, out) {
  // ultra-light word diff (good enough for demo)
  const s = src.split(/\s+/), o = out.split(/\s+/);
  let i = 0, j = 0, html = [];
  while (i < s.length && j < o.length) {
    if (s[i] === o[j]) { html.push(s[i]); i++; j++; continue; }
    if (!s.includes(o[j])) { html.push(`<ins>${o[j]}</ins>`); j++; continue; }
    if (!o.includes(s[i])) { html.push(`<del>${s[i]}</del>`); i++; continue; }
    html.push(`<ins>${o[j]}</ins>`); j++;
  }
  while (j < o.length) html.push(`<ins>${o[j++]}</ins>`);
  while (i < s.length) html.push(`<del>${s[i++]}</del>`);
  return html.join(' ').replace(/\s+(<\/(ins|del)>)/g, '$1');
}

// ===== Chrome Built-in AI: Rewriter singleton per popup lifetime =====
let rewriterPromise = null;
let rewriterInstance = null;

async function ensureAvailabilityWithGesture() {
  if (!('Rewriter' in self)) throw new Error('Rewriter API not supported.');
  const a = await Rewriter.availability();
  if (a === 'unavailable') throw new Error('Gemini Nano unavailable.');

  // One-time model download inside user gesture window
  if (a === 'downloadable' || a === 'downloading') {
    setStatus('Model downloading… (one-time)');
    const tmp = await Rewriter.create({
      format: 'plain-text',
      sharedContext: 'download trigger'
    });

    await new Promise(res => {
      tmp.addEventListener('downloadprogress', e => {
        // e.loaded in [0..1]
        if (e.loaded === 1) res();
      });
    });
    tmp.destroy?.();
  }
}

async function getRewriter() {
  if (rewriterInstance) return rewriterInstance;
  if (!rewriterPromise) {
    rewriterPromise = (async () => {
      await ensureAvailabilityWithGesture();
      return await Rewriter.create({
        format: 'plain-text',
        sharedContext: 'Workplace communication rewriting.'
      });
    })();
  }
  rewriterInstance = await rewriterPromise;
  return rewriterInstance;
}

// ===== Tones & prompts =====
const TONES = [
  { tone: 'Assertive',    ctx: 'Rewrite assertively. Clear, direct, concise.' },
  { tone: 'Professional', ctx: 'Rewrite professionally. Formal, respectful, concise.' },
  { tone: 'Empathetic',   ctx: 'Rewrite with empathy. Warm, supportive, concise.' },
  { tone: 'Friendly',     ctx: 'Rewrite friendly. Casual, upbeat, concise.' }
];

function trimInput(s) { return s.length > 220 ? s.slice(0, 220) : s; }

// ===== Main action: parallel rewrites with incremental render + timing delta =====
async function doRewrite() {
  let src = inputEl.value.trim();
  if (!src) { setStatus('Paste or Grab selection first.'); return; }
  src = trimInput(src);

  const targetKey = (targetEl?.value || 'peers');
  const targetContext = TARGET_CONTEXT[targetKey] || TARGET_CONTEXT.peers;

  const tags = Array.from(selectedTags);
  const tagContext = tags.length
    ? `Context tags selected: ${tags.join(", ")}. Apply these as constraints (do not mention them verbatim).`
    : `No context tags selected.`;

  const SAFETY = "Keep meaning. Never invent facts, dates, commitments, or promises. Remove rudeness. Be precise.";

  try {
    setStatus('Rewriting…');
    cardsEl.innerHTML = '';

    // Prepare cards upfront so each job can fill its own card as it finishes
    const cards = {};
    for (const t of TONES) cards[t.tone] = makeCard(t.tone);

    const rewriter = await getRewriter();

    const t0 = performance.now();
    let lastFinish = t0;

    const jobs = TONES.map(async (t) => {
      const callStart = performance.now();

      // Combine: safety + target + tags + tone (tone must not violate constraints)
      const fullContext =
        `${SAFETY}\n` +
        `${targetContext}\n` +
        `${tagContext}\n` +
        `${t.ctx}\n` +
        `Apply the selected tone faithfully, but never violate target or context constraints. Keep it under 200 characters.`;

      const output = await rewriter.rewrite(src, { context: fullContext });

      const callEnd = performance.now();
      const perCardMs = (callEnd - callStart) | 0;
      const deltaMs   = (callEnd - lastFinish) | 0;
      lastFinish = callEnd;

      const card = cards[t.tone];
      const outEl = card.querySelector('.out');
      outEl.classList.remove('muted');
      outEl.textContent = output;

      card.querySelector('[data-ms]').textContent = `${perCardMs}ms (+${deltaMs}ms)`;

      // Why line (one sentence)
      const why = makeWhyLine(targetKey, t.tone, tags);
      card.querySelector('.why').textContent = why;

      // Optional diff per card
      const diffBox = card.querySelector('.diff');
      if (diffEl?.checked) {
        diffBox.style.display = 'block';
        diffBox.classList.remove('muted');
        diffBox.innerHTML = simpleDiff(src, output);
      } else {
        diffBox.style.display = 'none';
      }
    });

    Promise.allSettled(jobs).then(() => setStatus('Done.'));
  } catch (e) {
    setStatus('Error: ' + (e?.message || e));
    console.error(e);
  }
}

document.getElementById('rewrite').onclick = doRewrite;

// ===== Grab selection (robust: all frames fallback) =====
document.getElementById('grab').onclick = async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // 1) Try messaging the top frame content script
    let resp = null;
    try {
      resp = await chrome.tabs.sendMessage(tab.id, { type: 'MM_GRAB_SELECTION' });
    } catch (_) { /* ignore; fallback */ }

    // 2) If empty or failed, execute across ALL frames and pick first non-empty
    if (!resp || !resp.ok || !resp.text) {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => {
          try {
            const sel = window.getSelection?.().toString() || '';
            if (sel) return sel;

            const ae = document.activeElement;
            if (ae && 'value' in ae) {
              const start = ae.selectionStart ?? 0, end = ae.selectionEnd ?? 0;
              if (end > start) return ae.value.slice(start, end);
              return ae.value || '';
            }
            if (ae && ae.isContentEditable) {
              const s = window.getSelection?.().toString() || '';
              return s || (ae.innerText || '');
            }
            return '';
          } catch { return ''; }
        }
      });

      const first = (results || []).map(r => r.result).find(t => t && t.trim().length > 0) || '';
      resp = { ok: true, text: first };
    }

    const grabbed = (resp.text || '').trim();
    inputEl.value = grabbed.slice(0, 220);
    setStatus(grabbed ? 'Grabbed.' : 'Nothing selected; field was empty.');
  } catch (e) {
    setStatus('Grab failed: ' + (e?.message || e));
    console.error(e);
  }
};

// ===== Replace with chosen card text =====
async function replaceWith(text) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [text],
    func: (replacement) => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && sel.toString()) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode(replacement));
      } else if (document.activeElement && 'value' in document.activeElement) {
        document.activeElement.value = replacement;
      } else {
        alert('No selection or editable field focused.');
      }
    }
  });
}

document.getElementById('replace').onclick = async () => {
  const chosen = cardsEl.querySelector('.card.selected .out')?.textContent
              || cardsEl.querySelector('.card .out')?.textContent;
  if (!chosen) { setStatus('Rewrite first, then click a card.'); return; }
  try {
    await replaceWith(chosen);
    setStatus('Replaced in page.');
  } catch (e) {
    setStatus('Replace failed: ' + (e?.message || e));
    console.error(e);
  }
};

// ===== Card selection + Double-click to replace =====
cardsEl.addEventListener('click', (e) => {
  const c = e.target.closest('.card'); if (!c) return;
  cardsEl.querySelectorAll('.card').forEach(x => x.classList.remove('selected'));
  c.classList.add('selected');
});

cardsEl.addEventListener('dblclick', async (e) => {
  const c = e.target.closest('.card'); if (!c) return;
  const text = c.querySelector('.out')?.textContent || '';
  if (!text) return;
  try {
    await replaceWith(text);
    setStatus('Replaced in page.');
  } catch (err) {
    setStatus('Replace failed: ' + (err?.message || err));
    console.error(err);
  }
});

// ===== Diff toggle re-render =====
if (diffEl) {
  diffEl.onchange = () => {
    const src = inputEl.value.trim();
    document.querySelectorAll('.card').forEach(c => {
      const out = c.querySelector('.out')?.textContent || '';
      const box = c.querySelector('.diff');
      if (!box) return;
      if (diffEl.checked && out) {
        box.style.display = 'block';
        box.classList.remove('muted');
        box.innerHTML = simpleDiff(src, out);
      } else {
        box.style.display = 'none';
      }
    });
  };
}
