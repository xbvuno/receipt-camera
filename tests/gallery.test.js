import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const DB_NAME = 'receipt-cam-gallery';
const DB_VERSION = 1;
const STORE_NAME = 'shoots';

function deleteGalleryDb() {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function seedGalleryDb(shoots) {
  return new Promise((resolve, reject) => {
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
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const s of shoots) {
        store.put(s);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

function readAllFromGalleryDb() {
  return new Promise((resolve, reject) => {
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
      const tx = db.transaction(STORE_NAME, 'readonly');
      const getAllReq = tx.objectStore(STORE_NAME).getAll();
      getAllReq.onsuccess = () => {
        const items = getAllReq.result || [];
        db.close();
        resolve(items);
      };
      getAllReq.onerror = () => {
        db.close();
        reject(getAllReq.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

function makeShoot(id, timestamp = 1000, overrides = {}) {
  return {
    id,
    name: `receipt-${id}`,
    dataUrl: `data:image/png;base64,${id}`,
    width: 384,
    height: 512,
    timestamp,
    ...overrides,
  };
}

async function flushMicrotasksAndTimers(ticks = 5) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function loadFreshGallery() {
  vi.resetModules();
  return import('../src/lib/state/gallery.svelte.js');
}

describe('GalleryState IndexedDB persistence and lifecycle', () => {
  beforeEach(async () => {
    await deleteGalleryDb();
  });

  afterEach(async () => {
    await flushMicrotasksAndTimers(3);
    await deleteGalleryDb();
    vi.restoreAllMocks();
  });

  it('exports MAX_SHOOTS = 100 and starts empty with an empty database', async () => {
    const { galleryState, MAX_SHOOTS } = await loadFreshGallery();
    expect(MAX_SHOOTS).toBe(100);

    await flushMicrotasksAndTimers();
    expect(galleryState.shoots).toEqual([]);
    expect(galleryState.count).toBe(0);
  });

  it('hydrates existing shoots from IndexedDB sorted newest-first by timestamp', async () => {
    await seedGalleryDb([
      makeShoot('old', 100),
      makeShoot('newest', 300),
      makeShoot('mid', 200),
    ]);

    const { galleryState } = await loadFreshGallery();

    await vi.waitFor(() => {
      expect(galleryState.count).toBe(3);
    });
    expect(galleryState.shoots.map((s) => s.id)).toEqual(['newest', 'mid', 'old']);
  });

  it('enforces MAX_SHOOTS on hydration and trims overflow records from IndexedDB', async () => {
    const total = 105;
    const seeded = Array.from({ length: total }, (_, i) =>
      makeShoot(`s-${i + 1}`, (i + 1) * 10)
    );
    await seedGalleryDb(seeded);

    const { galleryState, MAX_SHOOTS } = await loadFreshGallery();

    await vi.waitFor(() => {
      expect(galleryState.count).toBe(MAX_SHOOTS);
    });
    expect(galleryState.shoots[0].id).toBe('s-105');
    expect(galleryState.shoots[MAX_SHOOTS - 1].id).toBe('s-6');

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted).toHaveLength(MAX_SHOOTS);
      const ids = new Set(persisted.map((s) => s.id));
      expect(ids.has('s-1')).toBe(false);
      expect(ids.has('s-5')).toBe(false);
      expect(ids.has('s-6')).toBe(true);
      expect(ids.has('s-105')).toBe(true);
    });
  });

  it('adds shoots, ignores invalid inputs, deduplicates by id, and persists clean fields to IndexedDB', async () => {
    const { galleryState } = await loadFreshGallery();
    await flushMicrotasksAndTimers();

    galleryState.addShoot(null);
    galleryState.addShoot({});
    expect(galleryState.count).toBe(0);

    galleryState.addShoot(makeShoot('a', 100, { transientMeta: 'ignore-me' }));
    galleryState.addShoot(makeShoot('b', 200));
    expect(galleryState.shoots.map((s) => s.id)).toEqual(['b', 'a']);
    expect(galleryState.count).toBe(2);

    // Re-adding 'a' moves it to front without duplicating
    galleryState.addShoot(makeShoot('a', 300, { name: 'updated-a' }));
    expect(galleryState.shoots.map((s) => s.id)).toEqual(['a', 'b']);
    expect(galleryState.shoots[0].name).toBe('updated-a');
    expect(galleryState.count).toBe(2);

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted).toHaveLength(2);
      const savedA = persisted.find((s) => s.id === 'a');
      expect(savedA).toEqual({
        id: 'a',
        name: 'updated-a',
        dataUrl: 'data:image/png;base64,a',
        width: 384,
        height: 512,
        timestamp: 300,
      });
    });
  });

  it('evicts overflow beyond MAX_SHOOTS on addShoot from both memory and IndexedDB', async () => {
    const { galleryState, MAX_SHOOTS } = await loadFreshGallery();
    await flushMicrotasksAndTimers();

    for (let i = 1; i <= MAX_SHOOTS + 2; i++) {
      galleryState.addShoot(makeShoot(`shot-${i}`, i * 100));
    }

    expect(galleryState.count).toBe(MAX_SHOOTS);
    expect(galleryState.shoots[0].id).toBe(`shot-${MAX_SHOOTS + 2}`);
    expect(galleryState.shoots[MAX_SHOOTS - 1].id).toBe('shot-3');

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted).toHaveLength(MAX_SHOOTS);
      const ids = new Set(persisted.map((s) => s.id));
      expect(ids.has('shot-1')).toBe(false);
      expect(ids.has('shot-2')).toBe(false);
      expect(ids.has('shot-3')).toBe(true);
      expect(ids.has(`shot-${MAX_SHOOTS + 2}`)).toBe(true);
    });
  });

  it('deletes a single shoot and clears all shoots in memory and IndexedDB', async () => {
    const { galleryState } = await loadFreshGallery();
    await flushMicrotasksAndTimers();

    galleryState.addShoot(makeShoot('one', 100));
    galleryState.addShoot(makeShoot('two', 200));
    galleryState.addShoot(makeShoot('three', 300));

    galleryState.deleteShoot('two');
    expect(galleryState.shoots.map((s) => s.id)).toEqual(['three', 'one']);
    expect(galleryState.count).toBe(2);

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted.map((s) => s.id).sort()).toEqual(['one', 'three']);
    });

    galleryState.clearShoots();
    expect(galleryState.shoots).toEqual([]);
    expect(galleryState.count).toBe(0);

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted).toEqual([]);
    });
  });

  it('respects deleteShoot and addShoot called before async hydration completes', async () => {
    await seedGalleryDb([
      makeShoot('keep', 100),
      makeShoot('remove-early', 200),
      makeShoot('re-add-early', 250, { name: 'old-version' }),
    ]);

    const { galleryState } = await loadFreshGallery();
    // Invoked synchronously before #hydrate() resolves
    galleryState.deleteShoot('remove-early');
    galleryState.deleteShoot('re-add-early');
    galleryState.addShoot(makeShoot('re-add-early', 400, { name: 'fresh-version' }));
    galleryState.addShoot(makeShoot('brand-new', 500));

    await vi.waitFor(() => {
      expect(galleryState.shoots.map((s) => s.id)).toEqual([
        'brand-new',
        're-add-early',
        'keep',
      ]);
    });
    expect(
      galleryState.shoots.find((s) => s.id === 're-add-early')?.name
    ).toBe('fresh-version');
    expect(galleryState.shoots.some((s) => s.id === 'remove-early')).toBe(false);

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted.map((s) => s.id).sort()).toEqual([
        'brand-new',
        'keep',
        're-add-early',
      ]);
    });
  });

  it('respects clearShoots called before async hydration completes', async () => {
    await seedGalleryDb([makeShoot('old-1', 100), makeShoot('old-2', 200)]);

    const { galleryState } = await loadFreshGallery();
    // Synchronously clear before #hydrate resolves
    galleryState.clearShoots();

    await flushMicrotasksAndTimers(8);
    expect(galleryState.shoots).toEqual([]);
    expect(galleryState.count).toBe(0);

    await vi.waitFor(async () => {
      const persisted = await readAllFromGalleryDb();
      expect(persisted).toEqual([]);
    });
  });
});

