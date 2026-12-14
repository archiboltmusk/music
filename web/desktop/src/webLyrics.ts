import { net } from 'electron';

export interface WebLyricsResult {
  ok: boolean;
  lines?: string;
  sourceName?: string;
  sourceUrl?: string;
  error?: string;
}

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const BLOCKED_HOSTS = [
  'youtube.com',
  'youtu.be',
  'spotify.com',
  'apple.com',
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'tiktok.com',
  'wikipedia.org',
  'imdb.com',
  'amazon.com',
  'duckduckgo.com',
  'google.com',
  'bing.com',
  'reddit.com',
  'pinterest.com',
];

const PREFERRED_HINTS = [
  'lyrics',
  'lyric',
  'gdn8',
  'amarkobita',
  'genius',
  'musixmatch',
  'azlyrics',
  'lyricsmint',
  'glamsham',
  'bangla',
  'gaan',
  'kobita',
];

const NOISE_LINE_RE =
  /^(?:copyright|©|all rights reserved|privacy policy|terms of (?:use|service)|cookie|share this|facebook|twitter|whatsapp|telegram|pinterest|subscribe|also read|related|tags?:|comments?|leave a reply|menu|home|search|login|sign ?up|sign ?in|skip to content|advertisement|sponsored|read more|click here|download|mp3|youtube|spotify|watch video|song info|credits?:|singer:|lyrics?:|music:|starring:|director:|label:|released?:)/i;

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function htmlToLines(html: string): string[] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '\n')
    .replace(/<header[\s\S]*?<\/header>/gi, '\n')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '\n')
    .replace(/<aside[\s\S]*?<\/aside>/gi, '\n')
    .replace(/<form[\s\S]*?<\/form>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeEntities(cleaned)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());
}

function isLyricCandidateLine(line: string): boolean {
  if (!line) return false;
  if (line.length < 2 || line.length > 120) return false;
  if (/^https?:\/\//i.test(line)) return false;
  if (NOISE_LINE_RE.test(line)) return false;
  // Filter out lines that look like JSON, CSS, or breadcrumb navs.
  if (/[{}[\];]|^\s*•\s*$|›|»/.test(line) && !/^\[.*\]$/.test(line)) return false;
  return true;
}

export function extractBestLyricBlock(html: string): string | null {
  const rawLines = htmlToLines(html);
  // Group into contiguous lyric runs (allowing single blank lines between stanzas).
  const runs: string[][] = [];
  let current: string[] = [];
  let blankStreak = 0;

  for (const line of rawLines) {
    if (!line) {
      blankStreak++;
      if (blankStreak >= 2 && current.length > 0) {
        runs.push(current);
        current = [];
      }
      continue;
    }
    if (isLyricCandidateLine(line)) {
      blankStreak = 0;
      current.push(line);
    } else {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
      blankStreak = 0;
    }
  }
  if (current.length > 0) runs.push(current);

  let best: string[] | null = null;
  let bestScore = 0;
  for (const run of runs) {
    if (run.length < 8 || run.length > 160) continue;
    const avgLen = run.reduce((sum, l) => sum + l.length, 0) / run.length;
    if (avgLen < 8 || avgLen > 75) continue;
    const uniqueRatio = new Set(run.map((l) => l.toLowerCase())).size / run.length;
    if (uniqueRatio < 0.35) continue;
    // Prefer runs with typical verse length (12-70 lines).
    const lengthBonus = Math.min(run.length, 60) * 2;
    const score = lengthBonus + uniqueRatio * 20;
    if (score > bestScore) {
      bestScore = score;
      best = run;
    }
  }

  return best ? best.join('\n') : null;
}

function extractSearchUrls(ddgHtml: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const hrefRe = /href=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(ddgHtml)) !== null) {
    let target = decodeEntities(m[1] ?? '');
    if (target.startsWith('//')) target = `https:${target}`;
    if (target.includes('duckduckgo.com/l/?') || target.includes('uddg=')) {
      try {
        const parsed = new URL(target.startsWith('http') ? target : `https://duckduckgo.com${target}`);
        const uddg = parsed.searchParams.get('uddg');
        if (uddg) target = uddg;
      } catch {
        continue;
      }
    }
    if (!/^https?:\/\//i.test(target)) continue;
    let host = '';
    try {
      host = new URL(target).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) continue;
    if (seen.has(target)) continue;
    seen.add(target);
    urls.push(target);
  }

  return urls.sort((a, b) => {
    const aScore = PREFERRED_HINTS.reduce((acc, h) => (a.toLowerCase().includes(h) ? acc + 1 : acc), 0);
    const bScore = PREFERRED_HINTS.reduce((acc, h) => (b.toLowerCase().includes(h) ? acc + 1 : acc), 0);
    return bScore - aScore;
  });
}

async function fetchText(url: string, timeoutMs = 6000): Promise<string | null> {
  try {
    const res = await net.fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,bn;q=0.8,hi;q=0.7',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (ct && !ct.includes('html') && !ct.includes('text')) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function fetchWebLyrics(title: string, artist: string): Promise<WebLyricsResult> {
  const cleanTitle = title.replace(/\s*\((?:From|Official|Original|Lyrics|Audio|Video)[^)]*\)/gi, '').trim() || title.trim();
  const cleanArtist = artist.split(',')[0]?.trim() ?? artist.trim();
  const q = `${cleanTitle} ${cleanArtist} lyrics`.trim();
  if (!q) return { ok: false, error: 'Missing track title' };

  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  const searchHtml = await fetchText(searchUrl, 7000);
  if (!searchHtml) {
    return { ok: false, error: 'Web lyrics search timed out' };
  }

  const candidates = extractSearchUrls(searchHtml).slice(0, 4);
  if (candidates.length === 0) {
    return { ok: false, error: 'No lyric pages found on web search' };
  }

  for (const candidateUrl of candidates) {
    const html = await fetchText(candidateUrl, 5500);
    if (!html) continue;
    const lines = extractBestLyricBlock(html);
    if (lines) {
      let sourceName = 'Web';
      try {
        sourceName = new URL(candidateUrl).hostname.replace(/^www\./i, '');
      } catch {
        // Keep default.
      }
      return {
        ok: true,
        lines,
        sourceName,
        sourceUrl: candidateUrl,
      };
    }
  }

  return { ok: false, error: 'Found pages, but could not extract clean lyrics' };
}
