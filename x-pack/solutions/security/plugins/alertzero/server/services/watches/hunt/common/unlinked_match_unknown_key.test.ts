/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findingMatchStatus } from '@kbn/alertzero-common';
import {
  significantSecurityEventAttachmentDataSchema,
  significantSecurityEventAttachmentReadSchema,
} from '../../../../../common/significant_security_event_schema';
import { MATCH_HOST, MATCH_USER, matchRunResult } from './match_run_shapes.fixture';
import { buildUnconfirmedSseData } from './sse_mapper';

const REPORT_ID = 'report-1';

const LATER_KEY = {
  outcome: 'suspected',
  severity: 'critical',
  reason_code: 'attack',
  verdict: 'needs_more_work',
  reason: 'The rows install a service unit from a temporary path.',
};

const run = matchRunResult('matches only');
const [finding] = buildUnconfirmedSseData(run, REPORT_ID, { spaceId: 'default' });
const [storedBehavior] = finding.data.hunt_result?.tier2?.behaviors ?? [];
const storedMatch = storedBehavior.unlinked_match;

const matchWithLaterKey = { ...storedMatch, later_detail: LATER_KEY };

const laterFinding = {
  ...finding.data,
  severity: 'critical',
  hunt_result: {
    ...finding.data.hunt_result,
    tier2: {
      status: 'behaviors_proposed',
      behaviors: [{ ...storedBehavior, unlinked_match: matchWithLaterKey }],
    },
  },
};

const firstBehaviorOf = (parsed: { hunt_result?: { tier2?: { behaviors: unknown[] } } }) =>
  parsed.hunt_result?.tier2?.behaviors[0];

describe('a "Needs review" finding whose match carries a key this build does not know', () => {
  it('reads as "Needs review" with its hosts, users and rows, without the key', () => {
    const parsed = significantSecurityEventAttachmentReadSchema.parse(laterFinding);

    expect(parsed.hunt_result && findingMatchStatus(parsed.hunt_result)).toBe('needs_review');
    expect(parsed.hunt_result?.has_confirmed_hit).toBe(false);
    expect(parsed.unconfirmed_technique_id).toBe(storedBehavior.technique_id);
    expect(firstBehaviorOf(parsed)).toEqual(
      expect.objectContaining({
        unlinked_match: {
          hosts: [MATCH_HOST],
          users: [MATCH_USER],
          hits: [expect.objectContaining({ host: MATCH_HOST, user: MATCH_USER })],
        },
      })
    );
    expect(firstBehaviorOf(parsed)).not.toHaveProperty('unlinked_match.later_detail');
  });

  it('keeps the severity the later build stored', () => {
    expect(significantSecurityEventAttachmentReadSchema.parse(laterFinding).severity).toBe(
      'critical'
    );
  });

  it('loses the key in the finding schema alone, with no read-path migration', () => {
    const parsed = significantSecurityEventAttachmentDataSchema.parse(laterFinding);

    expect(firstBehaviorOf(parsed)).toEqual(
      expect.objectContaining({ unlinked_match: storedMatch })
    );
    expect(firstBehaviorOf(parsed)).not.toHaveProperty('unlinked_match.later_detail');
  });

  it('is not written by the mapper, which keeps only the keys the match schema names', () => {
    const behaviors = (run.tier2?.behaviors ?? []).map((behavior) => ({
      ...behavior,
      unlinked_match: matchWithLaterKey,
    }));
    const [mapped] = buildUnconfirmedSseData(
      { ...run, tier2: run.tier2 && { ...run.tier2, behaviors } },
      REPORT_ID,
      { spaceId: 'default' }
    );

    expect(mapped.data.hunt_result?.tier2?.behaviors[0].unlinked_match).toEqual(storedMatch);
    expect(mapped.data.hunt_result?.tier2?.behaviors[0]).not.toHaveProperty(
      'unlinked_match.later_detail'
    );
  });
});
