import { searchSongs } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import type { FriendProfile } from '@/friends/types';
import type { PlayEvent } from '@/playback/listeningStats';
import { useListeningStats } from '@/playback/listeningStats';
import { buildMoodRankedAutoplayDetailed, getMoodFingerprint, loadMoodProfile } from './moodEngine';

export type TimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

export interface DailyMix {
  id: string;
  title: string;
  subtitle: string;
  eyebrow: string;
  mood: 'focus' | 'chill' | 'energy';
  artistsLine: string;
  gradient: string;
  tracks: Track[];
}

export function getTimeBucket(hour: number): TimeBucket {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

const BUCKET_META: Record<TimeBucket, { title: string; subtitle: string; gradient: string }> = {
  morning: {
    title: 'Morning Focus Mix',
    subtitle: 'Your go-to tracks for starting the day',
    gradient: 'from-amber-500/30 via-orange-500/15 to-transparent',
  },
  afternoon: {
    title: 'Afternoon Energy Mix',
    subtitle: 'Midday momentum from your rotation',
    gradient: 'from-sky-500/30 via-cyan-500/15 to-transparent',
  },
  evening: {
    title: 'Evening Unwind Mix',
    subtitle: 'Smooth transitions as the day winds down',
    gradient: 'from-rose-500/30 via-fuchsia-500/15 to-transparent',
  },
  night: {
    title: 'Late-Night Chill Mix',
    subtitle: 'Deep cuts & after-hours favorites',
    gradient: 'from-indigo-500/35 via-violet-500/15 to-transparent',
  },
};

function eventToTrack(e: PlayEvent): Track {
  return {
    videoId: e.videoId,
    title: e.title,
    artists: e.artist
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
      .map((name) => ({ name, id: null })),
    album: e.album ? { name: e.album, id: null } : null,
    durationSec: null,
    explicit: false,
    thumbnail: e.artworkUrl,
    index: null,
    plays: null,
  };
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    if (!t.videoId || t.unavailable || seen.has(t.videoId)) continue;
    seen.add(t.videoId);
    out.push(t);
  }
  return out;
}

const HALF_LIFE_MS = 21 * 24 * 60 * 60 * 1000;

function recencyWeight(startedAt: number, nowMs: number): number {
  if (!startedAt || startedAt >= nowMs) return 1;
  return Math.pow(0.5, (nowMs - startedAt) / HALF_LIFE_MS);
}

function eventUtility(e: PlayEvent, nowMs: number): number {
  const decay = recencyWeight(e.startedAt, nowMs);
  if (e.listenedSec < 30) return -18 * decay;
  const completionBonus = e.listenedSec >= 120 ? 1.35 : 1.0;
  return e.listenedSec * completionBonus * decay;
}

/** Spaces tracks so the same primary artist doesn't appear back-to-back when alternatives exist. */
function spaceArtists(tracks: Track[], limit: number): Track[] {
  const remaining = [...tracks];
  const out: Track[] = [];
  let lastArtist = '';

  while (out.length < limit && remaining.length > 0) {
    let idx = remaining.findIndex((t) => {
      const primary = (t.artists[0]?.name ?? '').trim().toLowerCase();
      return !primary || primary !== lastArtist;
    });
    if (idx === -1) idx = 0;
    const chosen = remaining.splice(idx, 1)[0]!;
    out.push(chosen);
    lastArtist = (chosen.artists[0]?.name ?? '').trim().toLowerCase();
  }
  return out;
}

const BUCKET_MOOD: Record<TimeBucket, DailyMix['mood']> = {
  morning: 'focus',
  afternoon: 'energy',
  evening: 'chill',
  night: 'chill',
};

const BUCKET_LABEL: Record<TimeBucket, string> = {
  morning: 'MORNING',
  afternoon: 'AFTERNOON',
  evening: 'EVENING',
  night: 'LATE NIGHT',
};

