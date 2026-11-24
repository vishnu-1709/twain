import { describe, expect, it } from 'vitest';
import { isFirebaseConfigured, readFirebaseEnv } from '../../src/firebase/config';

describe('firebase env', () => {
  it('empty env is valid and means not configured', () => {
    const env = readFirebaseEnv({});
    expect(isFirebaseConfigured(env)).toBe(false);
    expect(env.apiKey).toBe('');
  });
  it('configured only when api key, project and app id exist', () => {
    const env = readFirebaseEnv({ VITE_FB_API_KEY: 'k', VITE_FB_PROJECT_ID: 'p', VITE_FB_APP_ID: ' a ' });
    expect(isFirebaseConfigured(env)).toBe(true);
    expect(env.appId).toBe('a');
  });
});
