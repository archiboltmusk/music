export interface MagnetInfo {
  infoHash: string;
  name: string;
  trackers: string[];
  uri: string;
}

export interface P2PSettings {
  enabled: boolean;
  maxCacheGb: 2 | 5 | 10;
  seedingEnabled: boolean;
}

const STORAGE_KEY = 'bitchord.p2p.settings.v1';

export function getP2PSettings(): P2PSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: true, maxCacheGb: 2, seedingEnabled: false };
    const parsed = JSON.parse(raw) as Partial<P2PSettings>;
    return {
      enabled: parsed.enabled ?? true,
      maxCacheGb: parsed.maxCacheGb === 5 || parsed.maxCacheGb === 10 ? parsed.maxCacheGb : 2,
      seedingEnabled: parsed.seedingEnabled ?? false,
    };
  } catch {
    return { enabled: true, maxCacheGb: 2, seedingEnabled: false };
  }
}

export function saveP2PSettings(next: P2PSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function parseMagnetUri(uri: string): MagnetInfo | null {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith('magnet:?')) return null;
  const query = trimmed.slice('magnet:?'.length);
  const params = new URLSearchParams(query);
  const xt = params.get('xt') ?? '';
  const match = xt.match(/urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
  if (!match?.[1]) return null;
  const infoHash = match[1].toLowerCase();
  const name = params.get('dn')?.trim() || `Torrent (${infoHash.slice(0, 8)})`;
  const trackers = params.getAll('tr').filter(Boolean);
  return { infoHash, name, trackers, uri: trimmed };
}
