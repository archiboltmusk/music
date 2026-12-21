/**
 * Starts [audio] (when [autoplay]) and resolves once its first audio is in, as
 * [firstAudio] reports it (canplay, a timeout or a refused stream). play() on its
 * own only settles once sound flows, so a stream refused before any arrived left
 * the load waiting on it for good, never trying the next client.
 */
export async function startAudio(
  audio: Pick<HTMLMediaElement, 'play'>,
  autoplay: boolean,
  firstAudio: Promise<void>,
  onBlocked: () => void,
): Promise<void> {
  const started = autoplay
    ? audio.play().catch((error: unknown) => {
        // Autoplay without a gesture is refused; the track is loaded and the play button will start it.
        if (error instanceof DOMException && error.name === 'NotAllowedError') onBlocked();
        else throw error;
      })
    : null;
  await Promise.all([started, firstAudio]);
}
