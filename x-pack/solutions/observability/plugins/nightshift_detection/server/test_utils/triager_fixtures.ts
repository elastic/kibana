/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TriagerAnswer } from '../../common/detection_triager_answer';
import type { TriagerCase } from '../lib/triager_case/triager_case_types';
import type { TriageCandidate, TriageCase } from '../lib/triage/triager/types';

export const triageCandidate = (
  caseId: string,
  overrides: Partial<TriageCandidate> = {}
): TriageCandidate => ({
  caseId,
  groupHash: `hash-${caseId}`,
  strategyId: 'strategy-1',
  queue: 'source-1',
  at: 1_000,
  ...overrides,
});

/** A case with one candidate event; only what the triager and the template read is filled in. */
export const triageCase = (
  candidate: TriageCandidate,
  triagerCase: Record<string, unknown> = {}
): TriageCase => ({
  candidate,
  triagerCase: {
    kind: 'new_event',
    signal: {
      title: `title of ${candidate.caseId}`,
      entity: { type: 'service', name: 'api' },
      importance: 50,
      measure: { value: 12, unit: 'errors', meaning: 'errors per minute' },
    },
    candidates: [{ event: { id: 'event-1', title: 'Checkout errors', members: [] } }],
    evidence: [],
    ...triagerCase,
  } as unknown as TriagerCase,
});

export const triagerAnswer = (overrides: Partial<TriagerAnswer> = {}): TriagerAnswer => ({
  verdicts: [],
  severity_reason: 'reason',
  severity: 'medium',
  title: 'A title',
  summary: 'A summary',
  ...overrides,
});
