// Live Firebase AI Logic backend. NOT WIRED YET: no keys and no Gemini Nano on the build
// machine, and CLAUDE.md rule 2 forbids guessing API names.
//
// TODO(setup): after M0 confirms the exact API (recorded in docs/NOTES.md):
//   - create one GenerativeModel per InferenceMode with firebase/ai (hybrid inference),
//   - map the SDK's inference-source field to 'on-device' | 'cloud',
//   - report on-device availability + download progress for warmUp(),
//   - map HTTP 429 to QuotaError, network failures to OfflineError.
import { NotConfiguredError, type Availability, type GenerateRequest, type ModelBackend } from './models';

export class FirebaseBackend implements ModelBackend {
  readonly name = 'firebase' as const;

  async availability(): Promise<Availability> {
    return { onDevice: 'unavailable', cloud: false };
  }

  async generate(_req: GenerateRequest): Promise<never> {
    throw new NotConfiguredError('Firebase AI Logic backend not wired yet (TODO(setup))');
  }
}

/** No models at all (empty .env.local, not mock). Every helper falls back to rules/templates. */
export class NoModelBackend implements ModelBackend {
  readonly name = 'none' as const;
  async availability(): Promise<Availability> {
    return { onDevice: 'unavailable', cloud: false };
  }
  async generate(): Promise<never> {
    throw new NotConfiguredError('no model backend');
  }
}
