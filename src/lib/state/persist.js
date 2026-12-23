/**
 * Lightweight versioned localStorage persistence helper.
 * Uses `{ state, version }` envelope for seamless compatibility with existing saved settings.
 */

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function loadPersisted(key, version, defaults, migrate) {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...defaults };
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { ...defaults };

    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { ...defaults };
    }

    const hasEnvelope = 'state' in parsed;
    if (hasEnvelope && !isPlainObject(parsed.state)) {
      return { ...defaults };
    }
    const storedState = hasEnvelope ? parsed.state : parsed;
    const storedVersion =
      hasEnvelope && typeof parsed.version === 'number' ? parsed.version : 0;

    if (storedVersion !== version) {
      if (typeof migrate === 'function') {
        const migrated = migrate(storedState, storedVersion);
        return {
          ...defaults,
          ...(isPlainObject(migrated) ? migrated : {}),
        };
      }
      return { ...defaults };
    }

    return { ...defaults, ...storedState };
  } catch {
    return { ...defaults };
  }
}

export function savePersisted(key, version, value) {
  if (typeof window === 'undefined' || !window.localStorage) return;

  try {
    window.localStorage.setItem(key, JSON.stringify({ state: value, version }));
  } catch {
    // Ignore storage quota or private mode errors
  }
}
