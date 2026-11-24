// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
import type { Sensitivity } from './types';

/** Masked display of a private value: HIGH shows last 4, MEDIUM shows first letter. */
export function maskValue(raw: string, sensitivity: Sensitivity): string {
  const s = raw.trim();
  if (sensitivity === 'LOW') return s;
  if (sensitivity === 'HIGH') {
    if (s.length <= 4) return '•'.repeat(s.length);
    return `${'•'.repeat(Math.min(8, s.length - 4))}${s.slice(-4)}`;
  }
  if (s.includes('@')) {
    const [user, domain] = s.split('@');
    return `${(user ?? '').slice(0, 1)}•••@${domain ?? ''}`;
  }
  return s
    .split(/\s+/)
    .map((w) => (w.length <= 1 ? w : `${w[0]}${'•'.repeat(Math.min(5, w.length - 1))}`))
    .join(' ');
}
