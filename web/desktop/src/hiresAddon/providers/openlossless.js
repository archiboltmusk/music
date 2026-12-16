import crypto from 'node:crypto';
import { describeAudioUrl, qualityLabel } from '../flac.js';
import { searchCache, streamCache, probeCache } from '../cache.js';

const PREFIX = 'ol';

function decodeHtml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function decryptJioSaavn(encUrl, bitrate = '320') {
  try {
    const decipher = crypto.createDecipheriv('des-ecb', Buffer.from('38346591', 'utf8'), null);
    decipher.setAutoPadding(true);
    let out = decipher.update(encUrl, 'base64', 'utf8');
    out += decipher.final('utf8');
    return out
      .replace('http://', 'https://')
      .replace(/_96\.mp4$/, `_${bitrate}.mp4`)
      .replace(/_160\.mp4$/, `_${bitrate}.mp4`);
  } catch {
    return null;
  }
}

async function fetchJson(url, timeoutMs = 4500) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ac.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchInternetArchive(query) {
  const q = `format:Flac AND mediatype:(audio OR etree) AND (${query})`;
  const data = await fetchJson(
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier,title,creator&rows=5&page=1&output=json`,
  );
  const docs = data?.response?.docs;
  if (!Array.isArray(docs)) return [];
  return docs.map((d) => ({
    id: `${PREFIX}:ia:${d.identifier}`,
    title: String(d.title || d.identifier),
    artist: Array.isArray(d.creator) ? d.creator.join(', ') : String(d.creator || 'Internet Archive'),
    album: 'Internet Archive (FLAC)',
    format: 'flac',
    audioQuality: 'LOSSLESS',
    artworkURL: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    source: 'Internet Archive',
  }));
}

async function searchJioSaavn(query) {
  const data = await fetchJson(
    `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&p=1&n=8&q=${encodeURIComponent(query)}`,
  );
  const results = Array.isArray(data?.results) ? data.results : [];
  const tracks = [];
  for (const r of results) {
    const enc = r?.more_info?.encrypted_media_url;
    const is320 = r?.more_info?.['320kbps'] === 'true' || r?.more_info?.['320kbps'] === true;
    const url = enc ? decryptJioSaavn(enc, is320 ? '320' : '160') : null;
    if (!url) continue;
    const artistList = r?.more_info?.artistMap?.primary_artists || [];
    const artist = Array.isArray(artistList) && artistList.length > 0
      ? artistList.map((a) => decodeHtml(a.name)).filter(Boolean).join(', ')
      : decodeHtml(r.subtitle || '');
    tracks.push({
      id: `${PREFIX}:js:${r.id}`,
      title: decodeHtml(r.title || r.song || ''),
      artist,
      album: decodeHtml(r?.more_info?.album || r.album || ''),
      duration: Number(r?.more_info?.duration || r.duration) || undefined,
      artworkURL: typeof r.image === 'string' ? r.image.replace('150x150', '500x500').replace('http://', 'https://') : undefined,
      format: 'm4a',
      audioQuality: is320 ? '320 kbps AAC' : '160 kbps AAC',
      _streamUrl: url,
      _bitrate: is320 ? 320 : 160,
      source: 'JioSaavn',
    });
  }
  return tracks;
}

export async function search(query) {
  const q = String(query || '').trim();
  if (!q) return { tracks: [], error: null };
  return searchCache.wrap(`ol:${q.toLowerCase()}`, async () => {
    const [ia, js] = await Promise.all([searchInternetArchive(q), searchJioSaavn(q)]);
    const tracks = [...ia, ...js];
    for (const t of tracks) {
      if (t._streamUrl) streamCache.set(`ol:meta:${t.id}`, t);
    }
    return { tracks: tracks.map(({ _streamUrl, _bitrate, ...rest }) => rest), error: null };
  });
}

export async function resolve(id) {
  const raw = String(id || '');
  if (raw.startsWith(`${PREFIX}:ia:`)) {
    const identifier = raw.slice(`${PREFIX}:ia:`.length);
    return streamCache.wrap(raw, async () => {
      const filesData = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}/files`);
      const files = filesData?.result;
      if (!Array.isArray(files)) return null;
      const flac = files.find((f) => typeof f.name === 'string' && /\.flac$/i.test(f.name) && f.source !== 'metadata');
      if (!flac) return null;
      const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(flac.name).replace(/%2F/g, '/')}`;
      const described = await probeCache.wrap(url, () => describeAudioUrl(url));
      if (described?.error || described.codec !== 'flac') return null;
      return {
        url: described.url,
        codec: 'flac',
        container: 'flac',
        manifest: 'none',
        mimeType: 'audio/flac',
        encrypted: false,
        sampleRate: described.sampleRate,
        bitDepth: described.bitDepth,
        channels: described.channels,
        bitrate: described.bitrate,
        format: 'flac',
        quality: qualityLabel(described),
        provider: 'Internet Archive',
      };
    });
  }
  if (raw.startsWith(`${PREFIX}:js:`)) {
    const meta = streamCache.get(`ol:meta:${raw}`);
    if (!meta?._streamUrl) return null;
    return {
      url: meta._streamUrl,
      codec: 'aac',
      container: 'm4a',
      manifest: 'none',
      mimeType: 'audio/mp4',
      encrypted: false,
      bitrate: meta._bitrate || 320,
      format: 'm4a',
      quality: `${meta._bitrate || 320} kbps AAC`,
      provider: 'JioSaavn',
    };
  }
  return null;
}

export const openlossless = { id: PREFIX, key: 'openlossless', name: 'OpenLossless + JioSaavn', search, resolve };
