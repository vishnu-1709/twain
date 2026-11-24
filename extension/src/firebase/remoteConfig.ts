// Remote Config for prompt overrides. Local defaults always work; remote values are optional.
// TODO(setup): fetch with firebase/remote-config once keys exist (verify API in docs first).
import { applyPromptOverrides } from '../ai/prompts';
import { getFirebaseApp } from './init';

export async function loadRemotePrompts(): Promise<{ applied: number; source: 'local' | 'remote' }> {
  const app = getFirebaseApp();
  if (!app) return { applied: 0, source: 'local' };
  try {
    const { getRemoteConfig, fetchAndActivate, getAll } = await import('firebase/remote-config');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rc = getRemoteConfig(app as any);
    rc.settings.minimumFetchIntervalMillis = 60 * 60 * 1000;
    await fetchAndActivate(rc);
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(getAll(rc))) values[k] = v.asString();
    return { applied: applyPromptOverrides(values), source: 'remote' };
  } catch {
    return { applied: 0, source: 'local' };
  }
}
