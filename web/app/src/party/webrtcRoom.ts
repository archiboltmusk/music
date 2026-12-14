export type P2PSyncMessage =
  | { type: 'play'; videoId: string; positionSec: number; sentAt: number }
  | { type: 'pause'; positionSec: number; sentAt: number }
  | { type: 'seek'; positionSec: number; sentAt: number };

export interface P2PRoomHandle {
  send: (msg: P2PSyncMessage) => void;
  close: () => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

/**
 * Creates a peer-to-peer WebRTC host room and returns an encoded SDP offer
 * plus a `completeHandshake(answerSdp)` callback.
 */
export async function createHostRoom(
  onMessage: (msg: P2PSyncMessage) => void,
  onStateChange?: (state: RTCDataChannelState) => void,
): Promise<{
  offerSdp: string;
  completeHandshake: (answerSdp: string) => Promise<void>;
  handle: P2PRoomHandle;
}> {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  const channel = pc.createDataChannel('music-sync', { ordered: true });

  channel.onopen = () => onStateChange?.(channel.readyState);
  channel.onclose = () => onStateChange?.(channel.readyState);
  channel.onmessage = (ev) => {
    try {
      onMessage(JSON.parse(String(ev.data)) as P2PSyncMessage);
    } catch {
      // Ignore malformed peer payloads.
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  return {
    offerSdp: JSON.stringify(pc.localDescription),
    completeHandshake: async (answerSdp: string) => {
      const desc = JSON.parse(answerSdp) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(desc);
    },
    handle: {
      send: (msg) => {
        if (channel.readyState === 'open') {
          channel.send(JSON.stringify(msg));
        }
      },
      close: () => {
        channel.close();
        pc.close();
      },
    },
  };
}

/**
 * Joins a peer-to-peer WebRTC room from a host's SDP offer and returns
 * the answer SDP to send back to the host.
 */
export async function joinGuestRoom(
  offerSdp: string,
  onMessage: (msg: P2PSyncMessage) => void,
  onStateChange?: (state: RTCDataChannelState) => void,
): Promise<{ answerSdp: string; handle: P2PRoomHandle }> {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  let channel: RTCDataChannel | null = null;

  pc.ondatachannel = (ev) => {
    channel = ev.channel;
    channel.onopen = () => onStateChange?.(channel!.readyState);
    channel.onclose = () => onStateChange?.(channel!.readyState);
    channel.onmessage = (msgEv) => {
      try {
        onMessage(JSON.parse(String(msgEv.data)) as P2PSyncMessage);
      } catch {
        // Ignore malformed peer payloads.
      }
    };
  };

  await pc.setRemoteDescription(JSON.parse(offerSdp) as RTCSessionDescriptionInit);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  return {
    answerSdp: JSON.stringify(pc.localDescription),
    handle: {
      send: (msg) => {
        if (channel?.readyState === 'open') {
          channel.send(JSON.stringify(msg));
        }
      },
      close: () => {
        channel?.close();
        pc.close();
      },
    },
  };
}
