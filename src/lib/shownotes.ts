// Show notes for an episode page, from a swappable source.
// Each source is one function below. The order is set in content/podcast.json ("showNotes"), and an episode
// can pick its own with "showNotes" in its entry. To add Substack later: write a `substack` source that
// returns { html, text, from: 'substack', url } for an episode (or null), add it to `sources`, then put
// "substack" first in content/podcast.json. The episode page itself does not change.
import { ORIGIN } from './site';

export interface Notes { html: string; text: string; from: string; url?: string }
export interface NotesInput {
  slug: string; epName: string;
  rss: { html: string; text: string };
  youtube?: { id: string; description: string };
}
type Source = (ep: NotesInput) => Notes | null;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const OLD_SITE = /https?:\/\/creatingyourladder\.podcast\.di-rico\.com\/?/gi;
const TS = /^(\d{1,2}:)?\d{1,2}:\d{2}$/;
const secs = (t: string) => t.split(':').map(Number).reduce((a, n) => a * 60 + n, 0);

/** Plain text (a YouTube description) to the same simple HTML the RSS show notes use: p, br, strong, ul, li, a. */
export function plainToHtml(src: string, ep: NotesInput, videoId?: string): string {
  let t = src.replace(/[⁠​\r]/g, '').replace(OLD_SITE, ORIGIN + '/podcast/');
  // Chapter lists that run two timestamps onto one line get one per line.
  t = t.replace(/([^\s\n])[ \t]+(?=(?:\d{1,2}:)?\d{1,2}:\d{2}[ \t])/g, '$1\n');
  const attrs = (platform: string) => ` rel="noopener" data-listen="${platform}" data-ep="${esc(ep.slug)}" data-ep-name="${esc(ep.epName)}"`;
  const inline = (line: string) => esc(line)
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, (u) => `<a href="${u}" rel="noopener">${u}</a>`)
    .replace(/(^|[\s(])([\w.+-]+@[\w-]+\.[\w.]+[a-z])/gi, (_, pre, m) => `${pre}<a href="mailto:${m}">${m}</a>`);
  const chapter = (line: string) => {
    const m = line.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2})\s+(.*)$/);
    if (!m) return inline(line);
    const stamp = videoId ? `<a href="https://www.youtube.com/watch?v=${videoId}&amp;t=${secs(m[1])}s"${attrs('youtube')}>${m[1]}</a>` : m[1];
    return `${stamp} ${inline(m[2])}`;
  };
  const isHeading = (l: string) => l.length <= 40 && !/[.!?,]$/.test(l) && !/https?:\/\//.test(l) && !TS.test(l.split(/\s/)[0]);
  const out: string[] = [];
  for (const block of t.split(/\n[ \t]*\n+/)) {
    let lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    // A first line that only repeats the title ("<Guest> on Creating Your Ladder with Stefano Di Rico") is dropped.
    if (!out.length && lines.length === 1 && /\bon Creating Your Ladder( with Stefano Di Rico)?\.?$/i.test(lines[0])) continue;
    if (lines.length > 1 && isHeading(lines[0])) {
      out.push(`<p><strong>${esc(lines[0].replace(/:$/, ''))}</strong></p>`);
      lines = lines.slice(1);
    }
    const stamped = lines.filter((l) => /^(\d{1,2}:)?\d{1,2}:\d{2}\s/.test(l)).length;
    if (stamped >= 3 && stamped >= lines.length - 1) out.push(`<p>${lines.map(chapter).join('<br>')}</p>`);
    else if (lines.every((l) => /^[-•]\s/.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-•]\s+/, ''))}</li>`).join('')}</ul>`);
    else if (lines.length >= 3 && out.at(-1)?.startsWith('<p><strong>') && lines.every((l) => !/https?:\/\/|@/.test(l) && !/[.:]$/.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
    else out.push(`<p>${lines.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

const plain = (html: string) => html.replace(/(<\/(?:p|li|strong)>|<br\s*\/?>)/gi, '$1 ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export const sources: Record<string, Source> = {
  youtube: (ep) => {
    const v = ep.youtube;
    if (!v || v.description.trim().length < 200) return null;
    const html = plainToHtml(v.description, ep, v.id);
    // The content note stays on the page but not in the search description built from `text`.
    const text = plain(html.replace(/<p>Content note:[\s\S]*?<\/p>/i, ''));
    return { html, text, from: 'youtube', url: `https://www.youtube.com/watch?v=${v.id}` };
  },
  rss: (ep) => (ep.rss.html ? { html: ep.rss.html, text: ep.rss.text, from: 'rss' } : null),
};

/** The first source in `order` that has notes for this episode; RSS is always the last resort. */
export function resolveNotes(ep: NotesInput, order: string[]): Notes {
  for (const name of [...order, 'rss']) {
    const n = sources[name]?.(ep);
    if (n) return n;
  }
  return { html: '', text: '', from: 'none' };
}
