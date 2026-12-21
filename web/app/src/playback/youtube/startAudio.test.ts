import { describe, expect, it, vi } from 'vitest';
import { startAudio } from './startAudio';

const never = () => new Promise<void>(() => {});

describe('startAudio', () => {
  it('fails when no audio arrives, even though play() never settles', async () => {
    const refused = Promise.reject(new Error('Shaka 1001 HTTP 403'));
    await expect(startAudio({ play: never }, true, refused, () => {})).rejects.toThrow('403');
  });

  it('waits for play() and the first audio', async () => {
    let started = false;
    const play = () => Promise.resolve().then(() => void (started = true));
    await startAudio({ play }, true, Promise.resolve(), () => {});
    expect(started).toBe(true);
  });

  it('carries on when autoplay is blocked, and fails on any other play() error', async () => {
    const onBlocked = vi.fn();
    const blocked = () => Promise.reject(new DOMException('no gesture', 'NotAllowedError'));
    await startAudio({ play: blocked }, true, Promise.resolve(), onBlocked);
    expect(onBlocked).toHaveBeenCalledOnce();
    const broken = () => Promise.reject(new Error('decode'));
    await expect(startAudio({ play: broken }, true, Promise.resolve(), () => {})).rejects.toThrow('decode');
  });

  it('only waits for the first audio when not autoplaying', async () => {
    const play = vi.fn(never);
    await startAudio({ play }, false, Promise.resolve(), () => {});
    expect(play).not.toHaveBeenCalled();
  });
});
