import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import sanitizeHtml from 'sanitize-html';
import { site, podcastExtras, podcastSettings, ORIGIN } from './site';
import { getPlatforms, matchVideo, appleEpisodeUrl } from './platforms';
import { resolveNotes } from './shownotes';

const spotifyEpisode = (id?: string) => (id ? `https://open.spotify.com/episode/${String(id).replace(/^.*episode\//, '').split(/[?#]/)[0]}` : '');

export interface Episode {
  guid: string; number: number; slug: string; guest: string; headline: string; fullTitle: string;
  line: string; date: Date; dateLabel: string; isoDate: string; duration: string; seconds: number;
  durationLabel: string; isoDuration: string; audio: string; image?: string; link?: string;
  html: string; text: string; youtubeId?: string;
  /** The episode on Spotify when its id is in content/podcast.json, otherwise the show. */
  spotify: string; spotifyIsEpisode: boolean; spotifyId?: string;
  /** The episode on Apple Podcasts and YouTube when known, otherwise the show. */
  apple: string; appleIsEpisode: boolean; youtube: string; youtubeIsEpisode: boolean;
  /** Where the show notes came from (youtube, rss, ...), and the RSS original. */
  notesFrom: string; rssHtml: string;
}

const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const txt = (v: any) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();

function tidy(html: string): string {
  let h = sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a'],
    allowedAttributes: { a: ['href'] },
    transformTags: {
      a: (tag, attribs) => {
        let href = (attribs.href || '').trim();
        if (/^[^@\s/:]+@[^@\s/]+\.[a-z]+$/i.test(href)) href = 'mailto:' + href;
        // Old podcast site links now point at this site.
        if (/creatingyourladder\.podcast\.di-rico\.com/i.test(href)) href = ORIGIN + '/podcast/';
        return { tagName: 'a', attribs: { href, rel: 'noopener' } };
      },
    },
  });
  h = h.replace(/[⁠​]/g, '').replace(/<p>\s*(<br\s*\/?>)?\s*<\/p>/g, '');
  h = h.replace(/https:\/\/creatingyourladder\.podcast\.di-rico\.com\/?/g, ORIGIN.replace('https://', '') + '/podcast');
  // Feed text often runs a heading straight on from the sentence before it.
  h = h.replace(/([.!?])\s*<strong>/g, '$1</p><p><strong>').replace(/<\/strong>(?=[A-Z0-9])/g, '</strong></p><p>');
  // Chapter lists: one timestamp per line.
  if ((h.match(/\b\d{1,2}:\d{2}\b/g) || []).length >= 4) h = h.replace(/([^>\s])\s+(?=\d{1,2}:\d{2}(?::\d{2})?\s)/g, '$1<br>');
  return h.replace(/<p>\s*<\/p>/g, '');
}

function secs(d: string): number {
  if (!d) return 0;
  if (/^\d+$/.test(d)) return Number(d);
  return d.split(':').map(Number).reduce((a, n) => a * 60 + n, 0);
}

function shape(show: any, raw: any[]): { show: any; episodes: Episode[] } {
  const sorted = [...raw].sort((a, b) => +new Date(a.pubDate) - +new Date(b.pubDate));
  const used = new Set<string>();
  const episodes = sorted.map((r, i) => {
    const parts = String(r.title).split('|').map((s) => s.trim()).filter(Boolean);
    const guest = parts[0].replace(/\s+on Creating Your Ladder.*$/i, '').trim();
    const headline = (parts.find((p, k) => k > 0 && !/creating your ladder/i.test(p)) || guest).replace(/\.$/, '');
    let slug = slugify(guest) || 'episode-' + (i + 1);
    if (used.has(slug)) slug += '-' + (r.episode || i + 1);
    used.add(slug);
    const extra = podcastExtras[slug] || {};
    const date = new Date(r.pubDate);
    const s = secs(String(r.duration));
    const html = tidy(r.description || '');
    // Keep a space where block tags end, so a heading does not run into the next sentence.
    const text = sanitizeHtml(html.replace(/(<\/(?:p|h[1-6]|li|div|strong)>|<br\s*\/?>)/gi, '$1 '), { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, ' ').trim();
    // The feed often opens with "<Guest> on Creating Your Ladder with Stefano Di Rico"; the card line should start after it.
    const opener = text.replace(/^[^.?!]*?\bon Creating Your Ladder with Stefano Di Rico\b[\s:.,-]*/i, '');
    const hrs = Math.floor(s / 3600), mins = Math.round((s % 3600) / 60);
    return {
      guid: r.guid, number: Number(r.episode) || i + 1, slug: extra.slug || slug, guest: extra.guest || guest,
      headline: extra.headline || headline, fullTitle: r.title, line: extra.line || opener.split(/(?<=[.?!])\s/)[0],
      date, isoDate: date.toISOString(),
      dateLabel: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }),
      duration: String(r.duration), seconds: s,
      durationLabel: (hrs ? `${hrs} hr ` : '') + `${mins} min`,
      isoDuration: `PT${hrs ? hrs + 'H' : ''}${Math.floor((s % 3600) / 60)}M${s % 60}S`,
      audio: r.audio, image: r.image, link: r.link, html, text, youtubeId: extra.youtubeId,
      spotify: spotifyEpisode(extra.spotify) || site.podcast.spotify, spotifyIsEpisode: !!extra.spotify,
      spotifyId: extra.spotify ? spotifyEpisode(extra.spotify).split('/').pop() : undefined, _pinnedApple: extra.apple,
      apple: site.podcast.apple, appleIsEpisode: false, youtube: site.podcast.youtube, youtubeIsEpisode: false,
      notesFrom: 'rss', rssHtml: html, _pinnedYouTube: extra.youtubeId, _notesOrder: extra.showNotes,
    } as Episode;
  });
  return { show, episodes: episodes.reverse() };
}

