import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadPersisted, savePersisted } from '../src/lib/state/persist.js';

describe('persist (loadPersisted / savePersisted)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('loadPersisted', () => {
    it('returns a shallow copy of defaults when key is absent', () => {
      const defaults = { ratio: '4:3', width: 384 };
      const result = loadPersisted('missing-key', 1, defaults);

      expect(result).toEqual(defaults);
      expect(result).not.toBe(defaults);
    });

    it('returns defaults when stored value is empty or malformed JSON', () => {
      const defaults = { a: 1, b: 'two' };

      window.localStorage.setItem('empty', '');
      expect(loadPersisted('empty', 1, defaults)).toEqual(defaults);

      window.localStorage.setItem('bad-json', '{not valid json');
      expect(loadPersisted('bad-json', 1, defaults)).toEqual(defaults);
    });

    it('returns defaults when parsed JSON is not a plain object', () => {
      const defaults = { a: 1 };

      for (const raw of ['null', '[]', '[1,2]', '"hello"', '42', 'true']) {
        window.localStorage.setItem('non-obj', raw);
        expect(loadPersisted('non-obj', 1, defaults)).toEqual(defaults);
      }
    });

    it('returns defaults when envelope state is not a plain object', () => {
      const defaults = { a: 1 };

      for (const badState of [null, [], [1, 2], 'str', 123, false]) {
        window.localStorage.setItem(
          'bad-envelope',
          JSON.stringify({ state: badState, version: 1 })
        );
        expect(loadPersisted('bad-envelope', 1, defaults)).toEqual(defaults);
      }
    });

    it('loads matching version envelope and merges with defaults', () => {
      const defaults = { ratio: '4:3', width: 384, scale: 1 };
      window.localStorage.setItem(
        'settings',
        JSON.stringify({ state: { width: 512, extra: true }, version: 3 })
      );

      const loaded = loadPersisted('settings', 3, defaults);
      expect(loaded).toEqual({ ratio: '4:3', width: 512, scale: 1, extra: true });
    });

    it('treats raw un-enveloped objects as version 0', () => {
      const defaults = { a: 1, b: 2 };
      window.localStorage.setItem('raw', JSON.stringify({ a: 99 }));

      expect(loadPersisted('raw', 0, defaults)).toEqual({ a: 99, b: 2 });

      const migrate = vi.fn((state, oldVersion) => ({
        a: state.a + oldVersion,
      }));
      expect(loadPersisted('raw', 2, defaults, migrate)).toEqual({ a: 99, b: 2 });
      expect(migrate).toHaveBeenCalledWith({ a: 99 }, 0);
    });

    it('treats envelope with missing or non-numeric version as version 0', () => {
      const defaults = { a: 1, b: 2 };
      window.localStorage.setItem(
        'no-ver',
        JSON.stringify({ state: { a: 10 }, version: '1' })
      );

      const migrate = vi.fn((state, ver) => ({ a: state.a * 2, from: ver }));
      expect(loadPersisted('no-ver', 1, defaults, migrate)).toEqual({
        a: 20,
        b: 2,
        from: 0,
      });
      expect(migrate).toHaveBeenCalledWith({ a: 10 }, 0);
    });

    it('returns defaults on version mismatch when no migrate function is provided', () => {
      const defaults = { a: 1, b: 2 };
      window.localStorage.setItem(
        'old',
        JSON.stringify({ state: { a: 55 }, version: 1 })
      );

      expect(loadPersisted('old', 2, defaults)).toEqual(defaults);
    });

    it('invokes migrate(storedState, storedVersion) on version mismatch and merges result with defaults', () => {
      const defaults = { ratio: '4:3', width: 384, scale: 1 };
      window.localStorage.setItem(
        'v1',
        JSON.stringify({ state: { ratio: 'original', width: 640 }, version: 1 })
      );

      const migrate = vi.fn((state, storedVersion) => {
        expect(storedVersion).toBe(1);
        return {
          ...state,
          ratio: state.ratio === 'original' ? '4:3' : state.ratio,
        };
      });

      const result = loadPersisted('v1', 3, defaults, migrate);
      expect(migrate).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ ratio: '4:3', width: 640, scale: 1 });
    });

    it('falls back to defaults when migrate returns a non-plain object or throws', () => {
      const defaults = { a: 1, b: 2 };
      window.localStorage.setItem(
        'old',
        JSON.stringify({ state: { a: 5 }, version: 1 })
      );

      for (const badReturn of [null, undefined, [1, 2], 'bad', 42]) {
        expect(loadPersisted('old', 2, defaults, () => badReturn)).toEqual(defaults);
      }

      expect(
        loadPersisted('old', 2, defaults, () => {
          throw new Error('migration failed');
        })
      ).toEqual(defaults);
    });

    it('returns defaults gracefully if localStorage.getItem throws', () => {
      const defaults = { x: 10 };
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });

      expect(loadPersisted('blocked', 1, defaults)).toEqual(defaults);
    });

    it('returns defaults when window or window.localStorage is unavailable', () => {
      const defaults = { x: 42 };
      const origDesc = Object.getOwnPropertyDescriptor(window, 'localStorage');
      try {
        Object.defineProperty(window, 'localStorage', {
          value: undefined,
          configurable: true,
        });
        expect(loadPersisted('k', 1, defaults)).toEqual(defaults);
      } finally {
        if (origDesc) Object.defineProperty(window, 'localStorage', origDesc);
      }

      vi.stubGlobal('window', undefined);
      expect(loadPersisted('k', 1, defaults)).toEqual(defaults);
    });
  });

  describe('savePersisted', () => {
    it('writes a { state, version } JSON envelope to localStorage', () => {
      savePersisted('my-key', 2, { width: 384, scale: 2 });

      const raw = window.localStorage.getItem('my-key');
      expect(JSON.parse(raw)).toEqual({
        state: { width: 384, scale: 2 },
        version: 2,
      });
    });

    it('round-trips cleanly with loadPersisted', () => {
      const defaults = { gamma: 1, contrast: 0 };
      savePersisted('roundtrip', 1, { gamma: 1.4, contrast: 25 });

      expect(loadPersisted('roundtrip', 1, defaults)).toEqual({
        gamma: 1.4,
        contrast: 25,
      });
    });

    it('silently ignores localStorage.setItem errors (quota / private mode)', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });

      expect(() => savePersisted('k', 1, { a: 1 })).not.toThrow();
    });

    it('is a no-op when window or localStorage is unavailable', () => {
      const origDesc = Object.getOwnPropertyDescriptor(window, 'localStorage');
      try {
        Object.defineProperty(window, 'localStorage', {
          value: null,
          configurable: true,
        });
        expect(() => savePersisted('k', 1, { a: 1 })).not.toThrow();
      } finally {
        if (origDesc) Object.defineProperty(window, 'localStorage', origDesc);
      }

      vi.stubGlobal('window', undefined);
      expect(() => savePersisted('k', 1, { a: 1 })).not.toThrow();
    });
  });
});
