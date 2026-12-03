// Render the office's Markdown subset. Escape source text and attributes at insertion.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const INLINE = /`([^`]+)`|(!?)\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|(?<!\w)\*([^*\s][^*]*)\*(?!\w)/g;
const LABEL = /`([^`]+)`|\*\*([^*]+)\*\*|(?<!\w)\*([^*\s][^*]*)\*(?!\w)/g;

function format(source, pattern, render) {
  let html = '';
  let offset = 0;
  for (const match of source.matchAll(pattern)) {
    html += esc(source.slice(offset, match.index)) + render(match);
    offset = match.index + match[0].length;
  }
  return html + esc(source.slice(offset));
}

function embellish(text) {
  return format(text, LABEL, ([, code, bold, italic]) => {
    if (code !== undefined) return `<code>${esc(code)}</code>`;
    if (bold !== undefined) return `<strong>${esc(bold)}</strong>`;
    return `<em>${esc(italic)}</em>`;
  });
}

function inline(source, base) {
  return format(source, INLINE, ([, code, image, label, href, bold, italic]) => {
    if (code !== undefined) return `<code>${esc(code)}</code>`;
    if (bold !== undefined) return `<strong>${esc(bold)}</strong>`;
    if (italic !== undefined) return `<em>${esc(italic)}</em>`;

    const document = resolveDocument(href, base);
    if (image) return document
      ? `<img alt="${esc(label)}" src="/api/file?path=${encodeURIComponent(document)}">`
      : esc(label);

    if (/^https?:\/\//i.test(href)) {
      try {
        const url = new URL(href);
        return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${embellish(label)}</a>`;
      } catch {
        return embellish(label);
      }
    }
    if (document) return `<a href="#" data-doc="${esc(document)}">${embellish(label)}</a>`;
    return embellish(label);
  });
}

function resolveDocument(href, base) {
  if (/^[a-z][a-z\d+.-]*:|^\/\/|[\\\u0000-\u001f]/i.test(href)) return null;
  const absolute = /^(docs\/|\/)/.test(href);
  const segments = absolute ? href.split('/') : [...base.split('/').slice(0, -1), ...href.split('/')];
  const parts = [];
  for (const segment of segments) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') parts.push(segment);
  }
  const document = parts.join('/');
  return document.startsWith('docs/sdlc/') ? document : null;
}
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
