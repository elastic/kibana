/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { serviceSuggestions } from './suggestions';

const known = (overrides: Partial<ServiceRecord> = {}): ServiceRecord =>
  ({
    id: 'kibana',
    name: 'kibana',
    status: 'suggested',
    owner: { team: 'kibana', name: 'Kibana', status: 'suggested' },
    other_owners: [],
    seen_in_data: { last_seen: '2026-12-09T00:00:00.000Z', signals: ['traces'] },
    meta: {
      owner: {
        observation: {
          value: 'Kibana',
          source: 'GitHub',
          evidence_source: 'github',
          evidence: 'CODEOWNERS https://github.com/elastic/kibana/blob/main/.github/CODEOWNERS',
          seen_at: '2026-12-02T00:00:00.000Z',
        },
      },
    },
    ...overrides,
  }) as ServiceRecord;

describe('serviceSuggestions', () => {
  it('lists the suggested owner of a known service, with its evidence', () => {
    const [view, ...rest] = serviceSuggestions(known());

    expect(rest).toEqual([]);
    expect(view).toMatchObject({
      field: 'owner',
      suggested: 'Kibana',
      team: { slug: 'kibana', name: 'Kibana' },
      source: 'GitHub',
      evidenceSource: 'github',
      seenAt: '2026-12-02T00:00:00.000Z',
    });
    expect(view.evidence).toContain('CODEOWNERS');
    // Not "current": it is not confirmed yet.
    expect(view.current).toBeUndefined();
  });

  it('has none once the owner is confirmed', () => {
    expect(
      serviceSuggestions(known({ owner: { team: 'kibana', name: 'Kibana', status: 'accepted' } }))
    ).toEqual([]);
  });
});
