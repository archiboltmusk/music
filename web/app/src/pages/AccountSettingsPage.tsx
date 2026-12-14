import { useState } from 'react';
import { SiDiscord, SiLastdotfm, SiSpotify, SiYoutubemusic } from 'react-icons/si';
import { MdOutlineExtension } from 'react-icons/md';
import { History, Radio, Sparkles } from 'lucide-react';
import { config } from '@/config';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { useDiscord } from '@/extension/useDiscord';
import { useExtension } from '@/extension/useExtension';
import { useYtAuth } from '@/extension/useYtAuth';
import { useHistorySettings } from '@/playback/historyReporting';
import {
  lastfmAuthUrl,
  lastfmGetMobileSession,
  testLastfmConnection,
  testListenBrainzConnection,
  useScrobbling,
} from '@/playback/scrobbling';
import { useYoutubePremium } from '@/playback/youtube/premium';
import { useSignedIn } from '@/data/music/queries';
import { toast } from '@/state/toast';
import { Glyph, LinkRow } from './SettingsPage';
import { CanvasToggle, DiscordIntegration, SpotifyIntegration, Toggle } from './IntegrationSettings';
import { settingsUi } from './settingsStyles';

function youtubeText(auth: ReturnType<typeof useYtAuth>): string {
  if (auth.state === 'checking') return 'Checking…';
  if (auth.state === 'unavailable') return 'Needs the extension';
  const { browserSignedIn, connected, active } = auth.auth;
  if (!browserSignedIn) return 'Not signed in';
  if (!connected) return 'Disconnected';
  return active ? active.name : 'Signed in';
}

