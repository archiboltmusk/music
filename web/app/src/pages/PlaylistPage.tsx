import { Download, FileDown, ImagePlus, RotateCcw, Search, X } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { DetailHeader } from '@/components/music/DetailHeader';
import { OfflineSyncButton } from '@/components/music/OfflineSyncButton';
import { resizeImageToDataUrl, useCustomCovers } from '@/data/music/customCovers';
import { downloadPlaylistM3u8 } from '@/data/music/playlistExport';
import { downloadTracksBatch } from '@/playback/download';
import { toast } from '@/state/toast';
import { playList, shuffleList } from '@/components/music/play';
import { LoadError, LoadMoreError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { usePlaylist, useYouTubeReady } from '@/data/music/queries';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { PlaylistSkeleton } from '@/skeletons/PageSkeletons';
import { detailFooter } from './pageStyles';

/** A playlist (report §14): header, then the artwork track list, loading on as you scroll. */
export default function PlaylistPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const { missing } = useYouTubeReady();
  const playlist = usePlaylist(id);
  const rawHeader = playlist.data?.pages[0]?.header ?? null;
  const customCover = useCustomCovers((s) => s.covers[id] ?? null);
  const setCustomCover = useCustomCovers((s) => s.setCover);
  const clearCustomCover = useCustomCovers((s) => s.clearCover);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const header = useMemo(
    () => (rawHeader && customCover ? { ...rawHeader, thumbnail: customCover } : rawHeader),
    [rawHeader, customCover],
  );
  const [filter, setFilter] = useState('');
  usePageTint(useArtworkColor(header?.thumbnail));

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = playlist;
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const tracks = useMemo(() => playlist.data?.pages.flatMap((page) => page.tracks) ?? [], [playlist.data]);
  const query = filter.trim().toLowerCase();
  const filteredTracks = useMemo(() => {
    if (!query) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(query) ||
        t.artists.some((a) => a.name.toLowerCase().includes(query)) ||
        (t.album?.name.toLowerCase().includes(query) ?? false),
    );
  }, [tracks, query]);

  if (missing) return <NeedsExtension />;
  if (playlist.isError && !playlist.data) return <LoadError error={playlist.error} onRetry={() => void playlist.refetch()} />;
  if (!playlist.data || !header) return <PlaylistSkeleton />;

  const context = { source: { title: header.title, type: 'playlist' as const, id } };
  return (
    <>
      <DetailHeader
        info={header}
        source={context.source}
        canPlay={tracks.length > 0}
        onPlay={() => playList(filteredTracks.length ? filteredTracks : tracks, 0, context)}
        onShuffle={() => shuffleList(filteredTracks.length ? filteredTracks : tracks, context)}
        extra={
          <div className="flex items-center gap-2">
            <OfflineSyncButton
              collectionId={`playlist:${id}`}
              kind="playlist"
              title={header.title}
              artworkUrl={header.thumbnail}
              tracks={tracks}
            />
            <input
              ref={coverInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                void resizeImageToDataUrl(file)
                  .then((dataUrl) => {
                    setCustomCover(id, dataUrl);
                    toast('Updated playlist cover');
                  })
                  .catch(() => toast('Could not load image'));
              }}
            />
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-white/12 bg-white/[0.06] px-3.5 type-subhead-emphasized text-primary transition-colors hover:bg-white/[0.12]"
              title="Set custom playlist cover"
            >
              <ImagePlus size={15} />
              <span>Cover</span>
            </button>
            {customCover && (
              <button
                type="button"
                onClick={() => clearCustomCover(id)}
                className="inline-flex h-9 items-center gap-1 rounded-pill border border-white/12 bg-white/[0.06] px-2.5 type-subhead-emphasized text-secondary transition-colors hover:text-primary"
                title="Reset custom playlist cover"
              >
                <RotateCcw size={14} />
              </button>
            )}
            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void downloadTracksBatch(tracks, header.title)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-white/12 bg-white/[0.06] px-3.5 type-subhead-emphasized text-primary transition-colors hover:bg-white/[0.12]"
                  title="Download playlist in lossless FLAC (when available from addons)"
                >
                  <Download size={15} />
                  <span>Download FLAC</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadPlaylistM3u8(header.title, tracks)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-white/12 bg-white/[0.06] px-3.5 type-subhead-emphasized text-primary transition-colors hover:bg-white/[0.12]"
                  title="Export portable .m3u8 playlist (no platform lock-in)"
                >
                  <FileDown size={15} />
                  <span>Export .m3u8</span>
                </button>
              </>
            )}
          </div>
        }
      />
      {tracks.length > 0 && (
        <div className="mb-3 flex items-center gap-2 px-1">
          <div className="relative flex-1 max-w-xs">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-secondary" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter in playlist..."
              aria-label="Filter in playlist"
              className="h-8 w-full rounded-pill border border-white/10 bg-white/[0.06] pr-8 pl-8 type-footnote text-primary placeholder:text-tertiary focus:border-white/25 focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                aria-label="Clear playlist filter"
                onClick={() => setFilter('')}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-secondary hover:text-primary"
              >
                <X size={14} />
              </button>
            )}
          </div>
          {query && (
            <span className="type-footnote text-secondary">
              {filteredTracks.length} of {tracks.length}
            </span>
          )}
        </div>
      )}
      <TrackList tracks={filteredTracks} variant="playlist" onNearEnd={onNearEnd} source={context.source} />
      {isFetchingNextPage && <div className="flex justify-center py-5 type-callout text-secondary">Loading more songs…</div>}
      {playlist.isFetchNextPageError && <LoadMoreError onRetry={() => void fetchNextPage()} />}
      <footer className={detailFooter}>
        <p>{header.meta}</p>
      </footer>
    </>
  );
}
