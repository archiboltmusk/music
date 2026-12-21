import type { Track } from '@/data/music/types';
import type { EqPresetId } from '@/playback/dsp/audioDsp';
import type { EnergyArc, MoodMode } from '@/playback/mood/moodEngine';

export type VenueTypeId =
  | 'shopping-mall'
  | 'salon-india'
  | 'cafe'
  | 'restaurant'
  | 'fine-dining'
  | 'bar'
  | 'nightclub'
  | 'gym';

export type VenueLanguageMix =
  | 'instrumental'
  | 'english'
  | 'hindi-english'
  | 'punjabi-bollywood'
  | 'regional';

export const VENUE_LANGUAGE_OPTIONS: ReadonlyArray<{
  id: VenueLanguageMix;
  label: string;
  desc: string;
}> = [
  { id: 'instrumental', label: 'Instrumental', desc: 'No vocals · calm & ambient' },
  { id: 'english', label: 'English', desc: 'Global pop, indie, house' },
  { id: 'hindi-english', label: 'Hindi + English', desc: 'Balanced India commercial mix' },
  { id: 'punjabi-bollywood', label: 'Punjabi + Bollywood', desc: 'High-energy Desi hits' },
  { id: 'regional', label: 'Regional', desc: 'Bengali, Tamil, Telugu & indie' },
];

export interface VenueDaypart {
  id: string;
  label: string;
  /** Inclusive start hour (0–23). */
  startHour: number;
  /** Exclusive end hour (1–24; wraps past midnight when endHour <= startHour). */
  endHour: number;
  mood: MoodMode;
  energyArc: EnergyArc;
  outroMode: 'smart' | 'full-outros' | 'club-mix';
  bpmRange: string;
  genres: string;
  targetVolumePct: number;
  /** Real search queries seeded into the player queue for this daypart. */
  seedQueries: readonly string[];
}

export interface VenueProfile {
  id: VenueTypeId;
  label: string;
  shortDesc: string;
  defaultEq: EqPresetId;
  defaultMaxVolumePct: number;
  defaultLanguage: VenueLanguageMix;
  blockExplicitByDefault: boolean;
  nightModeDefault: boolean;
  dayparts: readonly VenueDaypart[];
}

export interface VenueConfig {
  enabled: boolean;
  venueId: VenueTypeId;
  languageMix: VenueLanguageMix;
  eqPreset: EqPresetId;
  maxVolumePct: number;
  blockExplicit: boolean;
  loudnessLeveling: boolean;
  nightMode: boolean;
  weekendBoost: boolean;
  kioskPin: string;
  locked: boolean;
}