function formatArtistsLine(tracks: Track[]): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const t of tracks) {
    const primary = t.artists[0]?.name?.trim();
    if (!primary) continue;
    const key = primary.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(primary);
    if (names.length >= 3) break;
  }
  if (names.length === 0) return '';
  if (names.length === 1) return `Featuring ${names[0]}`;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]}, ${names[1]} & ${names[2]}`;
}

export function buildDailyMixes(
  events: PlayEvent[],
  fallbackTracks: Track[],
  now = new Date(),
): DailyMix[] {
  const bucket = getTimeBucket(now.getHours());
  const meta = BUCKET_META[bucket];
  const fallback = dedupeTracks(fallbackTracks);
  const nowMs = now.getTime();
  const moodProfile = loadMoodProfile();

  // 1. Time-of-Day & On-Repeat scores with 21-day recency decay, completion bonus, and <30s skip penalty.
  const bucketScores = new Map<string, { event: PlayEvent; score: number }>();
  const overallScores = new Map<string, { event: PlayEvent; score: number }>();

  for (const e of events) {
    const util = eventUtility(e, nowMs);
    const prevOverall = overallScores.get(e.videoId);
    overallScores.set(e.videoId, { event: e, score: (prevOverall?.score ?? 0) + util });

    if (getTimeBucket(e.hour) === bucket) {
      const prevBucket = bucketScores.get(e.videoId);
      bucketScores.set(e.videoId, { event: e, score: (prevBucket?.score ?? 0) + util });
    }
  }

  const applyRewardBoost = (item: { event: PlayEvent; score: number }) => {
    const r = moodProfile.rewards[item.event.videoId];
    if (!r) return item.score;
    const bayes = r.alpha / (r.alpha + r.beta);
    return item.score * (0.65 + bayes * 0.7);
  };

  // On Repeat Mix: most listened with recency + completion weighting.
  const repeatTracks = [...overallScores.values()]
    .filter((x) => x.score > 0)
    .sort((a, b) => applyRewardBoost(b) - applyRewardBoost(a))
    .map((x) => eventToTrack(x.event));
  const onRepeatMixTracks = spaceArtists(dedupeTracks([...repeatTracks, ...fallback]), 20);
  const repeatLeadIds = new Set(onRepeatMixTracks.slice(0, 8).map((t) => t.videoId));

  // Time-of-Day Mix: prioritize bucket-specific tracks before filling with non-repeat fallback tracks.
  const bucketTracks = [...bucketScores.values()]
    .filter((x) => x.score > 0)
    .sort((a, b) => applyRewardBoost(b) - applyRewardBoost(a))
    .map((x) => eventToTrack(x.event));
  const nonRepeatFallback = fallback.filter((t) => !repeatLeadIds.has(t.videoId));
  const timeMixTracks = spaceArtists(
    dedupeTracks([...bucketTracks, ...nonRepeatFallback, ...fallback]),
    20,
  );

  // Fresh Rotation Mix: exclude On Repeat's top tracks when alternatives exist so mixes feel genuinely distinct.
  const freshPool = fallback.filter((t) => !repeatLeadIds.has(t.videoId));
  const daySeed = Math.floor(nowMs / (24 * 60 * 60 * 1000));
  const activeFreshPool = freshPool.length >= 4 ? freshPool : fallback;
  const rotatedPool =
    activeFreshPool.length > 0
      ? [
          ...activeFreshPool.slice(daySeed % activeFreshPool.length),
          ...activeFreshPool.slice(0, daySeed % activeFreshPool.length),
        ]
      : fallback;

  const anchorTracks = freshPool.length >= 8 ? [] : repeatTracks.slice(0, 2);
  const rankedDiscovery = buildMoodRankedAutoplayDetailed({
    existing: anchorTracks,
    radioCandidates: rotatedPool.map((track) => ({ track, isVideo: false })),
    limit: 20,
    discoveryRatio: 0.6,
    energyArc: 'build',
    now,
  }).map((r) => r.track);

  const freshMixTracks = spaceArtists(
    dedupeTracks([...rankedDiscovery, ...rotatedPool]),
    20,
  );

  const baseMixes: DailyMix[] = [
    {
      id: `daily:${bucket}`,
      title: meta.title,
      subtitle: meta.subtitle,
      eyebrow: `${BUCKET_LABEL[bucket]} · ${timeMixTracks.length} SONGS`,
      mood: BUCKET_MOOD[bucket],
      artistsLine: formatArtistsLine(timeMixTracks),
      gradient: meta.gradient,
      tracks: timeMixTracks,
    },
    {
      id: 'daily:repeat',
      title: 'On Repeat',
      subtitle: 'Your most-played tracks right now',
      eyebrow: `ROTATION · ${onRepeatMixTracks.length} SONGS`,
      mood: 'energy',
      artistsLine: formatArtistsLine(onRepeatMixTracks),
      gradient: 'from-emerald-500/30 via-teal-500/15 to-transparent',
      tracks: onRepeatMixTracks,
    },
    {
      id: 'daily:discovery',
      title: 'Fresh Rotation',
      subtitle: 'Adjacent discoveries & rediscovered gems',
      eyebrow: `DISCOVERY · ${freshMixTracks.length} SONGS`,
      mood: 'focus',
      artistsLine: formatArtistsLine(freshMixTracks),
      gradient: 'from-purple-500/30 via-pink-500/15 to-transparent',
      tracks: freshMixTracks,
    },
  ];

  // Taste-Persona Clustering (Tier 3): only include persona cards with <60% overlap with the base 3 mixes.
  if (events.length >= 12) {
    const baseIds = new Set(baseMixes.flatMap((m) => m.tracks.slice(0, 12).map((t) => t.videoId)));
    const personaMixes = buildTastePersonaMixes(repeatTracks, moodProfile).filter((mix) => {
      if (mix.tracks.length < 4) return false;
      if (repeatTracks.length < 20) return true;
      const overlap = mix.tracks.filter((t) => baseIds.has(t.videoId)).length;
      return overlap / mix.tracks.length < 0.6;
    });
    baseMixes.push(...personaMixes);
  }

  return baseMixes.filter((m) => m.tracks.length > 0);
}

interface PersonaSpec {
  id: string;
  title: string;
  subtitle: string;
  eyebrow: string;
  mood: DailyMix['mood'];
  gradient: string;
  centroid: [number, number, number];
}

const PERSONA_SPECS: readonly PersonaSpec[] = [
  {
    id: 'persona:driving',
    title: 'High-Energy & Driving',
    subtitle: 'Your upbeat, high-BPM momentum tracks',
    eyebrow: 'ENERGY',
    mood: 'energy',
    gradient: 'from-orange-500/30 via-red-500/15 to-transparent',
    centroid: [0.8, 0.68, 0.7],
  },
  {
    id: 'persona:acoustic',
    title: 'Late-Night Acoustic',
    subtitle: 'Tender, low-key & atmospheric cuts',
    eyebrow: 'CHILL',
    mood: 'chill',
    gradient: 'from-slate-500/35 via-indigo-500/15 to-transparent',
    centroid: [0.3, 0.32, 0.25],
  },
  {
    id: 'persona:chill',
    title: 'Melodic Chill',
    subtitle: 'Warm mid-tempo grooves from your rotation',
    eyebrow: 'FOCUS',
    mood: 'focus',
    gradient: 'from-teal-500/30 via-cyan-500/15 to-transparent',
    centroid: [0.48, 0.58, 0.42],
  },
];

function buildTastePersonaMixes(
  repeatTracks: Track[],
  moodProfile: ReturnType<typeof loadMoodProfile>,
): DailyMix[] {
  if (repeatTracks.length < 8) return [];

  const points = repeatTracks.map((track) => {
    const fp = getMoodFingerprint(track, moodProfile);
    const bpmNorm = Math.max(0, Math.min(1, ((fp.bpm ?? 104) - 60) / 100));
    return { track, vec: [fp.energy, fp.valence, bpmNorm] as [number, number, number] };
  });

  let centroids = PERSONA_SPECS.map((p) => [...p.centroid] as [number, number, number]);
  let assignments = new Array<number>(points.length).fill(0);

  for (let iter = 0; iter < 2; iter++) {
    assignments = points.map((pt) => {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const cen = centroids[c]!;
        const d =
          (pt.vec[0] - cen[0]) ** 2 +
          (pt.vec[1] - cen[1]) ** 2 +
          (pt.vec[2] - cen[2]) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = c;
        }
      }
      return bestIdx;
    });

    centroids = centroids.map((prev, c) => {
      const members = points.filter((_, idx) => assignments[idx] === c);
      if (members.length < 2) return prev;
      const sum = members.reduce<[number, number, number]>(
        (acc, m) => [acc[0] + m.vec[0], acc[1] + m.vec[1], acc[2] + m.vec[2]],
        [0, 0, 0],
      );
      return [sum[0] / members.length, sum[1] / members.length, sum[2] / members.length] as [number, number, number];
    });
  }

  const mixes: DailyMix[] = [];
  for (let c = 0; c < PERSONA_SPECS.length; c++) {
    const spec = PERSONA_SPECS[c]!;
    const clusterTracks = points.filter((_, idx) => assignments[idx] === c).map((p) => p.track);
    if (clusterTracks.length >= 4) {
      const spaced = spaceArtists(clusterTracks, 20);
      mixes.push({
        id: spec.id,
        title: spec.title,
        subtitle: spec.subtitle,
        eyebrow: `${spec.eyebrow} · ${spaced.length} SONGS`,
        mood: spec.mood,
        artistsLine: formatArtistsLine(spaced),
        gradient: spec.gradient,
        tracks: spaced,
      });
    }
  }
  return mixes;
}

/** Interleaves user tracks and friend tracks 1-for-1, deduplicated by videoId. */
export function interleaveBlendTracks(own: Track[], friendTracks: Track[], limit = 24): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  const maxLen = Math.max(own.length, friendTracks.length);

  for (let i = 0; i < maxLen && out.length < limit; i++) {
    const a = own[i];
    if (a && a.videoId && !seen.has(a.videoId)) {
      seen.add(a.videoId);
      out.push(a);
    }
    if (out.length >= limit) break;
    const b = friendTracks[i];
    if (b && b.videoId && !seen.has(b.videoId)) {
      seen.add(b.videoId);
      out.push(b);
    }
  }
  return out;
}

export async function buildFriendBlendTracks(
  friend: FriendProfile,
  ownFallbackTracks: Track[] = [],
): Promise<Track[]> {
  const ownEvents = useListeningStats.getState().events;
  const ownCounts = new Map<string, { event: PlayEvent; sec: number }>();
  for (const e of ownEvents) {
    const prev = ownCounts.get(e.videoId);
    ownCounts.set(e.videoId, { event: e, sec: (prev?.sec ?? 0) + e.listenedSec });
  }
  const ownTop = [...ownCounts.values()]
    .sort((a, b) => b.sec - a.sec)
    .slice(0, 12)
    .map((x) => eventToTrack(x.event));
  const ownPool = dedupeTracks([...ownTop, ...ownFallbackTracks]).slice(0, 12);

  const queries: string[] = [];
  if (friend.nowPlaying?.title) {
    queries.push(`${friend.nowPlaying.title} ${friend.nowPlaying.artist}`.trim());
  }
  if (friend.anthem?.title) {
    queries.push(`${friend.anthem.title} ${friend.anthem.artist}`.trim());
  }
  for (const artist of (friend.topArtists ?? []).slice(0, 4)) {
    queries.push(artist);
  }

  const friendResults = await Promise.all(
    queries.slice(0, 5).map((q) =>
      searchSongs(q)
        .then((list) => list.slice(0, 3))
        .catch(() => [] as Track[]),
    ),
  );
  const friendPool = dedupeTracks(friendResults.flat()).slice(0, 12);
  return interleaveBlendTracks(ownPool, friendPool, 24);
}

/**
 * Asynchronously enriches Fresh Rotation and persona Daily Mixes with ~35% fresh
 * canonical tracks from open multi-source discovery and All-Time Icons so mixes
 * don't grow stale reshuffling only local listening history.
 */
export async function enrichDailyMixesWithDiscovery(
  mixes: DailyMix[],
  events: PlayEvent[],
  languages: readonly string[] = ['hindi', 'english', 'punjabi'],
): Promise<DailyMix[]> {
  if (!mixes.length) return mixes;
  const { fetchAllTimeIconsTracks, fetchOpenDiscoveryCandidates } = await import('./openDiscovery');

  const seedEvents = [...events]
    .filter((e) => e.listenedSec >= 60 && e.videoId && !e.videoId.startsWith('src:'))
    .sort((a, b) => b.startedAt - a.startedAt);
  const seedTracks: Track[] = [];
  const seenSeed = new Set<string>();
  for (const e of seedEvents) {
    if (seenSeed.has(e.videoId)) continue;
    seenSeed.add(e.videoId);
    seedTracks.push(eventToTrack(e));
    if (seedTracks.length >= 2) break;
  }

  const [iconTracks, ...discBatches] = await Promise.all([
    fetchAllTimeIconsTracks(languages, 12).catch(() => [] as Track[]),
    ...seedTracks.map((seed) => fetchOpenDiscoveryCandidates(seed, 8).catch(() => [])),
  ]);

  const freshDiscoveryTracks = dedupeTracks([
    ...discBatches.flat().map((c) => c.track),
    ...iconTracks,
  ]);
  if (!freshDiscoveryTracks.length) return mixes;

  return mixes.map((mix) => {
    const isFresh = mix.id === 'daily:discovery';
    const isPersona = mix.id.startsWith('persona:');
    if (!isFresh && !isPersona) return mix;

    const existingIds = new Set(mix.tracks.map((t) => t.videoId));
    const novel = freshDiscoveryTracks.filter((t) => !existingIds.has(t.videoId));
    if (!novel.length) return mix;

    const injectCount = isFresh ? 8 : 6;
    const baseKeep = Math.max(4, 20 - injectCount);
    // Keep the first 4 tracks anchored so the 2x2 cover collage and artist line never jump after load.
    const head = mix.tracks.slice(0, 4);
    const tail = interleaveBlendTracks(
      mix.tracks.slice(4, baseKeep),
      novel.slice(0, injectCount),
      20 - head.length,
    );
    const merged = [...head, ...tail];
    return {
      ...mix,
      eyebrow: mix.eyebrow.replace(/\d+\s+SONGS/, `${merged.length} SONGS`),
      artistsLine: formatArtistsLine(merged),
      tracks: merged,
    };
  });
}
