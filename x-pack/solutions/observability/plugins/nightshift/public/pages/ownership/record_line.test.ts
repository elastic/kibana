/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { recordLine } from './record_line';

const now = new Date('2026-12-08T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

describe('recordLine', () => {
  it('says who confirmed it and how', () => {
    expect(
      recordLine(
        {
          created: { by: 'import', via: 'api', source: 'PagerDuty', at: daysAgo(9) },
          accepted: { by: 'Ana', via: 'ui', at: daysAgo(3) },
        },
        now
      )
    ).toBe('Confirmed by Ana in the UI · 3 days ago');
    expect(recordLine({ accepted: { by: 'gitops-sync', via: 'api', at: daysAgo(1) } }, now)).toBe(
      'Confirmed by gitops-sync via API · 1 day ago'
    );
  });

  it('says Created when it was made accepted in one write', () => {
    const at = daysAgo(2);
    expect(
      recordLine(
        {
          created: { by: 'gitops-sync', via: 'api', at },
          accepted: { by: 'gitops-sync', via: 'api', at },
        },
        now
      )
    ).toBe('Created via API by gitops-sync · 2 days ago');
  });

  it('says an import found it and it is not confirmed yet', () => {
    expect(
      recordLine({ created: { by: 'x', via: 'api', source: 'PagerDuty', at: daysAgo(3) } }, now)
    ).toBe('Found by the PagerDuty import · 3 days ago, not confirmed yet');
    expect(
      recordLine({ created: { by: 'x', via: 'api', source: 'Rootly agent', at: daysAgo(0) } }, now)
    ).toBe('Found by Rootly agent · today, not confirmed yet');
  });

  it('falls back to Found by <source> for records with no marks, and says nothing without one', () => {
    expect(recordLine({ source: 'Jira' }, now)).toBe('Found by Jira');
    expect(recordLine({ source: 'person' }, now)).toBeUndefined();
    expect(recordLine({}, now)).toBeUndefined();
  });
});
