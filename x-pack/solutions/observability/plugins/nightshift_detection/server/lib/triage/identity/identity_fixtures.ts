/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IdentityEvent, IdentityMember, IdentitySignal } from '../../../../common/identity';

/** A breached primary signal of the series `member()` holds. */
export const baseSignal: IdentitySignal = {
  status: 'breached',
  group_hash: 'series-1',
  data: {
    strategy: 'known_failures',
    title: 'Edge Dependency Failure',
    value: 10,
    bucket_end: 1_000,
    evidence_esql: 'FROM logs-new',
    role: 'primary',
  },
};

export const withData = (data: Partial<IdentitySignal['data']>): IdentitySignal => ({
  ...baseSignal,
  data: { ...baseSignal.data, ...data },
});

export const member = (overrides: Partial<IdentityMember> = {}): IdentityMember => ({
  group_hash: 'series-1',
  last_seen: 500,
  value: 5,
  peak_value: 20,
  ...overrides,
});

export const event = (overrides: Partial<IdentityEvent> = {}): IdentityEvent => ({
  event_id: 'event-a',
  status: 'active',
  created_at: 1,
  members: [member()],
  ...overrides,
});
