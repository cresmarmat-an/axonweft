import type { ChatArtifact, ChatMessage } from '../types/domain';

/*
    Extract previewable interactive artifacts (HTML, SVG, Mermaid diagrams,
    Markdown docs, or substantial standalone code blocks) from a chat message.
*/
export function extractArtifactsFromMessage(msg: ChatMessage): ChatArtifact[] {
  const text = msg.text || '';
  if (!text.trim()) return [];

  const found: ChatArtifact[] = [];
  let idx = 0;

  /* 1. Explicit <axonweft-artifact title="..." type="...">...</axonweft-artifact> tags */
  const tagRe = /<axonweft-artifact\s+([^>]+)>([\s\S]*?)<\/axonweft-artifact>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text)) !== null) {
    const attrs = m[1] || '';
    const content = (m[2] || '').trim();
    if (!content) continue;
    const titleMatch = /title="([^"]+)"/i.exec(attrs);
    const typeMatch = /type="([^"]+)"/i.exec(attrs);
    const rawType = (typeMatch?.[1] || 'html').toLowerCase();
    const kind = normalizeArtifactKind(rawType);
    idx += 1;
    found.push({
      id: `${msg.id}-art-${idx}`,
      messageId: msg.id,
      title: titleMatch?.[1] || `Preview ${idx}`,
      kind,
      language: rawType,
      content,
      version: 1,
      createdAt: msg.timestamp,
    });
  }

  /* 2. Fenced code blocks for html, svg, mermaid, markdown, or rich TSX/JSX components */
  const fenceRe = /```([a-zA-Z0-9_-]+)?\r?\n([\s\S]*?)```/g;
  while ((m = fenceRe.exec(text)) !== null) {
    const lang = (m[1] || '').toLowerCase();
    const body = (m[2] || '').trim();
    if (body.length < 40) continue;

    const isPreviewable =
      lang === 'html' ||
      lang === 'svg' ||
      lang === 'mermaid' ||
      (lang === 'markdown' && body.length >= 160) ||
      (lang === 'md' && body.length >= 160) ||
      ((lang === 'tsx' || lang === 'jsx') && body.length >= 180);

    if (!isPreviewable) continue;
    idx += 1;
    const kind = normalizeArtifactKind(lang);
    const title = inferArtifactTitle(kind, lang, body, idx);
    found.push({
      id: `${msg.id}-art-${idx}`,
      messageId: msg.id,
      title,
      kind,
      language: lang || kind,
      content: body,
      version: 1,
      createdAt: msg.timestamp,
    });
  }

  return found;
}

function normalizeArtifactKind(raw: string): ChatArtifact['kind'] {
  if (raw === 'html' || raw === 'htm') return 'html';
  if (raw === 'svg') return 'svg';
  if (raw === 'mermaid') return 'mermaid';
  if (raw === 'md' || raw === 'markdown') return 'markdown';
  return 'code';
}

function inferArtifactTitle(
  kind: ChatArtifact['kind'],
  lang: string,
  body: string,
  idx: number
): string {
  if (kind === 'html') {
    const t = /<title>([^<]+)<\/title>/i.exec(body) || /<h1[^>]*>([^<]+)<\/h1>/i.exec(body);
    if (t?.[1]?.trim()) return t[1].trim().slice(0, 48);
    return `Interactive Page ${idx}`;
  }
  if (kind === 'svg') return `Vector Graphic ${idx}`;
  if (kind === 'mermaid') return `Diagram ${idx}`;
  if (kind === 'markdown') {
    const h = /^#\s+(.+)$/m.exec(body);
    if (h?.[1]?.trim()) return h[1].trim().slice(0, 48);
    return `Document ${idx}`;
  }
  return `${lang.toUpperCase()} Snippet ${idx}`;
}

const DARK_IFRAME_BASE_CSS = `
  html, body { color-scheme: dark; }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(149, 165, 194, 0.28); border-radius: 9999px; }
`;

/*
    Build a self-contained sandboxed HTML document for rendering HTML, SVG, or
    Mermaid flowcharts offline without requiring external CDN scripts.
*/
const INSPECT_ELEMENT_SCRIPT = `<script>
(function(){
  var hl = document.createElement('div');
  hl.style.cssText = 'position:fixed;pointer-events:none;z-index:999999;border:1.5px solid #4ad8ff;background:rgba(74,216,255,0.14);border-radius:4px;display:none;';
  document.documentElement.appendChild(hl);
  document.addEventListener('mousemove', function(e){
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === hl || el === document.documentElement || el === document.body) { hl.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    hl.style.display = 'block';
    hl.style.left = r.left + 'px';
    hl.style.top = r.top + 'px';
    hl.style.width = r.width + 'px';
    hl.style.height = r.height + 'px';
  }, true);
  document.addEventListener('click', function(e){
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === hl) return;
    e.preventDefault();
    e.stopPropagation();
    var cls = typeof el.className === 'string' ? el.className.trim().slice(0, 80) : '';
    var txt = (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    window.parent.postMessage({
      type: 'axonweft-inspect-element',
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      className: cls,
      text: txt
    }, '*');
  }, true);
})();
</script>`;

