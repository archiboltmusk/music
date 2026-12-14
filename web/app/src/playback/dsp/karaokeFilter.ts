export interface KaraokeFilterNode {
  input: AudioNode;
  output: AudioNode;
  setEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

/**
 * Zero-latency stereo center-channel vocal suppressor using Web Audio
 * mid-side subtraction (L - R) with a clean bypass path.
 */
export function createKaraokeFilter(ctx: AudioContext): KaraokeFilterNode {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();

  const splitter = ctx.createChannelSplitter(2);
  const invertR = ctx.createGain();
  invertR.gain.value = -1;

  // Dry path (normal stereo)
  dryGain.gain.value = 1;
  input.connect(dryGain);
  dryGain.connect(output);

  // Wet path (L - R center-channel cancellation)
  wetGain.gain.value = 0;
  input.connect(splitter);
  splitter.connect(wetGain, 0);
  splitter.connect(invertR, 1);
  invertR.connect(wetGain);
  wetGain.connect(output);

  return {
    input,
    output,
    setEnabled(enabled: boolean) {
      const now = ctx.currentTime;
      dryGain.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.02);
      wetGain.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.02);
    },
    dispose() {
      input.disconnect();
      dryGain.disconnect();
      splitter.disconnect();
      invertR.disconnect();
      wetGain.disconnect();
    },
  };
}
