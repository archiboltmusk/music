export interface ArtistEvent {
  id: string;
  name: string;
  date: string | null;
  venue: string | null;
  url: string;
}

const cache = new Map<string, ArtistEvent[]>();

/**
 * Fetches live shows & concerts for an artist from MusicBrainz's open event
 * registry, linking directly to the official event/venue page.
 */
export async function fetchArtistEvents(artistName: string): Promise<ArtistEvent[]> {
  const clean = artistName.trim();
  if (!clean) return [];
  const key = clean.toLowerCase();
  if (cache.has(key)) return cache.get(key)!;

  try {
    const url = `https://musicbrainz.org/ws/2/event/?query=${encodeURIComponent(`artist:"${clean.replace(/"/g, '')}"`)}&limit=6&fmt=json`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      events?: Array<{
        id?: string;
        name?: string;
        'life-span'?: { begin?: string };
        relations?: Array<{ type?: string; place?: { name?: string }; url?: { resource?: string } }>;
      }>;
    };
    const out: ArtistEvent[] = [];
    for (const ev of json.events ?? []) {
      if (!ev.id || !ev.name) continue;
      const venue = ev.relations?.find((r) => r.place?.name)?.place?.name ?? null;
      const ticketUrl = ev.relations?.find((r) => r.url?.resource)?.url?.resource ?? `https://musicbrainz.org/event/${ev.id}`;
      out.push({
        id: ev.id,
        name: ev.name,
        date: ev['life-span']?.begin ?? null,
        venue,
        url: ticketUrl,
      });
    }
    cache.set(key, out);
    return out;
  } catch {
    return [];
  }
}
