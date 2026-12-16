import { create } from 'zustand';

const KEY = 'bitchord:playlist-covers';

function loadCovers(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveCovers(covers: Record<string, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(covers));
  } catch {
    // Ignore storage quota errors.
  }
}

interface CustomCoversState {
  covers: Record<string, string>;
  setCover: (id: string, dataUrl: string) => void;
  clearCover: (id: string) => void;
}

export const useCustomCovers = create<CustomCoversState>()((set, get) => ({
  covers: loadCovers(),
  setCover: (id, dataUrl) => {
    const next = { ...get().covers, [id]: dataUrl };
    saveCovers(next);
    set({ covers: next });
  },
  clearCover: (id) => {
    const next = { ...get().covers };
    delete next[id];
    saveCovers(next);
    set({ covers: next });
  },
}));

export async function resizeImageToDataUrl(file: File, maxSize = 512): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode image'));
      img.src = url;
    });
    const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