export const VENUE_PROFILES: readonly VenueProfile[] = [
  {
    id: 'shopping-mall',
    label: 'Shopping Mall',
    shortDesc: 'Bright, clean commercial pop',
    defaultEq: 'vocal-clarity',
    defaultMaxVolumePct: 76,
    defaultLanguage: 'hindi-english',
    blockExplicitByDefault: true,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'open',
        label: 'Morning Open',
        startHour: 9,
        endHour: 13,
        mood: 'auto',
        energyArc: 'build',
        outroMode: 'smart',
        bpmRange: '104–114 BPM',
        genres: 'Clean upbeat pop, feel-good Hindi, bright indie',
        targetVolumePct: 62,
        seedQueries: [
          'upbeat feel good pop hits clean',
          'morning bollywood happy songs',
          'bright indie pop playlist',
        ],
      },
      {
        id: 'afternoon',
        label: 'Midday Traffic',
        startHour: 13,
        endHour: 18,
        mood: 'upbeat',
        energyArc: 'steady',
        outroMode: 'smart',
        bpmRange: '110–120 BPM',
        genres: 'Commercial top 40, breezy Bollywood, tropical pop',
        targetVolumePct: 70,
        seedQueries: [
          'shopping mall pop hits clean',
          'trending bollywood feel good songs',
          'tropical house clean pop hits',
        ],
      },
      {
        id: 'evening-peak',
        label: 'Evening Crowd',
        startHour: 18,
        endHour: 22,
        mood: 'upbeat',
        energyArc: 'steady',
        outroMode: 'smart',
        bpmRange: '112–122 BPM',
        genres: 'High-energy clean pop, dance-pop, retail bangers',
        targetVolumePct: 74,
        seedQueries: [
          'upbeat dance pop hits clean',
          'new bollywood party hits clean',
          'nu disco retail upbeat playlist',
        ],
      },
    ],
  },
  {
    id: 'salon-india',
    label: 'Salon & Spa',
    shortDesc: 'Unplugged, lofi, serene',
    defaultEq: 'cafe-warm',
    defaultMaxVolumePct: 60,
    defaultLanguage: 'hindi-english',
    blockExplicitByDefault: true,
    nightModeDefault: true,
    dayparts: [
      {
        id: 'morning-calm',
        label: 'Morning Calm',
        startHour: 8,
        endHour: 13,
        mood: 'chill',
        energyArc: 'steady',
        outroMode: 'full-outros',
        bpmRange: '70–84 BPM',
        genres: 'Bollywood lofi, soft flute, peaceful acoustic',
        targetVolumePct: 48,
        seedQueries: [
          'relaxing spa salon ambient music',
          'hindi lofi chill songs',
          'soft acoustic bollywood unplugged',
        ],
      },
      {
        id: 'afternoon-pamper',
        label: 'Afternoon Care',
        startHour: 13,
        endHour: 18,
        mood: 'focus',
        energyArc: 'steady',
        outroMode: 'full-outros',
        bpmRange: '78–94 BPM',
        genres: 'Coke Studio acoustic, mellow indie, soft R&B',
        targetVolumePct: 54,
        seedQueries: [
          'bollywood unplugged romantic chill',
          'coke studio india soothing songs',
          'mellow acoustic indie chill',
        ],
      },
      {
        id: 'evening-unwind',
        label: 'Evening Unwind',
        startHour: 18,
        endHour: 22,
        mood: 'late-night',
        energyArc: 'wind-down',
        outroMode: 'full-outros',
        bpmRange: '72–86 BPM',
        genres: 'Warm soul, serene piano, soft Bollywood',
        targetVolumePct: 50,
        seedQueries: [
          'calm evening lounge bollywood lofi',
          'soft piano spa relaxation',
          'chill soulful acoustic covers',
        ],
      },
    ],
  },
  {
    id: 'cafe',
    label: 'Café / Bakery',
    shortDesc: 'Acoustic, bossa nova, lo-fi jazz',
    defaultEq: 'cafe-warm',
    defaultMaxVolumePct: 68,
    defaultLanguage: 'english',
    blockExplicitByDefault: true,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'morning',
        label: 'Morning Open',
        startHour: 7,
        endHour: 12,
        mood: 'chill',
        energyArc: 'steady',
        outroMode: 'smart',
        bpmRange: '80–96 BPM',
        genres: 'Indie acoustic, bossa nova, soft coffeehouse',
        targetVolumePct: 55,
        seedQueries: [
          'coffeehouse acoustic indie morning',
          'bossa nova cafe jazz',
          'soft acoustic guitar songs',
        ],
      },
      {
        id: 'midday',
        label: 'Midday Rush',
        startHour: 12,
        endHour: 17,
        mood: 'focus',
        energyArc: 'build',
        outroMode: 'smart',
        bpmRange: '92–104 BPM',
        genres: 'Lo-fi jazz, neo-soul, Hindi indie unplugged',
        targetVolumePct: 64,
        seedQueries: [
          'lofi jazz cafe study beats',
          'hindi indie acoustic cafe',
          'neo soul chill groove',
        ],
      },
      {
        id: 'evening',
        label: 'Golden Hour',
        startHour: 17,
        endHour: 23,
        mood: 'late-night',
        energyArc: 'wind-down',
        outroMode: 'full-outros',
        bpmRange: '78–94 BPM',
        genres: 'Mellow soul, warm guitar, ambient pop',
        targetVolumePct: 58,
        seedQueries: [
          'golden hour indie chill songs',
          'warm cafe acoustic evening',
          'anuv jain prateek kuhad chill indie',
        ],
      },
    ],
  },
  {
    id: 'restaurant',
    label: 'Casual Restaurant',
    shortDesc: 'Nu-disco, light soul, funk',
    defaultEq: 'cafe-warm',
    defaultMaxVolumePct: 72,
    defaultLanguage: 'hindi-english',
    blockExplicitByDefault: true,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'lunch',
        label: 'Lunch Service',
        startHour: 11,
        endHour: 16,
        mood: 'chill',
        energyArc: 'steady',
        outroMode: 'full-outros',
        bpmRange: '95–108 BPM',
        genres: 'Light soul, mellow pop covers, soft funk',
        targetVolumePct: 60,
        seedQueries: [
          'lunch restaurant background groove',
          'soft funk soul dining music',
          'pleasant hindi retro acoustic hits',
        ],
      },
      {
        id: 'dinner',
        label: 'Dinner Peak',
        startHour: 16,
        endHour: 22,
        mood: 'upbeat',
        energyArc: 'build',
        outroMode: 'smart',
        bpmRange: '104–116 BPM',
        genres: 'Nu-disco, global groove, warm electronic',
        targetVolumePct: 68,
        seedQueries: [
          'nu disco dinner lounge groove',
          'modern bollywood chill dining songs',
          'warm funk electronic restaurant',
        ],
      },
      {
        id: 'close',
        label: 'Late Tables',
        startHour: 22,
        endHour: 2,
        mood: 'late-night',
        energyArc: 'wind-down',
        outroMode: 'full-outros',
        bpmRange: '86–100 BPM',
        genres: 'Downtempo soul, jazz-hop, acoustic',
        targetVolumePct: 56,
        seedQueries: [
          'late night dining jazz soul',
          'downtempo lounge chillout',
          'soft late night hindi melodies',
        ],
      },
    ],
  },
  {
    id: 'fine-dining',
    label: 'Fine Dining',
    shortDesc: 'Chamber jazz, piano, ambient',
    defaultEq: 'flat',
    defaultMaxVolumePct: 58,
    defaultLanguage: 'instrumental',
    blockExplicitByDefault: true,
    nightModeDefault: true,
    dayparts: [
      {
        id: 'prep',
        label: 'Early Seating',
        startHour: 17,
        endHour: 20,
        mood: 'focus',
        energyArc: 'steady',
        outroMode: 'full-outros',
        bpmRange: '64–78 BPM',
        genres: 'Modern classical, felt piano, soft strings',
        targetVolumePct: 46,
        seedQueries: [
          'fine dining instrumental piano strings',
          'modern classical chamber music',
          'soft felt piano ambient',
        ],
      },
      {
        id: 'service',
        label: 'Full Service',
        startHour: 20,
        endHour: 24,
        mood: 'chill',
        energyArc: 'steady',
        outroMode: 'full-outros',
        bpmRange: '68–84 BPM',
        genres: 'Chamber jazz, vinyl instrumental, bossa',
        targetVolumePct: 52,
        seedQueries: [
          'smooth jazz dinner instrumental',
          'luxury restaurant bossa nova instrumental',
          'soft cello piano dining',
        ],
      },
    ],
  },
  {
    id: 'bar',
    label: 'Cocktail Bar / Lounge',
    shortDesc: 'Deep house, afro-house, funk',
    defaultEq: 'bar-bass',
    defaultMaxVolumePct: 86,
    defaultLanguage: 'english',
    blockExplicitByDefault: false,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'happy',
        label: 'Aperitif / Early',
        startHour: 17,
        endHour: 21,
        mood: 'chill',
        energyArc: 'build',
        outroMode: 'smart',
        bpmRange: '108–116 BPM',
        genres: 'Downtempo, retro funk, chilled remixes',
        targetVolumePct: 68,
        seedQueries: [
          'cocktail bar deep lounge mix',
          'sunset afro house chill',
          'retro bollywood lofi remix',
        ],
      },
      {
        id: 'peak',
        label: 'Peak Night',
        startHour: 21,
        endHour: 1,
        mood: 'upbeat',
        energyArc: 'steady',
        outroMode: 'club-mix',
        bpmRange: '116–124 BPM',
        genres: 'Deep house, afro-house, nu-disco',
        targetVolumePct: 82,
        seedQueries: [
          'deep house lounge bar mix',
          'afro house cocktail lounge',
          'bollywood deep house remix',
        ],
      },
      {
        id: 'after',
        label: 'Last Call',
        startHour: 1,
        endHour: 4,
        mood: 'late-night',
        energyArc: 'wind-down',
        outroMode: 'smart',
        bpmRange: '94–108 BPM',
        genres: 'Late-night R&B, dub chill, lo-fi house',
        targetVolumePct: 64,
        seedQueries: [
          'late night rnb lounge chill',
          'lofi house midnight vibes',
          'ambient dub chillout bar',
        ],
      },
    ],
  },
  {
    id: 'nightclub',
    label: 'Nightclub / Club',
    shortDesc: 'Club remixes, Punjabi, EDM',
    defaultEq: 'bar-bass',
    defaultMaxVolumePct: 96,
    defaultLanguage: 'punjabi-bollywood',
    blockExplicitByDefault: false,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'doors',
        label: 'Doors Open',
        startHour: 20,
        endHour: 22,
        mood: 'upbeat',
        energyArc: 'build',
        outroMode: 'club-mix',
        bpmRange: '120–126 BPM',
        genres: 'Melodic house, Afro-tech, warm-up remixes',
        targetVolumePct: 78,
        seedQueries: [
          'club warmup house mix',
          'bollywood afro house remix',
          'punjabi trap party warmup',
        ],
      },
      {
        id: 'main-floor',
        label: 'Main Floor Peak',
        startHour: 22,
        endHour: 2,
        mood: 'workout',
        energyArc: 'steady',
        outroMode: 'club-mix',
        bpmRange: '126–140 BPM',
        genres: 'Bollywood club remixes, Punjabi bangers, EDM',
        targetVolumePct: 92,
        seedQueries: [
          'bollywood dj club remix party',
          'punjabi nightclub dance bangers',
          'big room edm festival club hits',
        ],
      },
      {
        id: 'afterhours',
        label: 'After Hours',
        startHour: 2,
        endHour: 5,
        mood: 'upbeat',
        energyArc: 'wind-down',
        outroMode: 'club-mix',
        bpmRange: '118–128 BPM',
        genres: 'Melodic techno, progressive house, deep groove',
        targetVolumePct: 80,
        seedQueries: [
          'melodic techno afterhours mix',
          'progressive house late night club',
          'deep minimal tech groove',
        ],
      },
    ],
  },
  {
    id: 'gym',
    label: 'Gym / Studio',
    shortDesc: 'Techno, EDM, high-tempo',
    defaultEq: 'bar-bass',
    defaultMaxVolumePct: 92,
    defaultLanguage: 'punjabi-bollywood',
    blockExplicitByDefault: false,
    nightModeDefault: false,
    dayparts: [
      {
        id: 'warmup',
        label: 'Warmup',
        startHour: 6,
        endHour: 9,
        mood: 'workout',
        energyArc: 'build',
        outroMode: 'club-mix',
        bpmRange: '122–134 BPM',
        genres: 'Progressive house, energetic hip-hop',
        targetVolumePct: 78,
        seedQueries: [
          'gym warmup house hip hop',
          'energetic workout beats morning',
          'upbeat punjabi workout songs',
        ],
      },
      {
        id: 'peak-floor',
        label: 'Peak Session',
        startHour: 9,
        endHour: 21,
        mood: 'workout',
        energyArc: 'steady',
        outroMode: 'club-mix',
        bpmRange: '128–145 BPM',
        genres: 'Melodic techno, EDM, Punjabi workout hits',
        targetVolumePct: 88,
        seedQueries: [
          'punjabi gym workout bangers',
          'hard techno edm workout mix',
          'high energy bollywood gym songs',
        ],
      },
      {
        id: 'cooldown',
        label: 'Late Stretch',
        startHour: 21,
        endHour: 23,
        mood: 'chill',
        energyArc: 'wind-down',
        outroMode: 'smart',
        bpmRange: '92–108 BPM',
        genres: 'Ambient electronic, cool-down R&B',
        targetVolumePct: 62,
        seedQueries: [
          'gym cooldown stretch ambient',
          'chill electronic post workout',
          'soft rnb recovery playlist',
        ],
      },
    ],
  },
];

