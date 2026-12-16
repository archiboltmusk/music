import { useEffect, useRef, useState } from 'react';
import { AudioLines, AudioWaveform, Disc3, FastForward, Gauge, Globe, ListMusic, Sliders, Speaker, Upload, Volume2 } from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { getBridge } from '@/extension/bridge';
import { CROSSFADE_CHOICES, PLAYBACK_SPEED_CHOICES, getActiveDeviceProfileInfo, refreshHardwareAudioStatus, usePlayer } from '@/state/player';
import { AUTOMIX_BLEND_OPTIONS } from '@/playback/automix/choices';
import type { AutomixOutroMode } from '@/playback/automix/analysis/outroClassifier';
import { EQ_BAND_FREQUENCIES, EQ_PRESETS, type EqPresetId } from '@/playback/dsp/audioDsp';
import { parseAutoEqText } from '@/playback/dsp/autoeqImport';
import { isInvidiousFallbackEnabled, setInvidiousFallbackEnabled } from '@/playback/youtube/resolver';
import { toast } from '@/state/toast';
import { useTurnOnAutomix } from '@/shell/AutomixWarning';
import { Select } from '@/components/Select';
import { Toggle } from './IntegrationSettings';
import { settingsUi } from './settingsStyles';

function formatBandHz(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

/** Playback settings: autoplay, crossfade, automix, speed, skip silence, output device, DSP/EQ, nerd stats. */
export default function PlaybackSettingsPage() {
  const autoplay = usePlayer((s) => s.autoplay);
  const crossfadeSec = usePlayer((s) => s.crossfadeSec);
  const automix = usePlayer((s) => s.automix);
  const automixBars = usePlayer((s) => s.automixBars);
  const automixOutroMode = usePlayer((s) => s.automixOutroMode);
  const loudnessNormalization = usePlayer((s) => s.loudnessNormalization);
  const replayGainMode = usePlayer((s) => s.replayGainMode);
  const showNerdStats = usePlayer((s) => s.showNerdStats);
  const eqEnabled = usePlayer((s) => s.eqEnabled);
  const eqPreset = usePlayer((s) => s.eqPreset);
  const eqBands = usePlayer((s) => s.eqBands);
  const playbackSpeed = usePlayer((s) => s.playbackSpeed);
  const outputDeviceId = usePlayer((s) => s.outputDeviceId);
  const {
    setAutoplay,
    setCrossfade,
    setAutomixBars,
    setAutomixOutroMode,
    setLoudnessNormalization,
    setReplayGainMode,
    setShowNerdStats,
    setEqEnabled,
    setEqPreset,
    setEqBand,
    setPlaybackSpeed,
    setOutputDeviceId,
  } = usePlayer.getState();
  const automixWarning = useTurnOnAutomix();
  const autoEqInputRef = useRef<HTMLInputElement>(null);
  const [invidiousFallback, setInvidiousFallback] = useState(() => isInvidiousFallbackEnabled());
  const [, setProfileRevision] = useState(0);

  const [outputDevices, setOutputDevices] = useState<Array<{ value: string; label: string }>>([
    { value: 'default', label: 'System Default' },
  ]);

  useEffect(() => {
    let cancelled = false;
    const refreshDevices = async () => {
      const hw = await refreshHardwareAudioStatus().catch(() => null);
      if (cancelled) return;
      setProfileRevision((r) => r + 1);
      const hwName = hw?.supported && hw.deviceName ? hw.deviceName : getActiveDeviceProfileInfo().deviceName;
      const defaultLabel = hwName ? `System Default (${hwName})` : 'System Default';
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
        setOutputDevices([{ value: 'default', label: defaultLabel }]);
        return;
      }
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        const outputs = list.filter((d) => d.kind === 'audiooutput');
        const options: Array<{ value: string; label: string }> = [{ value: 'default', label: defaultLabel }];
        const seen = new Set<string>(['default']);
        outputs.forEach((d, idx) => {
          if (!d.deviceId || seen.has(d.deviceId)) return;
          seen.add(d.deviceId);
          const clean = d.label.replace(/^Default\s*-\s*/i, '').trim() || `Output Device ${idx + 1}`;
          options.push({ value: d.deviceId, label: clean });
        });
        setOutputDevices(options);
      } catch {
        setOutputDevices([{ value: 'default', label: defaultLabel }]);
      }
    };
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    const unsubBridge = getBridge()?.subscribe((ev) => {
      if (ev.event === 'audio.deviceChanged') {
        void refreshDevices();
      }
    });
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
      unsubBridge?.();
    };
  }, []);

  const presetOptions: Array<{ value: EqPresetId; label: string }> = [
    ...EQ_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    ...(eqPreset === 'custom' ? [{ value: 'custom' as const, label: 'Custom' }] : []),
  ];
  const activePresetDesc = EQ_PRESETS.find((p) => p.id === eqPreset)?.description ?? 'Custom 10-band EQ curve';

  return (
    <div className={settingsUi.centered}>
      <PageHeader title="Playback" back fallback="/settings" />
      <div className={settingsUi.body}>
        <section className={settingsUi.group}>
          <Toggle
            label="AutoPlay"
            detail="When the queue ends, keep playing similar music."
            icon={<ListMusic size={18} />}
            checked={autoplay}
            onChange={setAutoplay}
          />
          <Toggle
            label="Loudness Leveling"
            detail="Keeps volume steady across tracks while preserving album dynamics."
            icon={<Volume2 size={18} />}
            checked={loudnessNormalization}
            onChange={setLoudnessNormalization}
          />
          {loudnessNormalization && (
            <label className={settingsUi.controlRow}>
              <span className={settingsUi.rowIcon} aria-hidden="true">
                <Disc3 size={18} />
              </span>
              <span className="min-w-0 flex-1 flex flex-col">
                <span className="type-title-3 text-primary">ReplayGain Mode</span>
                <span className="type-footnote text-secondary">
                  Album preserves mastering dynamics within albums; Track levels every song equally.
                </span>
              </span>
              <Select<'track' | 'album'>
                label="ReplayGain Mode"
                value={replayGainMode}
                options={[
                  { value: 'album', label: 'Album' },
                  { value: 'track', label: 'Track' },
                ]}
                onChange={setReplayGainMode}
              />
            </label>
          )}
          <label className={settingsUi.controlRow}>
            <span className={settingsUi.rowIcon} aria-hidden="true">
              <AudioLines size={18} />
            </span>
            <span className={settingsUi.rowLabel}>Crossfade</span>
            <Select<number | 'automix'>
              label="Crossfade"
              value={automix ? 'automix' : crossfadeSec}
              options={[
                ...CROSSFADE_CHOICES.map((seconds) => ({ value: seconds, label: seconds === 0 ? 'Off' : `${seconds} seconds` })),
                { value: 'automix', label: 'Automix' },
              ]}
              onChange={(value) => (value === 'automix' ? automixWarning.turnOn() : setCrossfade(value))}
            />
          </label>
          {automixWarning.dialog}
          {automix && (
            <>
              <label className={settingsUi.controlRow}>
                <span className={settingsUi.rowIcon} aria-hidden="true">
                  <AudioWaveform size={18} />
                </span>
                <span className="min-w-0 flex-1 flex flex-col">
                  <span className="type-title-3 text-primary">Blend Length</span>
                  <span className="type-footnote text-secondary">
                    Shorter blends jump cleanly between songs; longer blends overlap like a continuous DJ set.
                  </span>
                </span>
                <Select
                  label="Blend Length"
                  value={automixBars}
                  options={AUTOMIX_BLEND_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                  onChange={setAutomixBars}
                />
              </label>
              <label className={settingsUi.controlRow}>
                <span className={settingsUi.rowIcon} aria-hidden="true">
                  <Disc3 size={18} />
                </span>
                <span className="min-w-0 flex-1 flex flex-col">
                  <span className="type-title-3 text-primary">Outro Handling</span>
                  <span className="type-footnote text-secondary">
                    Smart protects vocal codas and fade-outs while letting beat-driven endings mix early.
                  </span>
                </span>
                <Select<AutomixOutroMode>
                  label="Outro Handling"
                  value={automixOutroMode}
                  options={[
                    { value: 'smart', label: 'Smart' },
                    { value: 'full-outros', label: 'Full Outros' },
                    { value: 'club-mix', label: 'Club Mix' },
                  ]}
                  onChange={setAutomixOutroMode}
                />
              </label>
            </>
          )}
          <Toggle
            label="Show Stats for Nerds"
            detail="Codec, bitrate and sample rate under the artist in the full-screen player, and what Automix is doing."
            icon={<Gauge size={18} />}
            checked={showNerdStats}
            onChange={setShowNerdStats}
          />
          <Toggle
            label="Invidious Fallback Pool"
            detail="Automatically fall back to health-checked Invidious instances when YouTube clients are blocked or rate-limited."
            icon={<Globe size={18} />}
            checked={invidiousFallback}
            onChange={(enabled) => {
              setInvidiousFallback(enabled);
              setInvidiousFallbackEnabled(enabled);
            }}
          />
        </section>

        <h2 className="mt-2 px-1 type-title-3 text-secondary">Output & Equalizer</h2>
        <section className={settingsUi.group}>
          <label className={settingsUi.controlRow}>
            <span className={settingsUi.rowIcon} aria-hidden="true">
              <Speaker size={18} />
            </span>
            <span className="min-w-0 flex-1 flex flex-col">
              <span className="type-title-3 text-primary">Audio Output Device</span>
              <span className="type-footnote text-secondary">Route playback to your headphones, DAC, or speakers.</span>
            </span>
            <Select<string>
              label="Audio Output Device"
              value={outputDevices.some((d) => d.value === outputDeviceId) ? outputDeviceId : 'default'}
              options={outputDevices}
              onChange={(id) => void setOutputDeviceId(id)}
            />
          </label>
          <label className={settingsUi.controlRow}>
            <span className={settingsUi.rowIcon} aria-hidden="true">
              <FastForward size={18} />
            </span>
            <span className="min-w-0 flex-1 flex flex-col">
              <span className="type-title-3 text-primary">Playback Speed</span>
              <span className="type-footnote text-secondary">Adjust tempo from 0.5× to 2.0× without changing pitch.</span>
            </span>
            <Select<number>
              label="Playback Speed"
              value={playbackSpeed}
              options={PLAYBACK_SPEED_CHOICES.map((speed) => ({ value: speed, label: `${speed}×` }))}
              onChange={setPlaybackSpeed}
            />
          </label>
          <Toggle
            label="10-Band Equalizer"
            detail="Real-time parametric EQ for tuning bass, mids, and treble."
            icon={<Sliders size={18} />}
            checked={eqEnabled}
            onChange={setEqEnabled}
          />
          {eqEnabled && (
            <>
              <label className={settingsUi.controlRow}>
                <span className={settingsUi.rowIcon} aria-hidden="true">
                  <Disc3 size={18} />
                </span>
                <span className="min-w-0 flex-1 flex flex-col">
                  <span className="type-title-3 text-primary">EQ Profile</span>
                  <span className="type-footnote text-secondary">{activePresetDesc}</span>
                </span>
                <Select<EqPresetId>
                  label="EQ Profile"
                  value={eqPreset}
                  options={presetOptions}
                  onChange={setEqPreset}
                />
              </label>
              <div className="border-t border-divider/60 px-4 py-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="type-footnote text-secondary">Bands (-12 dB to +12 dB)</span>
                  <div className="flex items-center gap-3">
                    <input
                      ref={autoEqInputRef}
                      type="file"
                      accept=".txt,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        void file.text().then((txt) => {
                          const bands = parseAutoEqText(txt);
                          if (!bands) {
                            toast('Could not parse AutoEQ .txt file');
                            return;
                          }
                          bands.forEach((db, idx) => setEqBand(idx, db));
                          toast(`Imported AutoEQ curve from ${file.name}`);
                        });
                      }}
                    />
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 type-footnote text-secondary hover:text-primary"
                      onClick={() => autoEqInputRef.current?.click()}
                    >
                      <Upload size={12} />
                      <span>Import AutoEQ (.txt)</span>
                    </button>
                    <button
                      type="button"
                      className="type-footnote text-key hover:underline"
                      onClick={() => setEqPreset('flat')}
                    >
                      Reset Flat
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-x-3 gap-y-3 sm:grid-cols-10">
                  {EQ_BAND_FREQUENCIES.map((freq, idx) => {
                    const val = eqBands[idx] ?? 0;
                    return (
                      <div key={freq} className="flex flex-col items-center gap-1.5">
                        <span className="type-[500_11px/14px] tabular-nums text-secondary">
                          {val > 0 ? `+${val}` : val}
                        </span>
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={val}
                          aria-label={`${formatBandHz(freq)} Hz gain`}
                          onChange={(e) => setEqBand(idx, Number(e.target.value))}
                          className="h-24 w-2 cursor-pointer accent-key [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="type-[500_11px/14px] tabular-nums text-tertiary">{formatBandHz(freq)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>

        {automix && (
          <p className={settingsUi.footer}>
            Automix finds each song’s tempo, key and phrases, then blends on the beat: the next song is time-stretched to match, and
            the bass swaps over halfway. Where it can, it loops a few instrumental bars of each song and ramps the tempo between
            them. Songs it can’t read in time play to the end and crossfade. Based on AutoMix by David Finnegan (AGPL-3.0).
          </p>
        )}
      </div>
    </div>
  );
}