/** Account Management (AccountScreen on the phone): integrations and account-scoped toggles. */
export default function AccountSettingsPage() {
  const extension = useExtension();
  const yt = useYtAuth();
  const discord = useDiscord();
  const shareHistory = useHistorySettings((s) => s.share);
  const setShareHistory = useHistorySettings((s) => s.setShare);
  const present = extension.state === 'present';
  const signedIn = useSignedIn();
  const premiumAudio = useYoutubePremium((s) => s.enabled);
  const setPremiumAudio = useYoutubePremium((s) => s.setEnabled);
  const discordText =
    discord.state === 'ready' && discord.discord.connected
      ? discord.discord.enabled
        ? 'On'
        : 'Off'
      : discord.state === 'ready' && discord.discord.available
        ? 'Not connected'
        : null;

  return (
    <div className={settingsUi.centered}>
      <PageHeader title="Account & Integrations" back fallback="/settings" />
      <div className={settingsUi.body}>
        <section className={settingsUi.group}>
          <div className={settingsUi.integration}>
            <Glyph Icon={SiYoutubemusic} color="#ffffff" ink="#ff0033" />
            <span className={settingsUi.integrationName}>YouTube Music</span>
            <span className={settingsUi.value}>{youtubeText(yt)}</span>
          </div>
          {yt.state === 'ready' && yt.auth.active && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider/60 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                {yt.auth.active.avatarUrl ? (
                  <img
                    src={yt.auth.active.avatarUrl}
                    alt={yt.auth.active.name}
                    referrerPolicy="no-referrer"
                    className="size-10 rounded-full object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div className="grid size-10 place-items-center rounded-full bg-white/10 type-body-emphasized text-primary">
                    {(yt.auth.active.name[0] ?? 'Y').toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate type-body-emphasized text-primary">{yt.auth.active.name}</span>
                    {yt.auth.active.brand && (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 type-caption-1 text-secondary">Brand</span>
                    )}
                  </div>
                  <p className="truncate type-footnote text-secondary">
                    {yt.auth.active.handle || 'YouTube Music channel'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <PrefetchLink to="/library/playlists" className="rounded-pill bg-quaternary px-2.5 py-1 type-caption-1 text-primary hover:bg-quinary">
                  Playlists
                </PrefetchLink>
                <PrefetchLink to="/recently-played" className="rounded-pill bg-quaternary px-2.5 py-1 type-caption-1 text-primary hover:bg-quinary">
                  History
                </PrefetchLink>
                <PrefetchLink to="/stats" className="rounded-pill bg-quaternary px-2.5 py-1 type-caption-1 text-primary hover:bg-quinary">
                  Stats
                </PrefetchLink>
              </div>
            </div>
          )}
          <div className={settingsUi.integration}>
            <Glyph Icon={SiSpotify} color="#1ed760" />
            <span className={settingsUi.integrationName}>Spotify</span>
            {present ? <SpotifyIntegration /> : <span className={settingsUi.value}>Needs the extension</span>}
          </div>
          {present && discord.state === 'ready' && discord.discord.available && (
            <LinkRow to="/settings/discord" icon={<Glyph Icon={SiDiscord} color="#5865f2" />} title="Discord" value={discordText} />
          )}
          {!config.desktop && (
            <LinkRow
              to="/extension"
              icon={<Glyph Icon={MdOutlineExtension} color="#636366" />}
              title="BitChord Extension"
              value={present ? `v${extension.extension.info.version}` : 'Not installed'}
            />
          )}
        </section>
        <section className={`${settingsUi.group} mt-3 empty:hidden`}>
          <Toggle
            label="Share Listening Activity to YouTube"
            detail={
              present && !extension.extension.info.capabilities.includes('yt.stats')
                ? 'Update the BitChord extension to share: this version can’t send plays to YouTube.'
                : 'Songs you play here go to your YouTube Music history and shape its recommendations.'
            }
            icon={<History size={18} />}
            checked={shareHistory}
            onChange={setShareHistory}
          />
          {/* With the account because it's a claim about the account: only a signed-in Premium session is offered the higher Opus rung. */}
          {signedIn && (
            <Toggle
              label="YouTube Premium Audio"
              detail="I have Premium: stream the higher-quality ~256 kbps Opus instead of the standard 160 kbps. Applies from the next song."
              icon={<Sparkles size={18} />}
              checked={premiumAudio}
              onChange={setPremiumAudio}
            />
          )}
          <CanvasToggle />
        </section>

        <h2 className="mt-2 px-1 type-title-3 text-secondary">Scrobbling</h2>
        <section className={settingsUi.group}>
          <ScrobblingControls />
        </section>
      </div>
    </div>
  );
}

function StatusBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 type-caption-2 font-medium ${
        ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/10 text-secondary'
      }`}
    >
      {label}
    </span>
  );
}

function ScrobblingControls() {
  const {
    lastfmEnabled,
    lastfmApiKey,
    lastfmApiSecret,
    lastfmSessionKey,
    lastfmUsername,
    listenbrainzEnabled,
    listenbrainzToken,
    listenbrainzUsername,
    listenbrainzEndpoint,
    scrobbleCount,
    setLastfmEnabled,
    setLastfmCredentials,
    disconnectLastfm,
    setListenbrainzEnabled,
    setListenbrainzToken,
    setListenbrainzUsername,
    setListenbrainzEndpoint,
  } = useScrobbling();
  const [username, setUsername] = useState(lastfmUsername);
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [testingLfm, setTestingLfm] = useState(false);
  const [testingLb, setTestingLb] = useState(false);

  const connectLastfm = async () => {
    if (!lastfmApiKey.trim() || !lastfmApiSecret.trim() || !username.trim() || !password) {
      toast('Enter Last.fm API Key, Secret, Username, and Password');
      return;
    }
    setSigningIn(true);
    try {
      const session = await lastfmGetMobileSession(lastfmApiKey, lastfmApiSecret, username, password);
      setLastfmCredentials({ lastfmSessionKey: session.key, lastfmUsername: session.name });
      setLastfmEnabled(true);
      setPassword('');
      toast(`Connected Last.fm as ${session.name}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Last.fm sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  const openLastfmWebAuth = () => {
    if (!lastfmApiKey.trim() || !lastfmApiSecret.trim()) {
      toast('Enter Last.fm API Key and Secret first');
      return;
    }
    window.open(lastfmAuthUrl(lastfmApiKey), '_blank', 'noopener');
  };

  const runTestLastfm = async () => {
    setTestingLfm(true);
    try {
      const res = await testLastfmConnection();
      toast(res.ok ? `Last.fm: ${res.detail}` : `Last.fm: ${res.detail}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Last.fm test failed');
    } finally {
      setTestingLfm(false);
    }
  };

  const runTestListenBrainz = async () => {
    setTestingLb(true);
    try {
      const res = await testListenBrainzConnection();
      toast(res.ok ? `ListenBrainz: ${res.detail}` : `ListenBrainz: ${res.detail}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ListenBrainz test failed');
    } finally {
      setTestingLb(false);
    }
  };

  return (
    <>
      <Toggle
        label="ListenBrainz Scrobbling"
        detail={
          listenbrainzUsername
            ? `Signed in as ${listenbrainzUsername} · Free, open-source, no API key required`
            : 'Free open-source scrobbling to listenbrainz.org (or a custom proxy) with your user token.'
        }
        icon={<Radio size={18} />}
        checked={listenbrainzEnabled}
        onChange={setListenbrainzEnabled}
      />
      {(listenbrainzEnabled || !listenbrainzToken) && (
        <div className="border-t border-divider/60 px-4 py-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <StatusBadge label="Free · No API Key" ok />
              <StatusBadge label={listenbrainzToken ? 'Token Active' : 'Needs Token'} ok={Boolean(listenbrainzToken)} />
            </div>
            <button
              type="button"
              disabled={testingLb}
              onClick={() => void runTestListenBrainz()}
              className="rounded-full bg-quaternary px-3 py-1 type-caption-1 text-primary hover:bg-quinary disabled:opacity-50"
            >
              {testingLb ? 'Testing…' : 'Test Connection'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="password"
              value={listenbrainzToken}
              onChange={(e) => setListenbrainzToken(e.target.value)}
              placeholder="Paste ListenBrainz User Token"
              className="rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
            />
            <input
              type="text"
              value={listenbrainzUsername}
              onChange={(e) => setListenbrainzUsername(e.target.value)}
              placeholder="ListenBrainz Username (for stats & recs)"
              className="rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
            />
          </div>
          <input
            type="url"
            value={listenbrainzEndpoint}
            onChange={(e) => setListenbrainzEndpoint(e.target.value)}
            placeholder="Custom Server URL (optional — e.g. Maloja / ListenBrainz proxy)"
            className="w-full rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
          />
        </div>
      )}

      <Toggle
        label="Last.fm Scrobbling"
        detail={
          lastfmSessionKey
            ? `Signed in as ${lastfmUsername || 'Last.fm user'} · ${scrobbleCount} scrobbled`
            : 'Send Now Playing and scrobbles to Last.fm (new API keys require Last.fm Pro).'
        }
        icon={<Glyph Icon={SiLastdotfm} color="#d51007" />}
        checked={lastfmEnabled}
        onChange={setLastfmEnabled}
      />
      {(lastfmEnabled || !lastfmSessionKey) && (
        <div className="border-t border-divider/60 px-4 py-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusBadge
              label={lastfmSessionKey ? 'Connected' : lastfmApiKey ? 'Needs Sign-In' : 'Needs API Key (Pro)'}
              ok={Boolean(lastfmSessionKey)}
            />
            <div className="flex items-center gap-2">
              {!lastfmSessionKey && (
                <button
                  type="button"
                  onClick={openLastfmWebAuth}
                  className="rounded-full bg-quaternary px-3 py-1 type-caption-1 text-primary hover:bg-quinary"
                >
                  Sign in via Web
                </button>
              )}
              <button
                type="button"
                disabled={testingLfm}
                onClick={() => void runTestLastfm()}
                className="rounded-full bg-quaternary px-3 py-1 type-caption-1 text-primary hover:bg-quinary disabled:opacity-50"
              >
                {testingLfm ? 'Testing…' : 'Test Connection'}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={lastfmApiKey}
              onChange={(e) => setLastfmCredentials({ lastfmApiKey: e.target.value.trim() })}
              placeholder="Last.fm API Key"
              className="rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
            />
            <input
              type="password"
              value={lastfmApiSecret}
              onChange={(e) => setLastfmCredentials({ lastfmApiSecret: e.target.value.trim() })}
              placeholder="Last.fm API Secret"
              className="rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
            />
          </div>
          {!lastfmSessionKey ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Last.fm Username"
                className="min-w-[140px] flex-1 rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="min-w-[140px] flex-1 rounded-lg border border-divider bg-surface-2 px-3 py-1.5 type-footnote text-primary outline-none focus:border-key"
              />
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void connectLastfm()}
                className="rounded-full bg-key px-3.5 py-1.5 type-footnote font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {signingIn ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <span className="type-footnote text-secondary">Connected as {lastfmUsername || 'Last.fm'}</span>
              <button
                type="button"
                onClick={disconnectLastfm}
                className="type-footnote text-red-400 hover:underline"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