export function buildArtifactSrcDoc(artifact: ChatArtifact, inspectMode = false): string {
  const injectInspect = (html: string) => {
    if (!inspectMode) return html;
    if (html.includes('</body>')) return html.replace('</body>', `${INSPECT_ELEMENT_SCRIPT}</body>`);
    return `${html}${INSPECT_ELEMENT_SCRIPT}`;
  };
  if (artifact.kind === 'html') {
    const lower = artifact.content.toLowerCase();
    if (lower.includes('<html') || lower.includes('<!doctype')) {
      return injectInspect(artifact.content);
    }
    return injectInspect(`<!doctype html><html><head><meta charset="utf-8"/><style>${DARK_IFRAME_BASE_CSS}body{margin:0;padding:18px;font-family:system-ui,-apple-system,sans-serif;background:#0b1019;color:#eef5ff;}</style></head><body>${artifact.content}</body></html>`);
  }

  if (artifact.kind === 'svg') {
    return injectInspect(`<!doctype html><html><head><meta charset="utf-8"/><style>${DARK_IFRAME_BASE_CSS}html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#0b1019;color:#eef5ff;overflow:hidden;}svg{max-width:94%;max-height:94%;height:auto;}</style></head><body>${artifact.content}</body></html>`);
  }

  if (artifact.kind === 'mermaid') {
    const svg = renderSimpleMermaidSvg(artifact.content);
    return injectInspect(`<!doctype html><html><head><meta charset="utf-8"/><style>${DARK_IFRAME_BASE_CSS}html,body{margin:0;min-height:100%;padding:24px 18px;box-sizing:border-box;background:#0b1019;color:#eef5ff;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;overflow:auto;}svg{max-width:100%;height:auto;display:block;}</style></head><body>${svg}</body></html>`);
  }

  const escaped = artifact.content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html><html><head><meta charset="utf-8"/><style>${DARK_IFRAME_BASE_CSS}body{margin:0;padding:18px;background:#0b1019;color:#dbe7ff;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;line-height:1.55;white-space:pre-wrap;}</style></head><body>${escaped}</body></html>`;
}

/*
    Lightweight offline Mermaid flowchart renderer that draws crisp rounded
    SVG nodes and clean directed arrows so diagrams render instantly offline.
*/
function renderSimpleMermaidSvg(source: string): string {
  const edges: { from: string; to: string; label?: string }[] = [];
  const labels = new Map<string, string>();
  const order: string[] = [];

  const registerNode = (rawId: string, rawLabel?: string) => {
    const id = rawId.trim();
    if (!id) return;
    if (!order.includes(id)) order.push(id);
    if (rawLabel && rawLabel.trim()) {
      labels.set(id, rawLabel.trim().replace(/^["'`]|["'`]$/g, ''));
    } else if (!labels.has(id)) {
      labels.set(id, id);
    }
  };

  for (const line of source.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('%%') || /^(graph|flowchart|sequenceDiagram)\b/i.test(t)) continue;
    const arrow = /^([A-Za-z0-9_-]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?\s*(?:-->|->|--\s*([^>-]+)\s*-->)\s*(?:\|([^|]+)\|\s*)?([A-Za-z0-9_-]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/.exec(t);
    if (arrow) {
      const fromId = arrow[1];
      const fromLbl = arrow[2] || arrow[3] || arrow[4];
      const edgeLbl = arrow[5] || arrow[6];
      const toId = arrow[7];
      const toLbl = arrow[8] || arrow[9] || arrow[10];
      registerNode(fromId, fromLbl);
      registerNode(toId, toLbl);
      edges.push({ from: fromId, to: toId, label: edgeLbl?.trim() });
    }
  }

  if (order.length === 0) {
    const esc = source.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<pre style="white-space:pre-wrap;color:#95a5c2;font-size:12px">${esc}</pre>`;
  }

  const boxW = 240;
  const boxH = 48;
  const gapY = 44;
  const padX = 48;
  const padY = 24;
  const pos = new Map<string, { x: number; y: number }>();
  order.forEach((id, i) => {
    pos.set(id, { x: padX, y: padY + i * (boxH + gapY) });
  });

  const width = padX * 2 + boxW;
  const height = padY * 2 + order.length * boxH + Math.max(0, order.length - 1) * gapY;

  const edgeSvg = edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return '';
      const x1 = a.x + boxW / 2;
      const y1 = a.y + boxH;
      const x2 = b.x + boxW / 2;
      const y2 = b.y - 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const lbl = e.label
        ? `<text x="${mx + 8}" y="${my + 3}" fill="#95a5c2" font-size="11" text-anchor="start">${e.label.replace(/</g, '&lt;')}</text>`
        : '';
      return `<path d="M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}" fill="none" stroke="#4ad8ff" stroke-opacity="0.78" stroke-width="1.8" marker-end="url(#arr)"/>${lbl}`;
    })
    .join('');

  const nodeSvg = order
    .map((id, idx) => {
      const p = pos.get(id)!;
      const lbl = (labels.get(id) || id).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const isTerminal = idx === 0 || idx === order.length - 1;
      const fill = isTerminal ? '#16283f' : '#141e30';
      const stroke = isTerminal ? '#4ad8ff' : '#38bdf8';
      return `<g transform="translate(${p.x},${p.y})"><rect width="${boxW}" height="${boxH}" rx="13" fill="${fill}" stroke="${stroke}" stroke-opacity="${isTerminal ? '0.62' : '0.32'}" stroke-width="1.25"/><text x="${boxW / 2}" y="${boxH / 2 + 4.5}" fill="#eef5ff" font-size="13" font-weight="500" text-anchor="middle">${lbl.slice(0, 30)}</text></g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#4ad8ff"/></marker></defs>${edgeSvg}${nodeSvg}</svg>`;
}
