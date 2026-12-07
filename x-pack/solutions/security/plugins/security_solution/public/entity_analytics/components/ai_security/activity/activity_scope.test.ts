/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionListRow } from '../sessions/build_session_list';
import type { FindingSummary } from '../sessions/policy_finding_counts';
import {
  buildPageUrl,
  getMachineActivityPath,
  parsePageUrl,
  scopeSessionRows,
  type PageUrlState,
} from './activity_scope';

const row = (
  id: string,
  start: string,
  overrides: { hostId?: string; hostName?: string; severity?: string } = {}
): SessionListRow =>
  ({
    session: {
      id,
      start,
      hostId: overrides.hostId,
      hostName: overrides.hostName,
      agentName: 'claude_code',
    },
    detection: overrides.severity
      ? { rule: 'r', severity: overrides.severity, alertCount: 1, openAlerts: 1 }
      : undefined,
  } as unknown as SessionListRow);

describe('the page URL', () => {
  it('round trips the tab, the scope and the sort', () => {
    const state: PageUrlState = {
      tab: 'sessions',
      scope: { hostId: 'h1', hostName: 'ci-build-01', withEvidence: true, sessionIds: ['a', 'b'] },
      sort: 'started',
    };
    expect(parsePageUrl(buildPageUrl('', state))).toEqual(state);
  });

  it('keeps parameters it does not own and drops the scope away from Activity', () => {
    const search = buildPageUrl('?timeline=abc&host=h1', {
      tab: 'policies',
      scope: { hostId: 'h1' },
      sort: 'severity',
    });
    expect(search).toBe('?timeline=abc&tab=policies');
  });

  it('reads a missing or unknown tab as the inventory, and an unknown sort as severity', () => {
    expect(parsePageUrl('?tab=nope&sort=nope')).toEqual({
      tab: 'agents',
      scope: {},
      sort: 'severity',
    });
  });

  it('links to a machine by its ID, and says its name only when that is not the ID again', () => {
    expect(
      parsePageUrl(getMachineActivityPath({ hostId: 'h1', hostName: 'ci-build-01' })).scope
    ).toEqual({
      hostId: 'h1',
      hostName: 'ci-build-01',
    });
    expect(parsePageUrl(getMachineActivityPath({ hostId: 'h1', hostName: 'h1' })).scope).toEqual({
      hostId: 'h1',
    });
  });
});

describe('scopeSessionRows', () => {
  const rows = [
    row('old', '2026-12-01T10:00:00Z', { hostId: 'h1' }),
    row('alert-high', '2026-12-02T10:00:00Z', { hostId: 'h1', severity: 'high' }),
    row('alert-critical', '2026-12-03T10:00:00Z', { hostId: 'h2', severity: 'critical' }),
    row('finding', '2026-12-04T10:00:00Z', { hostId: 'h1' }),
    row('quiet', '2026-12-05T10:00:00Z', { hostName: 'ci-build-01' }),
  ];
  const findings = new Map([
    ['finding', { count: 1, newest: { policyId: 'tool-not-approved' } }],
  ]) as unknown as ReadonlyMap<string, FindingSummary>;
  const ids = (list: SessionListRow[]) => list.map(({ session }) => session.id);

  it('narrows to a machine by its ID or by its name', () => {
    expect(ids(scopeSessionRows(rows, { hostId: 'h1' }, 'started'))).toEqual([
      'finding',
      'alert-high',
      'old',
    ]);
    expect(ids(scopeSessionRows(rows, { hostName: 'ci-build-01' }, 'started'))).toEqual(['quiet']);
  });

  it('keeps the sessions with an alert, or a policy finding, when asked', () => {
    expect(ids(scopeSessionRows(rows, { withEvidence: true }, 'started', findings))).toEqual([
      'finding',
      'alert-critical',
      'alert-high',
    ]);
  });

  it('narrows to the sessions named, such as those behind the leads', () => {
    expect(ids(scopeSessionRows(rows, { sessionIds: ['old', 'quiet'] }, 'started'))).toEqual([
      'quiet',
      'old',
    ]);
  });

  it('sorts by the highest severity, a finding counting by its policy, and newest first within a severity', () => {
    expect(ids(scopeSessionRows(rows, {}, 'severity', findings))).toEqual([
      'alert-critical',
      'alert-high',
      'finding',
      'quiet',
      'old',
    ]);
  });
});