const STORAGE_KEY = 'bitchord:venue-config';
const RECENT_TRACKS_KEY = 'bitchord:venue-recent-tracks';
const NO_REPEAT_WINDOW_MS = 4 * 60 * 60 * 1000; // 4 hours

function normalizeVenueId(raw: unknown): VenueTypeId {
  if (raw === 'retail') return 'shopping-mall';
  const match = VENUE_PROFILES.find((v) => v.id === raw);
  return match ? match.id : 'cafe';
}

function normalizeLanguageMix(raw: unknown, fallback: VenueLanguageMix): VenueLanguageMix {
  const valid: VenueLanguageMix[] = [
    'instrumental',
    'english',
    'hindi-english',
    'punjabi-bollywood',
    'regional',
  ];
  return typeof raw === 'string' && valid.includes(raw as VenueLanguageMix)
    ? (raw as VenueLanguageMix)
    : fallback;
}

export function getVenueProfile(id: VenueTypeId): VenueProfile {
  const normalized = normalizeVenueId(id);
  return VENUE_PROFILES.find((v) => v.id === normalized) ?? VENUE_PROFILES[0]!;
}

export function getActiveDaypart(profile: VenueProfile, date = new Date()): VenueDaypart {
  const hour = date.getHours();
  for (const dp of profile.dayparts) {
    if (dp.startHour < dp.endHour) {
      if (hour >= dp.startHour && hour < dp.endHour) return dp;
    } else {
      if (hour >= dp.startHour || hour < dp.endHour) return dp;
    }
  }
  return profile.dayparts[0]!;
}

