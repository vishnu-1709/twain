// Picks the model backend: fake (mock mode), Firebase (keys present; stub for now), or none.
import { isFirebaseConfigured, MOCK_MODE, readFirebaseEnv } from '../firebase/config';
import { FakeBackend, type FakeOptions } from './fakeModels';
import { FirebaseBackend, NoModelBackend } from './firebaseBackend';
import type { ModelBackend } from './models';

/** Mock-mode switches for demos and e2e, e.g. `?fake=offline,quota`. */
export function fakeOptionsFromQuery(search: string): FakeOptions {
  const flags = new Set((new URLSearchParams(search).get('fake') ?? '').split(',').filter(Boolean));
  const opts: FakeOptions = {};
  if (flags.has('offline')) opts.online = false;
  if (flags.has('no-nano')) opts.onDevice = 'unavailable';
  if (flags.has('downloading')) {
    opts.onDevice = 'downloading';
    opts.latencyMs = 400;
  }
  const fail: FakeOptions['fail'] = {};
  if (flags.has('quota')) Object.assign(fail, { plan: 'quota', draft: 'quota' });
  if (flags.has('timeout')) Object.assign(fail, { plan: 'timeout' });
  if (Object.keys(fail).length) opts.fail = fail;
  return opts;
}

export function createBackend(opts: { mock?: boolean; fake?: FakeOptions } = {}): ModelBackend {
  if (opts.mock ?? MOCK_MODE) {
    const fromQuery = typeof location !== 'undefined' ? fakeOptionsFromQuery(location.search) : {};
    return new FakeBackend({ ...fromQuery, ...opts.fake });
  }
  if (isFirebaseConfigured(readFirebaseEnv())) return new FirebaseBackend();
  return new NoModelBackend();
}
