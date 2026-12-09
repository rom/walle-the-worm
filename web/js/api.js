// Client of the server API (see docs/DESIGN.md, "HTTP API").
async function req(path, body) {
  const opt = body === undefined ? { headers: { Accept: 'application/json' } }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(path, { ...opt, signal: ctl.signal, credentials: 'same-origin', cache: 'no-store' });
    let data = null;
    try { data = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw Object.assign(new Error((data && data.error) || `HTTP ${r.status}`), { status: r.status });
    return data;
  } finally { clearTimeout(timer); }
}

export const api = {
  config: () => req('/api/config'),
  scores: (difficulty) => req('/api/scores?difficulty=' + encodeURIComponent(difficulty)),
  tables: () => req('/api/scores/tables'),
  round: (difficulty, level) => req('/api/round', { difficulty, level }),
  submit: (s) => req('/api/scores', s),
};
