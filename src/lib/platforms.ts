// Where each episode lives on other platforms, read at build time from public feeds (no keys, no secrets):
// - YouTube: the channel's public feed (latest 15 videos, with full descriptions).
// - Apple Podcasts: Apple's public lookup, matched to the RSS feed by the episode's guid.
// Anything the live sources don't return comes from content/platform-cache.json.
import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { site } from './site';

export interface YouTubeVideo { id: string; title: string; published: string; description: string }

const cache = () => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'content', 'platform-cache.json'), 'utf8'));
const txt = (v: any) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));

async function liveYouTube(): Promise<YouTubeVideo[]> {
  const id = site.podcast.youtubeChannelId;
  if (!id) return [];
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' }).parse(await res.text());
    const entries = [].concat(xml.feed?.entry || []);
    const out = entries.map((e: any) => ({
      id: txt(e['yt:videoId']), title: txt(e.title), published: txt(e.published),
      description: txt(e['media:group']?.['media:description']),
    }));
    console.log(`[platforms] ${out.length} videos from the live YouTube feed`);
    return out;
  } catch (e: any) {
    console.warn(`[platforms] YouTube feed unavailable (${e.message}); using content/platform-cache.json`);
    return [];
  }
}

async function liveApple(): Promise<Record<string, string>> {
  const id = (site.podcast.apple.match(/id(\d+)/) || [])[1];
  if (!id) return {};
  try {
    const res = await fetch(`https://itunes.apple.com/lookup?id=${id}&entity=podcastEpisode&limit=200`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const map: Record<string, string> = {};
    for (const r of data.results || []) if (r.wrapperType === 'podcastEpisode' && r.episodeGuid && r.trackId) map[r.episodeGuid] = String(r.trackId);
    console.log(`[platforms] ${Object.keys(map).length} episodes from Apple Podcasts`);
    return map;
  } catch (e: any) {
    console.warn(`[platforms] Apple lookup unavailable (${e.message}); using content/platform-cache.json`);
    return {};
  }
}

let memo: Promise<{ youtube: YouTubeVideo[]; apple: Record<string, string> }> | null = null;
export function getPlatforms() {
  if (memo) return memo;
  memo = (async () => {
    const c = cache();
    const [ytLive, appleLive] = await Promise.all([liveYouTube(), liveApple()]);
    // Live wins; the cache keeps older videos that have dropped off YouTube's 15-video feed.
    const byId = new Map<string, YouTubeVideo>();
    for (const v of [...(c.youtube || []), ...ytLive]) if (v.id) byId.set(v.id, { ...byId.get(v.id), ...v, description: v.description || byId.get(v.id)?.description || '' });
    return { youtube: [...byId.values()], apple: { ...(c.apple || {}), ...appleLive } };
  })();
  return memo;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The full-episode video for a guest: title names the guest, published nearest the episode. Short clips are skipped. */
export function matchVideo(videos: YouTubeVideo[], guest: string, date: Date, pinned?: string): YouTubeVideo | undefined {
  if (pinned) return videos.find((v) => v.id === pinned) || { id: pinned, title: '', published: '', description: '' };
  const g = norm(guest);
  const hits = videos.filter((v) => norm(v.title).includes(g) && v.description.length >= 200);
  return hits.sort((a, b) => Math.abs(+new Date(a.published) - +date) - Math.abs(+new Date(b.published) - +date))[0];
}

export const appleEpisodeUrl = (trackId: string) => {
  const id = (site.podcast.apple.match(/id(\d+)/) || [])[1];
  return `https://podcasts.apple.com/gb/podcast/id${id}?i=${trackId}`;
};
