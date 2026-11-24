import type { Availability } from '../../ai/models';
import type { FirebaseStatus } from '../../firebase/init';
import { copy } from '../../shared/copy';

export interface Status {
  text: string;
  tone: 'ok' | 'warn' | 'info';
  key: 'loading' | 'mock' | 'offline' | 'no-nano' | 'downloading' | 'not-configured' | 'error' | 'ready';
}

/** One calm line that says where work will run right now. */
export function statusFor(s: { fb: FirebaseStatus | null; availability: Availability | null; online: boolean; progress: number | null }): Status {
  const { fb, availability: av, online, progress } = s;
  if (!fb || !av) return { text: copy.common.loading, tone: 'info', key: 'loading' };
  if (progress !== null) return { text: copy.status.downloading(Math.round(progress * 100)), tone: 'info', key: 'downloading' };
  if (!online || !av.cloud) {
    if (fb.state === 'not-configured') return { text: copy.status.notConfigured, tone: 'warn', key: 'not-configured' };
    return { text: copy.status.offline, tone: 'warn', key: 'offline' };
  }
  if (av.onDevice !== 'available') return { text: copy.status.noNano, tone: 'warn', key: 'no-nano' };
  if (fb.state === 'mock') return { text: copy.status.mock, tone: 'ok', key: 'mock' };
  if (fb.state === 'error') return { text: copy.status.firebaseError(fb.message), tone: 'warn', key: 'error' };
  return { text: copy.status.ready, tone: 'ok', key: 'ready' };
}

export function StatusLine({ status, progress }: { status: Status; progress: number | null }) {
  return (
    <div class={`status-line${status.tone === 'warn' ? ' warn' : ''}`} data-testid="status" data-status={status.key} role="status">
      {status.text}
      {progress !== null ? <progress max={1} value={progress} aria-label="On-device model download" style={{ width: '100%', height: '4px', display: 'block', marginTop: '4px' }} /> : null}
    </div>
  );
}
