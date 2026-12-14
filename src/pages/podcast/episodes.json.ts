// The episode slugs that are live, read by the next build so a stale RSS feed can never remove a page.
import { getPodcast } from '../../lib/podcast';
export async function GET() {
  const { episodes } = await getPodcast();
  return new Response(JSON.stringify({ episodes: episodes.map((e) => e.slug) }), { headers: { 'Content-Type': 'application/json' } });
}
