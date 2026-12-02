// Tiny, safe Markdown renderer for docs written by the team (HTML in the source is escaped).
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inline(s, base) {
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => `<img alt="${alt}" src="${link(src, base)}">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) => /^https?:/i.test(href) ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${txt}</a>` : `<a href="#" data-doc="${resolve(href, base)}">${txt}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|\W)\*([^*\s][^*]*)\*(?=\W|$)/g, '$1<em>$2</em>');
  return s;
}
function resolve(href, base) {
  if (/^(docs\/|\/)/.test(href)) return href.replace(/^\//, '');
  const parts = base.split('/'); parts.pop();
  for (const seg of href.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
}
const link = (src, base) => (/^https?:/i.test(src) ? '' : `/api/file?path=${encodeURIComponent(resolve(src, base))}`);
export function markdown(src, base = 'docs/sdlc/x.md') {
  const lines = String(src || '').replace(/\r/g, '').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n');
  const out = []; let list = null, code = null, table = null, para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '), base)}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closeTable = () => { if (table) { out.push(`<table>${table.join('')}</table>`); table = null; } };
  for (const raw of lines) {
    if (code !== null) { if (/^```/.test(raw)) { out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; } else code.push(raw); continue; }
    if (/^```/.test(raw)) { flushPara(); closeList(); closeTable(); code = []; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(raw);
    if (h) { flushPara(); closeList(); closeTable(); out.push(`<h${h[1].length}>${inline(h[2], base)}</h${h[1].length}>`); continue; }
    if (/^\|.*\|\s*$/.test(raw)) {
      flushPara(); closeList();
      if (/^\|\s*:?-{2,}/.test(raw)) continue;
      const cells = raw.trim().slice(1, -1).split('|').map((c) => inline(c.trim(), base));
      const tag = table ? 'td' : 'th'; table = table || [];
      table.push(`<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`); continue;
    }
    closeTable();
    const li = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (li) { flushPara(); const kind = /\d/.test(li[1]) ? 'ol' : 'ul'; if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inline(li[2].replace(/^\[( |x)\]\s*/i, (m, x) => (x.trim() ? '☑ ' : '☐ ')), base)}</li>`); continue; }
    if (/^>\s?/.test(raw)) { flushPara(); closeList(); out.push(`<blockquote>${inline(raw.replace(/^>\s?/, ''), base)}</blockquote>`); continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(raw)) { flushPara(); closeList(); out.push('<hr>'); continue; }
    if (!raw.trim()) { flushPara(); closeList(); continue; }
    closeList(); para.push(raw.trim());
  }
  flushPara(); closeList(); closeTable();
  if (code !== null) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  return out.join('\n');
}
