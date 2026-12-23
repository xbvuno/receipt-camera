import 'fake-indexeddb/auto';
import { beforeEach } from 'vitest';

beforeEach(() => {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.clear();
  }
});
