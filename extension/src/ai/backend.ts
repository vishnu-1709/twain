// Picks the model backend: fake (mock mode), Firebase (keys present; stub for now), or none.
import { isFirebaseConfigured, MOCK_MODE, readFirebaseEnv } from '../firebase/config';
import { FakeBackend, type FakeOptions } from './fakeModels';
import { FirebaseBackend, NoModelBackend } from './firebaseBackend';
import type { ModelBackend } from './models';

export function createBackend(opts: { mock?: boolean; fake?: FakeOptions } = {}): ModelBackend {
  if (opts.mock ?? MOCK_MODE) return new FakeBackend(opts.fake);
  if (isFirebaseConfigured(readFirebaseEnv())) return new FirebaseBackend();
  return new NoModelBackend();
}