/** Adds each episode's Apple and YouTube links, and its show notes from the source set in content/podcast.json. */
async function enrich(p: { show: any; episodes: Episode[] }) {
  const { youtube, apple } = await getPlatforms();
  const order: string[] = [].concat(podcastSettings.showNotes?.sources || ['rss']);
  for (const ep of p.episodes as any[]) {
    const track = (String(ep._pinnedApple || '').match(/(\d{6,})$|[?&]i=(\d+)/) || []).slice(1).find(Boolean) || apple[ep.guid];
    if (track) { ep.apple = appleEpisodeUrl(track); ep.appleIsEpisode = true; }
    const video = matchVideo(youtube, ep.guest, ep.date, ep._pinnedYouTube);
    if (video) { ep.youtubeId = video.id; ep.youtube = `https://www.youtube.com/watch?v=${video.id}`; ep.youtubeIsEpisode = true; }
    const notes = resolveNotes(
      { slug: ep.slug, epName: `${ep.guest}: ${ep.headline}`, rss: { html: ep.html, text: ep.text }, youtube: video },
      ep._notesOrder ? [].concat(ep._notesOrder) : order,
    );
    ep.html = notes.html; ep.text = notes.text; ep.notesFrom = notes.from;
    delete ep._pinnedYouTube; delete ep._pinnedApple; delete ep._notesOrder;
    console.log(`[podcast] ${ep.slug}: notes from ${notes.from}; Apple ${ep.appleIsEpisode ? 'episode' : 'show'}; YouTube ${ep.youtubeIsEpisode ? ep.youtubeId : 'show'}; Spotify ${ep.spotifyIsEpisode ? 'episode' : 'show'}`);
  }
  return p;
}

const slugOf = (title: string) => slugify(String(title).split('|')[0].replace(/\s+on Creating Your Ladder.*$/i, '').trim());
/** Episode slugs on the live site now (from /podcast/episodes.json), so a stale feed can't remove a page. */
async function liveSlugs(): Promise<string[]> {
  try {
    const r = await fetch(ORIGIN + '/podcast/episodes.json', { signal: AbortSignal.timeout(10000), cache: 'no-store' });
    return r.ok ? ((await r.json()).episodes || []) : [];
  } catch { return []; }
}

let memo: Promise<{ show: any; episodes: Episode[] }> | null = null;
export function getPodcast() {
  if (memo) return memo;
  memo = (async () => {
    try {
      // The feed's CDN sometimes serves an older copy. Episodes already on the live site must never vanish:
      // retry a few times, and if one is still missing, fail the build so the live site stays as it is.
      const live = await liveSlugs();
      let ch: any, items: any[] = [], missing: string[] = [];
      for (let attempt = 1; attempt <= 4; attempt++) {
        const res = await fetch(site.podcast.rss + (attempt > 1 ? `?fresh=${Date.now()}` : ''), { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', cdataPropName: false as any }).parse(await res.text());
        ch = xml.rss.channel;
        items = Array.isArray(ch.item) ? ch.item : [ch.item].filter(Boolean);
        const got = new Set(items.map((it: any) => slugOf(txt(it.title))));
        missing = live.filter((s) => !got.has(s));
        if (!missing.length) break;
        console.warn(`[podcast] feed attempt ${attempt} is missing ${missing.join(', ')}; retrying`);
        await new Promise((r) => setTimeout(r, 15000));
      }
      if (missing.length) { console.error(`[podcast] the feed keeps leaving out ${missing.join(', ')}, which are live; stopping so the live site stays as it is`); process.exit(1); }
      if (!items.length) throw new Error('feed has no episodes');
      const raw = items.map((it: any) => ({
        guid: txt(it.guid), title: txt(it.title), pubDate: txt(it.pubDate), duration: txt(it['itunes:duration']),
        audio: it.enclosure?.['@_url'], image: it['itunes:image']?.['@_href'], link: txt(it.link),
        episode: txt(it['itunes:episode']), description: txt(it.description),
      }));
      console.log(`[podcast] ${raw.length} episodes from the live RSS feed`);
      return enrich(shape({ title: txt(ch.title), description: txt(ch.description), image: ch['itunes:image']?.['@_href'] }, raw));
    } catch (e: any) {
      console.warn(`[podcast] live feed unavailable (${e.message}); using content/podcast-cache.json`);
      const c = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'content', 'podcast-cache.json'), 'utf8'));
      return enrich(shape(c.show, c.episodes));
    }
  })();
  return memo;
}
