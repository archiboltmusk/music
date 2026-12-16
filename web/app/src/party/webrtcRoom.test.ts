// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  compensatedPositionSec,
  decodeSignal,
  encodeSignal,
  leaveP2PRoom,
  setP2PLocked,
  shouldSeekForDrift,
  useP2PRoom,
  waitForIceGathering,
} from './webrtcRoom';
import { usePlayer } from '@/state/player';

describe('webrtcRoom helpers', () => {
  it('round-trips compact base64url and raw JSON SDP signals', () => {
    const desc: RTCSessionDescriptionInit = { type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n' };
    const encoded = encodeSignal(desc);
    expect(encoded).not.toContain('{');
    expect(decodeSignal(encoded)).toEqual(desc);
    expect(decodeSignal(JSON.stringify(desc))).toEqual(desc);
  });

  it('compensates playback position for network latency and clock offset', () => {
    expect(compensatedPositionSec(30, 10_000, 10_500, 0)).toBeCloseTo(30.5, 2);
    expect(compensatedPositionSec(30, 10_000, 9_500, 1_000)).toBeCloseTo(30.5, 2);
    expect(shouldSeekForDrift(30, 30.5)).toBe(false);
    expect(shouldSeekForDrift(30, 32.0)).toBe(true);
  });

  it('resolves immediately when ICE gathering is already complete', async () => {
    const mockPc = { iceGatheringState: 'complete' } as unknown as RTCPeerConnection;
    await expect(waitForIceGathering(mockPc, 50)).resolves.toBeUndefined();
  });

  it('enforces Event Lock PIN and enables AutoMix + loudness normalization', () => {
    usePlayer.getState().setAutomix(false);
    usePlayer.getState().setLoudnessNormalization(false);

    expect(setP2PLocked(true, '2468')).toBe(true);
    expect(useP2PRoom.getState().locked).toBe(true);
    expect(useP2PRoom.getState().hasPin).toBe(true);
    expect(usePlayer.getState().automix).toBe(true);
    expect(usePlayer.getState().loudnessNormalization).toBe(true);

    expect(setP2PLocked(false, '0000')).toBe(false);
    expect(useP2PRoom.getState().locked).toBe(true);
    expect(useP2PRoom.getState().error).toBe('Incorrect Event Lock PIN');

    expect(setP2PLocked(false, '2468')).toBe(true);
    expect(useP2PRoom.getState().locked).toBe(false);
    expect(useP2PRoom.getState().hasPin).toBe(false);
    expect(useP2PRoom.getState().error).toBeNull();
    leaveP2PRoom();
  });
});
