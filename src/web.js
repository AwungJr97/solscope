// SolScope web UI — tiny zero-dependency HTTP server.
//   node src/web.js [port]        (default 3000)
//   GET /                        form
//   GET /memo?token=bonk         memo as HTML
//   GET /memo?token=bonk&format=json   memo as JSON
// Same engine as the CLI; the web UI is a thin wrapper for the demo video.

const http = require('node:http');
const { resolve } = require('./resolve');
const { buildMemo, renderMarkdown } = require('./memo');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Minimal Markdown -> HTML for the subset renderMarkdown produces.
function mdToHtml(md) {
  const lines = md.split('\n');
  const out = [];
  let inTable = false;
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (/^:?-{3,}/.test(cells[0] || '')) continue; // separator row
      if (!inTable) { out.push('<table>'); inTable = true; }
      const tag = out[out.length - 1] === '<table>' ? 'th' : 'td';
      out.push(`<tr>${cells.map((c) => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`);
      continue;
    }
    if (inTable) { out.push('</table>'); inTable = false; }
    if (line.startsWith('# ')) out.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line.startsWith('## ')) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.startsWith('- ')) out.push(`<li>${inline(line.slice(2))}</li>`);
    else if (line.startsWith('&gt;') || line.startsWith('> ')) out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    else if (line.trim() === '') out.push('');
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (inTable) out.push('</table>');
  return out.join('\n');
}

const page = (body) => `<!doctype html><html><head><meta charset="utf-8">
<title>SolScope — Solana Token Due-Diligence Agent</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#111;line-height:1.5}
h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:1.6rem;border-bottom:1px solid #ddd;padding-bottom:.3rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{border:1px solid #ddd;padding:.35rem .5rem;text-align:left}
th{background:#f5f5f5}code{background:#f0f0f0;padding:.1rem .3rem;border-radius:3px;font-size:.85em}
blockquote{border-left:3px solid #888;margin:1rem 0;padding:.2rem .8rem;color:#555}
input,select{font-size:1rem;padding:.5rem}button{font-size:1rem;padding:.5rem 1rem;cursor:pointer}
.muted{color:#666;font-size:.85rem}
</style></head><body>${body}</body></html>`;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page(`<h1>SolScope</h1>
<p>Solana token due-diligence agent. Enter a ticker (e.g. <code>bonk</code>, <code>sol</code>) or a Solana mint address.</p>
<form action="/memo" method="get">
<input name="token" placeholder="bonk or mint address" size="52" required>
<select name="days"><option value="30">30 days</option><option value="7">7 days</option><option value="90">90 days</option></select>
<button type="submit">Research</button></form>
<p class="muted">Every figure is traced to CoinGecko data or Solana onchain state. ` +
`Onchain pools and top holders unlock with <code>COINGECKO_API_KEY</code> (Analyst plan).</p>`));
      return;
    }
    if (url.pathname === '/memo') {
      const token = url.searchParams.get('token') || '';
      const days = Number(url.searchParams.get('days') || 30);
      const format = url.searchParams.get('format') || 'html';
      const identity = await resolve(token);
      const memo = await buildMemo(identity, { days });
      if (format === 'json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(memo, null, 2));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page(`<p><a href="/">← New research</a> · <a href="/memo?token=${encodeURIComponent(token)}&days=${days}&format=json">JSON</a></p>` + mdToHtml(renderMarkdown(memo))));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page(`<h1>Error</h1><p>${esc(e.message)}</p><p><a href="/">← Back</a></p>`));
  }
});

server.listen(PORT, () => console.log(`SolScope web UI at http://localhost:${PORT}`));
