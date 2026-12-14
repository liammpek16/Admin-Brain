// Render a briefing note's markdown to safe HTML for the HUD (marked, with raw HTML escaped,
// only http(s) links, no images). Obsidian bits are tidied: [[wikilinks]] → bold names,
// callouts → a bold heading line, <!-- comments --> dropped.

import { Marked } from 'marked';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const marked = new Marked({
  gfm: true,
  renderer: {
    html({ text }) { return esc(text); },
    image() { return ''; },
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      return /^https?:\/\//i.test(href || '') ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
    },
  },
});

export function prepareMarkdown(md) {
  return String(md || '')
    .replace(/\r\n/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '**$2**')
    .replace(/\[\[([^\]]+)\]\]/g, '**$1**')
    .replace(/^>\s*\[!\w+\]\s*(.*)$/gm, (_, title) => `> **${title || 'Note'}**`);
}

/** Markdown body (no frontmatter) → HTML string safe to put in the page. */
export function renderBriefingHtml(md) {
  return marked.parse(prepareMarkdown(md));
}