export function isWeekendDay(date = new Date()): boolean {
  const d = date.getDay();
  return d === 0 || d === 5 || d === 6; // Fri, Sat, Sun
}

export function formatHourRange(startHour: number, endHour: number): string {
  const fmt = (h: number) => {
    const normalized = ((h % 24) + 24) % 24;
    const suffix = normalized >= 12 ? 'PM' : 'AM';
    const h12 = normalized % 12 === 0 ? 12 : normalized % 12;
    return `${h12} ${suffix}`;
  };
  return `${fmt(startHour)}–${fmt(endHour)}`;
}

export function defaultVenueConfig(venueId: VenueTypeId = 'shopping-mall'): VenueConfig {
  const profile = getVenueProfile(venueId);
  return {
    enabled: false,
    venueId: profile.id,
    languageMix: profile.defaultLanguage,
    eqPreset: profile.defaultEq,
    maxVolumePct: profile.defaultMaxVolumePct,
    blockExplicit: profile.blockExplicitByDefault,
    loudnessLeveling: true,
    nightMode: profile.nightModeDefault,
    weekendBoost: true,
    kioskPin: '',
    locked: false,
  };
}

export function loadVenueConfig(): VenueConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultVenueConfig();
    const parsed = JSON.parse(raw) as Partial<VenueConfig>;
    const profile = getVenueProfile(normalizeVenueId(parsed.venueId));
    return {
      enabled: Boolean(parsed.enabled),
      venueId: profile.id,
      languageMix: normalizeLanguageMix(parsed.languageMix, profile.defaultLanguage),
      eqPreset: (parsed.eqPreset as EqPresetId) || profile.defaultEq,
      maxVolumePct:
        typeof parsed.maxVolumePct === 'number'
          ? Math.max(30, Math.min(100, Math.round(parsed.maxVolumePct)))
          : profile.defaultMaxVolumePct,
      blockExplicit:
        typeof parsed.blockExplicit === 'boolean'
          ? parsed.blockExplicit
          : profile.blockExplicitByDefault,
      loudnessLeveling:
        typeof parsed.loudnessLeveling === 'boolean' ? parsed.loudnessLeveling : true,
      nightMode:
        typeof parsed.nightMode === 'boolean' ? parsed.nightMode : profile.nightModeDefault,
      weekendBoost: typeof parsed.weekendBoost === 'boolean' ? parsed.weekendBoost : true,
      kioskPin:
        typeof parsed.kioskPin === 'string'
          ? parsed.kioskPin.replace(/\D/g, '').slice(0, 4)
          : '',
      locked: Boolean(parsed.locked && parsed.kioskPin),
    };
  } catch {
    return defaultVenueConfig();
  }
}

