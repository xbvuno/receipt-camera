const DB_NAME = 'receipt-cam-gallery';
const DB_VERSION = 1;
const STORE_NAME = 'shoots';
export const MAX_SHOOTS = 100;

let dbPromise = null;

function openGalleryDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let settled = false;
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          try {
            db.close();
          } catch {
            // ignore
          }
          return;
        }
        settled = true;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (settled) return;
        settled = true;
        dbPromise = null;
        resolve(null);
      };
    } catch {
      settled = true;
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbGetAllShoots() {
  const db = await openGalleryDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPutShoot(shoot, overflowIds = []) {
  const db = await openGalleryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        id: shoot.id,
        name: shoot.name,
        dataUrl: shoot.dataUrl,
        width: shoot.width,
        height: shoot.height,
        timestamp: shoot.timestamp,
      });
      for (const oldId of overflowIds) {
        store.delete(oldId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeleteShoot(id) {
  const db = await openGalleryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeleteShoots(ids) {
  if (!ids || ids.length === 0) return;
  const db = await openGalleryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearShoots() {
  const db = await openGalleryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

class GalleryState {
  shoots = $state([]);

  #hydrated = false;
  #clearedBeforeHydrate = false;
  #deletedIdsBeforeHydrate = new Set();
  #writeChain = Promise.resolve();

  #count = $derived(this.shoots.length);

  constructor() {
    if (typeof window !== 'undefined') {
      this.#hydrate();
    }
  }

  async #hydrate() {
    const stored = await idbGetAllShoots();
    if (!this.#clearedBeforeHydrate && stored.length > 0) {
      const existingIds = new Set(this.shoots.map((s) => s.id));
      const combined = [
        ...this.shoots,
        ...stored.filter(
          (s) => !existingIds.has(s.id) && !this.#deletedIdsBeforeHydrate.has(s.id)
        ),
      ].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

      const merged = combined.slice(0, MAX_SHOOTS);
      const overflowIds = combined.slice(MAX_SHOOTS).map((item) => item.id);

      this.shoots = merged;
      if (overflowIds.length > 0) {
        this.#enqueueWrite(() => idbDeleteShoots(overflowIds));
      }
    }
    this.#deletedIdsBeforeHydrate.clear();
    this.#hydrated = true;
  }

  #enqueueWrite(task) {
    this.#writeChain = this.#writeChain.then(task, task);
  }

  get count() {
    return this.#count;
  }

  addShoot(shoot) {
    if (!shoot || !shoot.id) return;
    if (!this.#hydrated) {
      this.#deletedIdsBeforeHydrate.delete(shoot.id);
    }
    const deduped = this.shoots.filter((item) => item.id !== shoot.id);
    const next = [shoot, ...deduped];
    const overflow = next.slice(MAX_SHOOTS).map((item) => item.id);
    this.shoots = next.slice(0, MAX_SHOOTS);
    this.#enqueueWrite(() => idbPutShoot(shoot, overflow));
  }

  deleteShoot(id) {
    if (!this.#hydrated) {
      this.#deletedIdsBeforeHydrate.add(id);
    }
    this.shoots = this.shoots.filter((item) => item.id !== id);
    this.#enqueueWrite(() => idbDeleteShoot(id));
  }

  clearShoots() {
    if (!this.#hydrated) {
      this.#clearedBeforeHydrate = true;
      this.#deletedIdsBeforeHydrate.clear();
    }
    this.shoots = [];
    this.#enqueueWrite(() => idbClearShoots());
  }
}

export const galleryState = new GalleryState();

function triggerDownload(dataUrl, filename) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function getShootFilename(shoot) {
  const baseName = shoot?.name || `receipt-snap-${Date.now()}`;
  return baseName.endsWith('.png') ? baseName : `${baseName}.png`;
}

/**
 * Composites transparent black-ink shoot dataUrl onto an opaque `#ffffff` canvas
 * so exported/shared PNGs render cleanly as 1-bit thermal receipts anywhere.
 */
export function compositeShootToCanvas(shoot) {
  if (!shoot?.dataUrl || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const out = document.createElement('canvas');
        out.width = img.width;
        out.height = img.height;
        const ctx = out.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, out.width, out.height);
        ctx.drawImage(img, 0, 0);
        // Enforce strictly binary #000000 / #FFFFFF opaque pixels on export
        const imgData = ctx.getImageData(0, 0, out.width, out.height);
        const data = imgData.data;
        for (let i = 0; i < data.length; i += 4) {
          const isBlack = data[i + 3] >= 128 && data[i] < 128;
          const v = isBlack ? 0 : 255;
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
        ctx.putImageData(imgData, 0, 0);
        resolve(out);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = shoot.dataUrl;
  });
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

export async function downloadShootPng(shoot) {
  const canvas = await compositeShootToCanvas(shoot);
  if (!canvas) return false;
  try {
    triggerDownload(canvas.toDataURL('image/png'), getShootFilename(shoot));
    return true;
  } catch {
    return false;
  }
}

export async function shareShootPng(shoot) {
  const canvas = await compositeShootToCanvas(shoot);
  if (!canvas) return 'failed';

  const filename = getShootFilename(shoot);
  const blob = await canvasToPngBlob(canvas);

  if (blob && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const shareData = { files: [file], title: filename };
      if (!navigator.canShare || navigator.canShare(shareData)) {
        await navigator.share(shareData);
        return 'shared';
      }
    } catch (err) {
      if (err && typeof err === 'object' && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  // Fallback for browsers without Web Share file support: download PNG directly
  try {
    if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      triggerDownload(url, filename);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      triggerDownload(canvas.toDataURL('image/png'), filename);
    }
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
