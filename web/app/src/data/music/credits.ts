export interface TrackCredits {
  isrc: string | null;
  label: string | null;
  producers: string[];
  writers: string[];
  engineers: string[];
}

const cache = new Map<string, TrackCredits | null>();

/**
 * Fetches open attribution & recording credits (ISRC, label, producers, writers,
 * engineers) from MusicBrainz's public API.
 */
export async function fetchTrackCredits(title: string, artist: string): Promise<TrackCredits | null> {
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  if (!cleanTitle) return null;
  const key = `${cleanTitle.toLowerCase()}|${cleanArtist.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  try {
    const query = cleanArtist
      ? `recording:"${cleanTitle.replace(/"/g, '')}" AND artist:"${cleanArtist.replace(/"/g, '')}"`
      : `recording:"${cleanTitle.replace(/"/g, '')}"`;
    const searchUrl = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&limit=1&fmt=json`;
    const res = await fetch(searchUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) {
      cache.set(key, null);
      return null;
    }
    const json = (await res.json()) as { recordings?: Array<{ id?: string; isrcs?: string[] }> };
    const rec = json.recordings?.[0];
    if (!rec?.id) {
      cache.set(key, null);
      return null;
    }

    const detailUrl = `https://musicbrainz.org/ws/2/recording/${rec.id}?inc=artist-rels+releases+label-info+isrcs&fmt=json`;
    const detailRes = await fetch(detailUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_500),
    });
    if (!detailRes.ok) {
      const minimal: TrackCredits = {
        isrc: rec.isrcs?.[0] ?? null,
        label: null,
        producers: [],
        writers: [],
        engineers: [],
      };
      cache.set(key, minimal);
      return minimal;
    }
    const detail = (await detailRes.json()) as {
      isrcs?: string[];
      relations?: Array<{ type?: string; artist?: { name?: string } }>;
      releases?: Array<{ 'label-info'?: Array<{ label?: { name?: string } }> }>;
    };

    const producers = new Set<string>();
    const writers = new Set<string>();
    const engineers = new Set<string>();
    for (const rel of detail.relations ?? []) {
      const name = rel.artist?.name?.trim();
      const type = (rel.type ?? '').toLowerCase();
      if (!name) continue;
      if (type.includes('producer')) producers.add(name);
      else if (type.includes('writer') || type.includes('composer') || type.includes('lyricist')) writers.add(name);
      else if (type.includes('mix') || type.includes('master') || type.includes('engineer')) engineers.add(name);
    }

    const label = detail.releases?.[0]?.['label-info']?.[0]?.label?.name?.trim() ?? null;
    const credits: TrackCredits = {
      isrc: detail.isrcs?.[0] ?? rec.isrcs?.[0] ?? null,
      label,
      producers: [...producers].slice(0, 4),
      writers: [...writers].slice(0, 4),
      engineers: [...engineers].slice(0, 4),
    };
    cache.set(key, credits);
    return credits;
  } catch {
    return null;
  }
}