export function saveVenueConfig(config: VenueConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

// ---- Runtime Enforcement Helpers (called from player.ts) ----------------------------

export const KIOSK_MAX_ATTEMPTS = 5;
export const KIOSK_LOCKOUT_MS = 30_000;

export interface KioskPinAttemptState {
  failedAttempts: number;
  lockedUntilMs: number;
}

export function normalizeKioskPin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function verifyKioskPin(config: Pick<VenueConfig, 'kioskPin'>, candidate: string): boolean {
  const expected = normalizeKioskPin(config.kioskPin);
  if (expected.length !== 4) return false;
  const actual = normalizeKioskPin(candidate);
  if (actual.length !== 4) return false;
  let diff = 0;
  for (let i = 0; i < 4; i += 1) {
    diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Validates a kiosk unlock PIN attempt with a 30-second cooldown after 5 consecutive failures.
 */
export function evaluatePinAttempt(
  state: KioskPinAttemptState,
  config: Pick<VenueConfig, 'kioskPin'>,
  candidate: string,
  nowMs = Date.now(),
): { unlocked: boolean; remainingLockMs: number; nextState: KioskPinAttemptState } {
  if (state.lockedUntilMs > nowMs) {
    return {
      unlocked: false,
      remainingLockMs: state.lockedUntilMs - nowMs,
      nextState: state,
    };
  }
  if (verifyKioskPin(config, candidate)) {
    return {
      unlocked: true,
      remainingLockMs: 0,
      nextState: { failedAttempts: 0, lockedUntilMs: 0 },
    };
  }
  const failedAttempts = state.failedAttempts + 1;
  if (failedAttempts >= KIOSK_MAX_ATTEMPTS) {
    const lockedUntilMs = nowMs + KIOSK_LOCKOUT_MS;
    return {
      unlocked: false,
      remainingLockMs: KIOSK_LOCKOUT_MS,
      nextState: { failedAttempts: 0, lockedUntilMs },
    };
  }
  return {
    unlocked: false,
    remainingLockMs: 0,
    nextState: { failedAttempts, lockedUntilMs: 0 },
  };
}

/** Returns the active volume ceiling (0.3–1.0) when Venue Mode is enabled, else null. */
export function getVenueMaxVolume(): number | null {
  const cfg = loadVenueConfig();
  if (!cfg.enabled) return null;
  return Math.max(0.3, Math.min(1, cfg.maxVolumePct / 100));
}

/** Returns true when Venue Mode is enabled and explicit tracks should be blocked. */
export function shouldVenueBlockExplicit(): boolean {
  const cfg = loadVenueConfig();
  return cfg.enabled && cfg.blockExplicit;
}

/** Returns true when Venue Mode is active (used for instant start & zero-silence failover). */
export function isVenueModeActive(): boolean {
  return loadVenueConfig().enabled;
}

// ---- 4-Hour No-Repeat Guard ---------------------------------------------------------

function loadRecentMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(RECENT_TRACKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordVenueTrackPlayed(videoId: string): void {
  if (!videoId) return;
  try {
    const now = Date.now();
    const map = loadRecentMap();
    map[videoId] = now;
    // Prune entries older than 4 hours
    const pruned: Record<string, number> = {};
    for (const [id, ts] of Object.entries(map)) {
      if (typeof ts === 'number' && now - ts < NO_REPEAT_WINDOW_MS) {
        pruned[id] = ts;
      }
    }
    localStorage.setItem(RECENT_TRACKS_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage quota errors
  }
}

export function getVenueRecentIds(windowMs = NO_REPEAT_WINDOW_MS): Set<string> {
  const now = Date.now();
  const map = loadRecentMap();
  const set = new Set<string>();
  for (const [id, ts] of Object.entries(map)) {
    if (typeof ts === 'number' && now - ts < windowMs) {
      set.add(id);
    }
  }
  return set;
}

export function clearVenueRecentIds(): void {
  try {
    localStorage.removeItem(RECENT_TRACKS_KEY);
  } catch {
    // Ignore
  }
}

// ---- Venue Query Builder & Live Search-to-Queue -------------------------------------

function languageModifierQueries(
  profile: VenueProfile,
  daypart: VenueDaypart,
  languageMix: VenueLanguageMix,
): string[] {
  const calmVenue = profile.id === 'salon-india' || profile.id === 'fine-dining';
  const highEnergy = profile.id === 'nightclub' || profile.id === 'gym';

  switch (languageMix) {
    case 'instrumental':
      if (calmVenue) return ['calm instrumental spa piano flute', 'peaceful acoustic guitar instrumental'];
      if (highEnergy) return ['instrumental techno house club beats', 'edm instrumental workout mix'];
      return ['smooth instrumental lounge jazz', 'ambient chill instrumental cafe'];
    case 'english':
      if (profile.id === 'salon-india') return ['soft acoustic english indie chill', 'relaxing english spa vocals'];
      if (profile.id === 'shopping-mall') return ['clean upbeat english pop hits', 'feel good english retail pop'];
      if (highEnergy) return ['edm dance club hits english', 'english workout hip hop house'];
      return [...daypart.seedQueries.slice(0, 2)];
    case 'hindi-english':
      if (profile.id === 'salon-india') return ['bollywood lofi unplugged chill', 'soft acoustic indie hindi english'];
      if (profile.id === 'shopping-mall') return ['trending bollywood happy pop hits', 'clean upbeat english pop songs'];
      if (profile.id === 'bar') return ['bollywood deep house lounge', 'english afro house chill'];
      if (highEnergy) return ['bollywood club remix party', 'high energy english edm hits'];
      return ['hindi indie acoustic cafe', 'english mellow pop chill'];
    case 'punjabi-bollywood':
      if (calmVenue) return ['soft punjabi acoustic chill', 'bollywood unplugged romantic lofi'];
      if (profile.id === 'shopping-mall') return ['upbeat punjabi pop clean hits', 'feel good bollywood dance songs'];
      if (highEnergy) return ['punjabi nightclub party bangers', 'bollywood dj remix dance'];
      return ['modern punjabi chill groove', 'bollywood feel good hits'];
    case 'regional':
      if (calmVenue) return ['rabindra sangeet acoustic chill', 'soft tamil melody unplugged'];
      if (profile.id === 'shopping-mall') return ['upbeat tamil telugu pop hits', 'trending bengali indie pop'];
      if (highEnergy) return ['tamil kuthu dance party hits', 'telugu dj club remix songs'];
      return ['bengali indie acoustic songs', 'indian regional chill indie'];
  }
}

export function buildVenueSeedQueries(
  profile: VenueProfile,
  daypart: VenueDaypart,
  languageMix: VenueLanguageMix,
  weekendBoost: boolean,
): string[] {
  const queries = [
    ...languageModifierQueries(profile, daypart, languageMix),
    ...daypart.seedQueries,
  ];
  if (weekendBoost && isWeekendDay()) {
    if (profile.id === 'shopping-mall') queries.unshift('weekend upbeat party pop clean hits');
    if (profile.id === 'bar' || profile.id === 'nightclub') queries.unshift('friday saturday night club remix mix');
    if (profile.id === 'cafe' || profile.id === 'restaurant') queries.unshift('weekend brunch upbeat groove indie');
  }
  return [...new Set(queries)].slice(0, 3);
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

export async function applyVenueSettingsToPlayer(
  cfg: VenueConfig,
  daypart: VenueDaypart,
): Promise<void> {
  const { usePlayer } = await import('@/state/player');
  const p = usePlayer.getState();
  p.setAutoplay(true);
  p.setMood(daypart.mood);
  p.setEnergyArc(daypart.energyArc);
  p.setAutomixOutroMode(daypart.outroMode);
  p.setLoudnessNormalization(cfg.loudnessLeveling);
  p.setNightMode(cfg.nightMode);
  p.setEqEnabled(cfg.eqPreset !== 'flat');
  p.setEqPreset(cfg.eqPreset);
  const boost = cfg.weekendBoost && isWeekendDay() ? 4 : 0;
  const target = Math.min(cfg.maxVolumePct, daypart.targetVolumePct + boost) / 100;
  p.setVolume(Math.max(0.05, Math.min(1, target)));
}

export async function loadAndPlayVenueQueue(
  cfg: VenueConfig,
  daypart: VenueDaypart,
  opts: { forceFresh?: boolean } = {},
): Promise<{ queued: number; filteredExplicit: number; skippedRepeats: number }> {
  const profile = getVenueProfile(cfg.venueId);
  const queries = buildVenueSeedQueries(profile, daypart, cfg.languageMix, cfg.weekendBoost);
  const [{ searchSongs }, { usePlayer }] = await Promise.all([
    import('@/data/music/api'),
    import('@/state/player'),
  ]);

  const settled = await Promise.allSettled(queries.map((q) => searchSongs(q)));
  const seen = new Set<string>();
  const allCandidates: Track[] = [];
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) continue;
    for (const track of res.value) {
      if (!track?.videoId || seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      allCandidates.push(track);
    }
  }

  let filteredExplicit = 0;
  const safeTracks = cfg.blockExplicit
    ? allCandidates.filter((t) => {
        if (t.explicit) {
          filteredExplicit += 1;
          return false;
        }
        return true;
      })
    : allCandidates;

  const recentIds = opts.forceFresh ? new Set<string>() : getVenueRecentIds();
  let skippedRepeats = 0;
  const freshTracks = safeTracks.filter((t) => {
    if (recentIds.has(t.videoId)) {
      skippedRepeats += 1;
      return false;
    }
    return true;
  });

  const pool = freshTracks.length >= 6 ? freshTracks : safeTracks;
  const finalTracks = shuffleArray(pool).slice(0, 28);

  if (finalTracks.length > 0) {
    await applyVenueSettingsToPlayer(cfg, daypart);
    usePlayer.getState().playTracks(finalTracks, 0, {
      title: `${profile.label} · ${daypart.label}`,
      type: 'queue',
    });
    if (finalTracks[0]?.videoId) {
      recordVenueTrackPlayed(finalTracks[0].videoId);
    }
  } else {
    await applyVenueSettingsToPlayer(cfg, daypart);
  }

  return { queued: finalTracks.length, filteredExplicit, skippedRepeats };
}

// ---- Live 60-Second Daypart Auto-Scheduler ------------------------------------------

let lastScheduledKey: string | null = null;

export function startVenueScheduler(): () => void {
  const tick = () => {
    const cfg = loadVenueConfig();
    if (!cfg.enabled) {
      lastScheduledKey = null;
      return;
    }
    const profile = getVenueProfile(cfg.venueId);
    const activeDp = getActiveDaypart(profile);
    const key = `${cfg.venueId}:${activeDp.id}:${cfg.languageMix}`;
    if (lastScheduledKey === null) {
      // First tick on mount: record current daypart without interrupting ongoing playback.
      lastScheduledKey = key;
      return;
    }
    if (lastScheduledKey !== key) {
      lastScheduledKey = key;
      void loadAndPlayVenueQueue(cfg, activeDp).then(({ queued }) => {
        void import('@/state/toast').then(({ toast }) => {
          toast(
            queued > 0
              ? `Venue switched to ${activeDp.label} · ${queued} fresh tracks queued`
              : `Venue switched to ${activeDp.label}`,
          );
        });
      });
    }
  };

  tick();
  const id = window.setInterval(tick, 60_000);
  return () => window.clearInterval(id);
}

/** Syncs the scheduler's key when the user manually applies a venue or daypart. */
export function markVenueDaypartActive(venueId: VenueTypeId, daypartId: string, languageMix: VenueLanguageMix): void {
  lastScheduledKey = `${venueId}:${daypartId}:${languageMix}`;
}