describe('gallery export helpers (filename, composite, download, share)', () => {
  const OriginalImage = globalThis.Image;
  const origShareDesc = Object.getOwnPropertyDescriptor(navigator, 'share');
  const origCanShareDesc = Object.getOwnPropertyDescriptor(navigator, 'canShare');
  const origCreateObjectURLDesc = Object.getOwnPropertyDescriptor(
    URL,
    'createObjectURL'
  );
  const origRevokeObjectURLDesc = Object.getOwnPropertyDescriptor(
    URL,
    'revokeObjectURL'
  );

  let galleryMod;

  beforeEach(async () => {
    await deleteGalleryDb();
    galleryMod = await loadFreshGallery();
    await flushMicrotasksAndTimers(2);
  });

  afterEach(async () => {
    globalThis.Image = OriginalImage;

    if (origShareDesc) {
      Object.defineProperty(navigator, 'share', origShareDesc);
    } else {
      delete navigator.share;
    }

    if (origCanShareDesc) {
      Object.defineProperty(navigator, 'canShare', origCanShareDesc);
    } else {
      delete navigator.canShare;
    }

    if (origCreateObjectURLDesc) {
      Object.defineProperty(URL, 'createObjectURL', origCreateObjectURLDesc);
    } else {
      delete URL.createObjectURL;
    }

    if (origRevokeObjectURLDesc) {
      Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectURLDesc);
    } else {
      delete URL.revokeObjectURL;
    }

    vi.useRealTimers();
    vi.restoreAllMocks();
    await deleteGalleryDb();
  });

  function installMockImage({ width = 4, height = 2, fail = false } = {}) {
    class MockImage {
      constructor() {
        this.width = width;
        this.height = height;
        this.onload = null;
        this.onerror = null;
        this._src = '';
      }
      get src() {
        return this._src;
      }
      set src(val) {
        this._src = val;
        queueMicrotask(() => {
          if (fail) {
            this.onerror?.(new Error('load failed'));
          } else {
            this.onload?.();
          }
        });
      }
    }
    globalThis.Image = MockImage;
  }

  function installMockCanvas2d(pixelArray, { throwOnDraw = false } = {}) {
    const data = new Uint8ClampedArray(pixelArray);
    const imgData = { data };
    const ctx = {
      imageSmoothingEnabled: true,
      clearRect: vi.fn(),
      drawImage: vi.fn(() => {
        if (throwOnDraw) throw new Error('draw failure');
      }),
      getImageData: vi.fn(() => imgData),
      putImageData: vi.fn(),
    };

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx);

    return { ctx, imgData, getContextSpy };
  }

  describe('getShootFilename()', () => {
    it('appends .png when missing and keeps .png when already present', () => {
      expect(galleryMod.getShootFilename({ name: 'snap-01' })).toBe('snap-01.png');
      expect(galleryMod.getShootFilename({ name: 'snap-01.png' })).toBe('snap-01.png');
    });

    it('falls back to receipt-snap-<timestamp>.png when name is absent', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
      expect(galleryMod.getShootFilename(null)).toBe('receipt-snap-1700000000000.png');
      expect(galleryMod.getShootFilename({})).toBe('receipt-snap-1700000000000.png');
    });
  });

  describe('compositeShootToCanvas()', () => {
    it('returns null when shoot or dataUrl is missing', async () => {
      expect(await galleryMod.compositeShootToCanvas(null)).toBeNull();
      expect(await galleryMod.compositeShootToCanvas({})).toBeNull();
    });

    it('returns null when image fails to load or 2d context is unavailable', async () => {
      installMockImage({ fail: true });
      expect(
        await galleryMod.compositeShootToCanvas(makeShoot('err'))
      ).toBeNull();

      installMockImage({ width: 2, height: 2 });
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      expect(
        await galleryMod.compositeShootToCanvas(makeShoot('no-ctx'))
      ).toBeNull();
    });

    it('enforces exact binary #000000ff / #ffffffff pixels based on alpha>=128 && R<128', async () => {
      // 7 test pixels covering all threshold boundaries:
      // 0: (0, 0, 0, 255)       -> black  (0, 0, 0, 255)
      // 1: (127, 220, 180, 128) -> black  (alpha === 128 && R === 127)
      // 2: (128, 0, 0, 255)     -> white  (R === 128 is NOT < 128)
      // 3: (0, 0, 0, 127)       -> white  (alpha === 127 is NOT >= 128)
      // 4: (0, 0, 0, 0)         -> white  (fully transparent)
      // 5: (255, 255, 255, 255) -> white  (opaque white)
      // 6: (64, 64, 64, 200)    -> black  (semi-opaque dark ink)
      const inputPixels = [
        0, 0, 0, 255,
        127, 220, 180, 128,
        128, 0, 0, 255,
        0, 0, 0, 127,
        0, 0, 0, 0,
        255, 255, 255, 255,
        64, 64, 64, 200,
      ];

      installMockImage({ width: 7, height: 1 });
      const { ctx, imgData, getContextSpy } = installMockCanvas2d(inputPixels);

      const canvas = await galleryMod.compositeShootToCanvas(makeShoot('bin'));
      expect(canvas).toBeInstanceOf(HTMLCanvasElement);
      expect(canvas.width).toBe(7);
      expect(canvas.height).toBe(1);
      expect(getContextSpy).toHaveBeenCalledWith('2d', {
        willReadFrequently: true,
      });
      expect(ctx.imageSmoothingEnabled).toBe(false);
      expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 7, 1);
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
      expect(ctx.getImageData).toHaveBeenCalledWith(0, 0, 7, 1);
      expect(ctx.putImageData).toHaveBeenCalledWith(imgData, 0, 0);

      expect(Array.from(imgData.data)).toEqual([
        0, 0, 0, 255,
        0, 0, 0, 255,
        255, 255, 255, 255,
        255, 255, 255, 255,
        255, 255, 255, 255,
        255, 255, 255, 255,
        0, 0, 0, 255,
      ]);
    });

    it('returns null when canvas drawing throws', async () => {
      installMockImage({ width: 2, height: 2 });
      installMockCanvas2d([0, 0, 0, 255], { throwOnDraw: true });

      expect(
        await galleryMod.compositeShootToCanvas(makeShoot('boom'))
      ).toBeNull();
    });
  });

  describe('downloadShootPng()', () => {
    it('returns false if compositing fails or toDataURL throws', async () => {
      expect(await galleryMod.downloadShootPng(null)).toBe(false);

      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
        throw new Error('tainted canvas');
      });
      expect(await galleryMod.downloadShootPng(makeShoot('taint'))).toBe(false);
    });

    it('triggers anchor download with PNG dataUrl and filename, then cleans up DOM', async () => {
      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
        'data:image/png;base64,EXPORTED'
      );

      let clickedAnchor = null;
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function () {
          clickedAnchor = {
            href: this.href,
            download: this.download,
            connected: this.isConnected,
          };
        }
      );

      const ok = await galleryMod.downloadShootPng(
        makeShoot('dl', 100, { name: 'thermal-01' })
      );
      expect(ok).toBe(true);
      expect(clickedAnchor).toEqual({
        href: 'data:image/png;base64,EXPORTED',
        download: 'thermal-01.png',
        connected: true,
      });
      expect(document.body.querySelector('a')).toBeNull();
    });
  });

  describe('shareShootPng()', () => {
    it('returns "failed" when compositing fails', async () => {
      expect(await galleryMod.shareShootPng(null)).toBe('failed');
    });

    it('shares via Web Share API when navigator.canShare and navigator.share succeed', async () => {
      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);

      const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
        cb(fakeBlob)
      );

      const canShare = vi.fn(() => true);
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'canShare', {
        value: canShare,
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: share,
        configurable: true,
      });

      const status = await galleryMod.shareShootPng(
        makeShoot('sh', 100, { name: 'receipt-share' })
      );

      expect(status).toBe('shared');
      expect(canShare).toHaveBeenCalledTimes(1);
      expect(share).toHaveBeenCalledTimes(1);
      const shareData = share.mock.calls[0][0];
      expect(shareData.title).toBe('receipt-share.png');
      expect(shareData.files).toHaveLength(1);
      expect(shareData.files[0]).toBeInstanceOf(File);
      expect(shareData.files[0].name).toBe('receipt-share.png');
      expect(shareData.files[0].type).toBe('image/png');
    });

    it('shares even when navigator.canShare is undefined', async () => {
      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);

      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
        cb(new Blob(['png'], { type: 'image/png' }))
      );
      Object.defineProperty(navigator, 'canShare', {
        value: undefined,
        configurable: true,
      });
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'share', {
        value: share,
        configurable: true,
      });

      expect(await galleryMod.shareShootPng(makeShoot('no-can-share'))).toBe(
        'shared'
      );
      expect(share).toHaveBeenCalledTimes(1);
    });

    it('returns "cancelled" on AbortError without triggering download fallback', async () => {
      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);

      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
        cb(new Blob(['png'], { type: 'image/png' }))
      );

      const abortErr = new Error('User cancelled');
      abortErr.name = 'AbortError';
      Object.defineProperty(navigator, 'canShare', {
        value: vi.fn(() => true),
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: vi.fn().mockRejectedValue(abortErr),
        configurable: true,
      });

      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});

      const status = await galleryMod.shareShootPng(makeShoot('abort'));
      expect(status).toBe('cancelled');
      expect(clickSpy).not.toHaveBeenCalled();
    });

    it('falls back to blob URL download (and revokes URL after 1s) when canShare is false or share fails with non-AbortError', async () => {
      vi.useFakeTimers();

      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);

      const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
        cb(fakeBlob)
      );

      const createObjectURL = vi.fn(() => 'blob:receipt-test-url');
      const revokeObjectURL = vi.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        value: createObjectURL,
        configurable: true,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        value: revokeObjectURL,
        configurable: true,
      });

      // Case 1: canShare returns false
      Object.defineProperty(navigator, 'canShare', {
        value: vi.fn(() => false),
        configurable: true,
      });
      const share = vi.fn();
      Object.defineProperty(navigator, 'share', {
        value: share,
        configurable: true,
      });

      const clicked = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function () {
          clicked.push({ href: this.href, download: this.download });
        }
      );

      const status1 = await galleryMod.shareShootPng(
        makeShoot('fallback-1', 100, { name: 'snap1' })
      );
      expect(status1).toBe('downloaded');
      expect(share).not.toHaveBeenCalled();
      expect(createObjectURL).toHaveBeenCalledWith(fakeBlob);
      expect(clicked[0]).toEqual({
        href: 'blob:receipt-test-url',
        download: 'snap1.png',
      });

      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:receipt-test-url');

      // Case 2: navigator.share rejects with non-AbortError
      Object.defineProperty(navigator, 'canShare', {
        value: vi.fn(() => true),
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
        configurable: true,
      });

      const status2 = await galleryMod.shareShootPng(
        makeShoot('fallback-2', 200, { name: 'snap2.png' })
      );
      expect(status2).toBe('downloaded');
      expect(clicked[1]).toEqual({
        href: 'blob:receipt-test-url',
        download: 'snap2.png',
      });
    });

    it('falls back to canvas.toDataURL when toBlob returns null, and returns "failed" if fallback throws', async () => {
      installMockImage({ width: 1, height: 1 });
      installMockCanvas2d([0, 0, 0, 255]);

      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
        cb(null)
      );
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
      });

      const toDataURLSpy = vi
        .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
        .mockReturnValue('data:image/png;base64,DATAURL_FALLBACK');

      let downloadedHref = null;
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function () {
          downloadedHref = this.href;
        }
      );

      const status = await galleryMod.shareShootPng(makeShoot('dataurl'));
      expect(status).toBe('downloaded');
      expect(downloadedHref).toBe('data:image/png;base64,DATAURL_FALLBACK');

      toDataURLSpy.mockImplementation(() => {
        throw new Error('export failed');
      });
      expect(await galleryMod.shareShootPng(makeShoot('fail-fallback'))).toBe(
        'failed'
      );
    });
  });
});
