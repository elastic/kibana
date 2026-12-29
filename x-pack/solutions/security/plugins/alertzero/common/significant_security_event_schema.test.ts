/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  significantSecurityEventAttachmentDataSchema,
  significantSecurityEventAttachmentReadSchema,
} from './significant_security_event_schema';

const validPayload = {
  attachmentLabel: 'Significant Security Event',
  title: 'Suspicious lateral movement detected',
  severity: 'high' as const,
  confidence: 0.82,
  status: 'open' as const,
  source_watch: 'lateral-movement-watch',
  capability: 'lateral-movement-detection',
  run_id: 'run-123',
  report_id: 'tr-lateral-movement-2026-01',
  security_knowledge_indicators: [
    { type: 'technique', value: 'T1021', confidence: 0.9, technique_id: 'T1021' },
  ],
  entities: [
    { field: 'host.name' as const, value: 'srv-01' },
    { field: 'user.name' as const, value: 'jdoe' },
  ],
  hypothesis_tested: 'Adversary used stolen credentials to move laterally',
  evidence_for: ['RDP session from unusual host'],
  evidence_against: [],
  evaluation_record_ref: 'eval-record-1',
};

describe('significantSecurityEventAttachmentDataSchema', () => {
  it('parses a well-formed payload', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse(validPayload);

    expect(result.success).toBe(true);
  });

  it('does not add a timeline when the payload omits it', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse(validPayload);

    expect(result.success && Object.hasOwn(result.data, 'timeline')).toBe(false);
  });

  it('still parses a legacy payload that carries timeline rows', () => {
    const timeline = [{ at: '2026-01-01T00:00:00Z', what: 'RDP session established' }];
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      timeline,
    });

    expect(result.success && result.data.timeline).toEqual(timeline);
  });

  it('rejects bare entity identifiers and legacy strings', () => {
    const bare = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: ['dev-user'],
    });
    const legacyString = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: ['user.name: jdoe'],
    });

    expect(bare.success).toBe(false);
    expect(legacyString.success).toBe(false);
  });

  it('rejects unknown entity fields', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: [{ field: 'source.ip', value: '1.2.3.4' }],
    });

    expect(result.success).toBe(false);
  });

  it('keeps an entity origin when present', () => {
    const origin = { local: false, remote_clusters: ['cluster_b'] };
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: [{ field: 'host.name', value: 'srv-01', ...origin }],
    });

    expect(result.success && result.data.entities).toEqual([
      { field: 'host.name', value: 'srv-01', ...origin },
    ]);
  });

  it('rejects an entity origin naming more remote clusters than the bound', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: [
        {
          field: 'host.name',
          value: 'srv-01',
          local: false,
          remote_clusters: Array.from({ length: 21 }, (_, i) => `c${i}`),
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('rejects an entity origin with a cluster alias over 255 characters', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      entities: [
        { field: 'host.name', value: 'srv-01', local: false, remote_clusters: ['c'.repeat(256)] },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('rejects alerts missing index', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      alerts: [{ alert_id: 'alert-1' }],
    });

    expect(result.success).toBe(false);
  });

  it('accepts the optional maps_to_proposal field when present', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      maps_to_proposal: { category: 'containment', confidence: 0.7 },
    });

    expect(result.success).toBe(true);
  });

  it('rejects event source indices that could reach outside the intended source', () => {
    // `source_index` flows straight into a Discover `FROM`, and unlike `alerts[]` there is no
    // single alias to pin events to, so the shape itself has to be constrained.
    const rejected = [
      'logs-*',
      '.alerts-security.alerts-default',
      '.internal.alerts-security.alerts-default-000001',
      '.preview.alerts-security.alerts-default',
      '.kibana',
      'logs-a,logs-b',
      '*:logs-default',
      're*:logs-default',
      'remote:logs-*',
      'remote:.alerts-security.alerts-default',
      'remote:.ds-.alerts-security.alerts-default',
      'a:b:logs-default',
      '_coordinator:logs-default',
      ':logs-default',
      'remote:',
      '-remote:logs-default',
      'logs-default::failures',
      'remote:logs-default::failures',
      '-logs-default',
      'logs default',
      '.ds-.alerts-security.alerts-default',
      '.ds-',
    ];

    for (const sourceIndex of rejected) {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        events: [{ event_id: 'evt-1', source_index: sourceIndex }],
      });
      expect([sourceIndex, result.success]).toEqual([sourceIndex, false]);
    }

    const allowed = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      events: [{ event_id: 'evt-1', source_index: 'logs-endpoint.events.process-default' }],
    });
    expect(allowed.success).toBe(true);

    // A hit against a data stream reports its concrete backing index in `_index`, and the
    // contract says `source_index` carries that concrete source, so `.ds-` must pass even
    // though it starts with a dot.
    const dataStreamBacking = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
        },
      ],
    });
    expect(dataStreamBacking.success).toBe(true);

    // A cross-cluster hit reports `<cluster>:<index>` in `_index`; one named cluster in front
    // of an otherwise allowed concrete name is still a single source.
    for (const remote of [
      'infosec_zocalo:.ds-logs-aws.cloudtrail-default-2026.10.26-000001',
      'infosec-redsector:logs-endpoint.events.process-default',
    ]) {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        events: [{ event_id: 'evt-1', source_index: remote }],
      });
      expect([remote, result.success]).toEqual([remote, true]);
    }
  });

  it('rejects hunt results whose status contradicts its counts', () => {
    // Each Tier 1 status names its own outcome, so a status that says nothing was found
    // alongside nonzero counts (or the reverse) renders as two contradicting claims.
    const contradictions = [
      { status: 'no_environment_hits' as const, total: 4, confirmed: false, sources: [] as const },
      { status: 'no_searchable_terms' as const, total: 4, confirmed: false, sources: [] as const },
      {
        status: 'environment_hits_found' as const,
        total: 0,
        confirmed: false,
        sources: [] as const,
      },
      // Confirmed a hit while Tier 1 reports it could not search anything and Tier 2 did not hit.
      {
        status: 'no_searchable_terms' as const,
        total: 0,
        confirmed: true,
        sources: ['tier1'] as const,
      },
    ];

    for (const { status, total, confirmed, sources } of contradictions) {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        hunt_result: {
          has_confirmed_hit: confirmed,
          hit_sources: [...sources],
          time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
          tier1: {
            status,
            counts: {
              total_hits: total,
              returned_hits: total,
              affected_hosts: 0,
              affected_users: 0,
            },
            per_index: [],
            resolved_iocs: [],
          },
        },
      });
      expect([status, total, confirmed, result.success]).toEqual([status, total, confirmed, false]);
    }
  });

  it('rejects a hunt result whose returned hits exceed its total hits', () => {
    // Returned hits are a sample of total hits. A larger value is a producer bug, and both
    // renderers hide it (they only surface returned_hits when it is smaller), so the
    // contradictory payload would silently read as a complete result set.
    const base = {
      has_confirmed_hit: true,
      hit_sources: ['tier1'] as Array<'tier1' | 'tier2'>,
      time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
      tier1: {
        status: 'environment_hits_found' as const,
        counts: { total_hits: 9, returned_hits: 5, affected_hosts: 1, affected_users: 1 },
        per_index: [],
        resolved_iocs: [],
      },
      tier2: {
        status: 'no_behaviors_found' as const,
        behaviors: [],
      },
    };

    const invalid = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      hunt_result: {
        ...base,
        tier1: { ...base.tier1, counts: { ...base.tier1.counts, total_hits: 5, returned_hits: 9 } },
      },
    });
    expect(invalid.success).toBe(false);

    const valid = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      hunt_result: base,
    });
    expect(valid.success).toBe(true);
  });

  it('accepts a well-formed hunt_result block', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier1'],
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T02:00:00.000Z' },
        tier1: {
          status: 'environment_hits_found',
          counts: { total_hits: 3, returned_hits: 3, affected_hosts: 1, affected_users: 1 },
          per_index: [
            {
              index: 'logs-aws.cloudtrail-default',
              hit_count: 3,
              required: true,
            },
          ],
          resolved_iocs: [{ type: 'hash', value: 'abc123' }],
        },
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1021',
              technique_name: 'Remote Services',
              tactic_ids: ['TA0008'],
              confidence: 0.8,
              title: 'Lateral movement via RDP',
              validated_esql: 'FROM logs-* | WHERE true',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
        },
      },
    });

    expect(result.success).toBe(true);
  });

  it('accepts a Tier 2-only confirmed hit', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier2'],
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T02:00:00.000Z' },
        tier1: {
          status: 'no_environment_hits',
          counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
          per_index: [],
          resolved_iocs: [],
        },
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1078.004',
              tactic_ids: ['TA0001'],
              confidence: 0.9,
              title: 'AssumeRole into high-risk policy boundary',
              validated_esql: 'FROM logs-aws.cloudtrail-* | WHERE true',
              execution: { executed: true, row_count: 3, hit: true },
              affected_hosts: ['WIN-ANALYST01'],
            },
          ],
        },
      },
    });

    expect(result.success).toBe(true);
  });

  // A finding that needs review names its technique here, never in corroborated_technique_id.
  describe('unconfirmed_technique_id', () => {
    const unconfirmed = { ...validPayload, unconfirmed_technique_id: 'T1543.002' };

    it.each([
      ['write', significantSecurityEventAttachmentDataSchema],
      ['read', significantSecurityEventAttachmentReadSchema],
    ])('survives a parse of the %s schema', (_name, schema) => {
      const parsed = schema.parse(unconfirmed);

      expect({
        unconfirmed: parsed.unconfirmed_technique_id,
        corroborated: parsed.corroborated_technique_id,
      }).toEqual({ unconfirmed: 'T1543.002', corroborated: undefined });
    });

    it('rejects one longer than a technique id can be', () => {
      expect(
        significantSecurityEventAttachmentDataSchema.safeParse({
          ...validPayload,
          unconfirmed_technique_id: 'T'.repeat(33),
        }).success
      ).toBe(false);
    });
  });

  // The strict schema's parse failure mode is to skip the attachment, so a persisted payload
  // that predates a rename would silently vanish from packaging and render as an empty card.
  describe('significantSecurityEventAttachmentReadSchema', () => {
    const preRenamePayload = {
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier1'],
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T02:00:00.000Z' },
        tier1: {
          status: 'environment_hits_found',
          counts: { total_hits: 4, returned_hits: 4, affected_hosts: 1, affected_users: 1 },
          per_index: [
            { index: 'logs-aws.cloudtrail-default', hit_count: 3, required: true },
            { index: '.alerts-security.alerts-default', hit_count: 1, required: false },
          ],
          resolved_iocs: [{ type: 'hash', value: 'abc123' }],
        },
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1021',
              tactic_ids: ['TA0008'],
              confidence: 0.8,
              rule_name: 'Lateral movement via RDP',
              proposed_esql_rule: 'FROM logs-* | WHERE true',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
        },
      },
    };

    it('reads a payload written before the renames', () => {
      const result = significantSecurityEventAttachmentReadSchema.safeParse(preRenamePayload);
      expect(result.success).toBe(true);
    });

    it('maps the retired behavior keys onto their current names', () => {
      const result = significantSecurityEventAttachmentReadSchema.parse(preRenamePayload);

      expect(result.hunt_result?.tier2?.behaviors[0]).toEqual(
        expect.objectContaining({
          title: 'Lateral movement via RDP',
          validated_esql: 'FROM logs-* | WHERE true',
        })
      );
    });

    it('prefers the current key when a payload carries both', () => {
      const result = significantSecurityEventAttachmentReadSchema.parse({
        ...preRenamePayload,
        hunt_result: {
          ...preRenamePayload.hunt_result,
          tier2: {
            ...preRenamePayload.hunt_result.tier2,
            behaviors: [
              {
                ...preRenamePayload.hunt_result.tier2.behaviors[0],
                title: 'Current title',
              },
            ],
          },
        },
      });

      expect(result.hunt_result?.tier2?.behaviors[0].title).toBe('Current title');
    });

    it('still rejects a payload that is genuinely unreadable', () => {
      const result = significantSecurityEventAttachmentReadSchema.safeParse({
        ...preRenamePayload,
        hunt_result: {
          ...preRenamePayload.hunt_result,
          tier1: { ...preRenamePayload.hunt_result.tier1, status: 'no_environment_hits' },
        },
      });

      expect(result.success).toBe(false);
    });

    it('keeps writes strict: the retired keys alone do not satisfy the write schema', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse(preRenamePayload);
      expect(result.success).toBe(false);
    });

    describe("a behavior's unlinked_match", () => {
      const withUnlinkedMatch = (unlinkedMatch: unknown) => ({
        ...preRenamePayload,
        hunt_result: {
          ...preRenamePayload.hunt_result,
          tier2: {
            ...preRenamePayload.hunt_result.tier2,
            behaviors: [
              {
                technique_id: 'T1053.005',
                tactic_ids: ['TA0003'],
                confidence: 0.8,
                title: 'Hunt: Scheduled Task (T1053.005)',
                execution: {
                  executed: true,
                  row_count: 2,
                  hit: false,
                  inconclusive_reason: 'unlinked_to_report',
                },
                unlinked_match: unlinkedMatch,
              },
            ],
          },
        },
      });
      const oversized = { hosts: ['h'.repeat(513)], users: ['svc-deploy'] };

      it('reads a valid one as stored', () => {
        const unlinkedMatch = { hosts: ['build-host'], users: ['svc-deploy'] };
        const result = significantSecurityEventAttachmentReadSchema.parse(
          withUnlinkedMatch(unlinkedMatch)
        );

        expect(result.hunt_result?.tier2?.behaviors[0].unlinked_match).toEqual(unlinkedMatch);
      });

      it('drops an invalid one and keeps the finding', () => {
        const result = significantSecurityEventAttachmentReadSchema.parse(
          withUnlinkedMatch(oversized)
        );

        expect(result.title).toBe(validPayload.title);
        expect(result.hunt_result?.tier2?.behaviors[0]).toEqual(
          expect.objectContaining({
            technique_id: 'T1053.005',
            execution: expect.objectContaining({ inconclusive_reason: 'unlinked_to_report' }),
          })
        );
        expect(result.hunt_result?.tier2?.behaviors[0]).not.toHaveProperty('unlinked_match');
      });

      it('rejects an invalid one on write', () => {
        const write = (unlinkedMatch: unknown) =>
          significantSecurityEventAttachmentDataSchema.safeParse(withUnlinkedMatch(unlinkedMatch))
            .success;

        expect(write({ hosts: ['build-host'] })).toBe(true);
        expect(write(oversized)).toBe(false);
      });

      describe('with a validation', () => {
        const rows = {
          hosts: ['build-host'],
          users: ['svc-deploy'],
          hits: [
            {
              id: 'evt-1',
              index: 'logs-endpoint.events.process-default',
              timestamp: '2026-01-01T00:30:00.000Z',
            },
          ],
        };
        const validation = {
          outcome: 'suspected',
          severity: 'high',
          reason_code: 'attack',
          verdict: 'needs_more_work',
          reason: 'A service unit is written from a temporary path.',
        };
        const readMatch = (unlinkedMatch: unknown) =>
          significantSecurityEventAttachmentReadSchema.parse(withUnlinkedMatch(unlinkedMatch))
            .hunt_result?.tier2?.behaviors[0].unlinked_match;

        it('reads it as stored, beside the rows', () => {
          expect(readMatch({ ...rows, validation })).toEqual({ ...rows, validation });
        });

        it('reads a reason of 600 characters', () => {
          const longest = { ...validation, reason: 'r'.repeat(600) };

          expect(readMatch({ ...rows, validation: longest })).toEqual({
            ...rows,
            validation: longest,
          });
        });

        it.each([
          ['an outcome this build does not name', { ...validation, outcome: 'cleared' }],
          ['a reason longer than 600 characters', { ...validation, reason: 'r'.repeat(601) }],
          ['no reason code', { outcome: 'needs_review', severity: 'low' }],
          ['a value that is not an object', 'suspected'],
        ])('drops one with %s and keeps the hosts, users and rows', (_name, invalid) => {
          expect(readMatch({ ...rows, validation: invalid })).toEqual(rows);
        });

        it('keeps it when the rows are invalid', () => {
          expect(readMatch({ ...oversized, validation })).toEqual({ validation });
        });

        it('rejects an invalid one on write', () => {
          const write = (value: unknown) =>
            significantSecurityEventAttachmentDataSchema.safeParse(
              withUnlinkedMatch({ ...rows, validation: value })
            ).success;

          expect(write(validation)).toBe(true);
          expect(write({ ...validation, reason: 'r'.repeat(601) })).toBe(false);
        });
      });
    });
  });

  it('rejects has_confirmed_hit with clean Tier 1 and no Tier 2 execution hit', () => {
    const result = significantSecurityEventAttachmentDataSchema.safeParse({
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier1'],
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T02:00:00.000Z' },
        tier1: {
          status: 'no_searchable_terms',
          counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
          per_index: [],
          resolved_iocs: [],
        },
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1078.004',
              tactic_ids: ['TA0001'],
              confidence: 0.9,
              title: 'AssumeRole into high-risk policy boundary',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
        },
      },
    });

    expect(result.success).toBe(false);
  });

  describe('security_knowledge_indicators custom refinements', () => {
    it('rejects a technique indicator missing technique_id', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        security_knowledge_indicators: [{ type: 'technique', value: 'T1021' }],
      });

      expect(result.success).toBe(false);
    });

    it('rejects an ioc indicator missing ioc', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        security_knowledge_indicators: [{ type: 'ioc', value: 'suspicious hash' }],
      });

      expect(result.success).toBe(false);
    });
  });

  describe('hit-centric optional fields', () => {
    const tier1OnlyFixture = {
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier1'] as Array<'tier1' | 'tier2'>,
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
        tier1: {
          status: 'environment_hits_found' as const,
          counts: { total_hits: 4, returned_hits: 4, affected_hosts: 1, affected_users: 1 },
          per_index: [
            { index: 'logs-endpoint.events.process-default', hit_count: 4, required: true },
          ],
          resolved_iocs: [{ type: 'ip' as const, value: '203.0.113.5' }],
        },
      },
      events: [
        {
          event_id: 'evt-1',
          source_index: 'logs-endpoint.events.process-default',
          matched: { ioc: { type: 'ip' as const, value: '203.0.113.5' }, field: 'destination.ip' },
        },
      ],
    };

    const techniqueScopedTier2Fixture = {
      ...validPayload,
      corroborated_technique_id: 'T1021',
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier2'] as Array<'tier1' | 'tier2'>,
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
        tier1: {
          status: 'no_environment_hits' as const,
          counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
          per_index: [],
          resolved_iocs: [],
        },
        tier2: {
          status: 'behaviors_proposed' as const,
          behaviors: [
            {
              technique_id: 'T1021',
              technique_name: 'Remote Services',
              tactic_ids: ['TA0008'],
              confidence: 0.9,
              title: 'Lateral movement via RDP',
              validated_esql: 'FROM logs-* | WHERE true',
              execution: { executed: true, row_count: 2, hit: true },
            },
          ],
        },
      },
    };

    const multiIocFixture = {
      ...validPayload,
      hunt_result: {
        has_confirmed_hit: true,
        hit_sources: ['tier1'] as Array<'tier1' | 'tier2'>,
        time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
        tier1: {
          status: 'environment_hits_found' as const,
          counts: { total_hits: 6, returned_hits: 6, affected_hosts: 2, affected_users: 1 },
          per_index: [
            { index: 'logs-endpoint.events.network-default', hit_count: 6, required: true },
          ],
          resolved_iocs: [
            { type: 'ip' as const, value: '203.0.113.5' },
            { type: 'domain' as const, value: 'evil.example' },
          ],
        },
      },
    };

    it.each([
      ['Tier 1 only', tier1OnlyFixture],
      ['technique-scoped Tier 2', techniqueScopedTier2Fixture],
      ['multi-IOC', multiIocFixture],
    ])('parses a stored v1 %s fixture unchanged', (_label, fixture) => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse(fixture);
      expect(result.success).toBe(true);
    });

    it('accepts a payload without evaluation_record_ref', () => {
      const { evaluation_record_ref: _omit, ...withoutEval } = validPayload;
      const result = significantSecurityEventAttachmentDataSchema.safeParse(withoutEval);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.evaluation_record_ref).toBeUndefined();
      }
    });

    it('accepts summary, basis, detections and event evidence fields', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...tier1OnlyFixture,
        summary: 'ip 203.0.113.5 seen 4x on 1 host(s)',
        basis: 'ioc_strong',
        detections: [
          {
            id: 'ioc-203.0.113.5',
            kind: 'ioc',
            field: 'destination.ip',
            basis: 'ioc_strong',
            matched_on: [{ field: 'destination.ip', value: '203.0.113.5' }],
            total: 4,
            host_count: 1,
          },
        ],
        events: [
          {
            event_id: 'evt-1',
            source_index: 'logs-endpoint.events.process-default',
            host: 'srv-01',
            user: 'jdoe',
            fields: { 'process.name': 'curl', 'event.action': 'network_connection' },
            matched: {
              ioc: { type: 'ip', value: '203.0.113.5' },
              iocs: [{ type: 'ip', value: '203.0.113.5', field: 'destination.ip' }],
              field: 'destination.ip',
              detection: 'ioc-203.0.113.5',
            },
          },
        ],
      });

      expect(result.success).toBe(true);
    });

    it('rejects summary over 512 characters', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        summary: 's'.repeat(513),
      });

      expect(result.success).toBe(false);
    });

    it('rejects detections over 30 entries', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        detections: Array.from({ length: 31 }, (_, i) => ({
          id: `ioc-${i}`,
          kind: 'ioc' as const,
          field: 'destination.ip',
          basis: 'ioc_strong' as const,
          matched_on: [{ field: 'destination.ip', value: `203.0.113.${i}` }],
          total: 1,
        })),
      });

      expect(result.success).toBe(false);
    });

    it('rejects event fields with more than 8 keys', () => {
      const nineKeys = {
        'process.name': 'a',
        'process.command_line': 'b',
        'process.parent.name': 'c',
        'process.executable': 'd',
        'file.path': 'e',
        'file.hash.sha256': 'f',
        'dns.question.name': 'g',
        'destination.ip': 'h',
        'event.action': 'i',
      };
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        events: [
          {
            event_id: 'evt-1',
            source_index: 'logs-endpoint.events.process-default',
            fields: nineKeys,
          },
        ],
      });

      expect(result.success).toBe(false);
    });

    it('rejects event fields with a value over 256 characters', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        events: [
          {
            event_id: 'evt-1',
            source_index: 'logs-endpoint.events.process-default',
            fields: { 'process.command_line': 'x'.repeat(257) },
          },
        ],
      });

      expect(result.success).toBe(false);
    });

    it('rejects matched.iocs with more than 10 entries', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        events: [
          {
            event_id: 'evt-1',
            source_index: 'logs-endpoint.events.process-default',
            matched: {
              field: 'destination.ip',
              iocs: Array.from({ length: 11 }, (_, i) => ({
                type: 'ip' as const,
                value: `203.0.113.${i}`,
                field: 'destination.ip',
              })),
            },
          },
        ],
      });

      expect(result.success).toBe(false);
    });

    it('rejects an ioc detection missing field', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        detections: [
          {
            id: 'ioc-1',
            kind: 'ioc',
            basis: 'ioc_strong',
            matched_on: [{ field: 'destination.ip', value: '203.0.113.5' }],
            total: 1,
          },
        ],
      });

      expect(result.success).toBe(false);
    });
  });

  describe('maps_to_proposal.actionInput custom refinements', () => {
    it('rejects actionInput with more than 50 keys', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        maps_to_proposal: {
          actionInput: Object.fromEntries(
            Array.from({ length: 51 }, (_, i) => [`key-${i}`, 'value'])
          ),
        },
      });

      expect(result.success).toBe(false);
    });

    it('rejects actionInput when serialized size exceeds 32KB', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        maps_to_proposal: {
          actionInput: { blob: 'x'.repeat(40_000) },
        },
      });

      expect(result.success).toBe(false);
    });
  });

  describe('field validation for navigation-bound values', () => {
    it('rejects a whitespace-only title so the label fallback is never blank', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        title: '   ',
      });

      expect(result.success).toBe(false);
    });

    it('trims a padded title', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        title: '  Credential access confirmed  ',
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.title).toBe('Credential access confirmed');
      }
    });

    it('rejects a non-datetime alert timestamp used as the redirect time range', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        alerts: [
          {
            alert_id: 'alert-1',
            index: '.alerts-security.alerts-default',
            timestamp: 'not-a-date',
          },
        ],
      });

      expect(result.success).toBe(false);
    });

    it('accepts an ISO alert timestamp', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        alerts: [
          {
            alert_id: 'alert-1',
            index: '.alerts-security.alerts-default',
            timestamp: '2026-09-21T10:00:00.000Z',
          },
        ],
      });

      expect(result.success).toBe(true);
    });
  });

  describe('hunt_result relational refinements', () => {
    const confirmedTier1 = {
      has_confirmed_hit: true,
      hit_sources: ['tier1'],
      time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
      tier1: {
        status: 'environment_hits_found',
        counts: { total_hits: 3, returned_hits: 3, affected_hosts: 0, affected_users: 0 },
        per_index: [{ index: 'logs-aws.cloudtrail-default', hit_count: 3, required: true }],
        resolved_iocs: [],
      },
    };

    const parses = (huntResult: unknown): boolean =>
      significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        hunt_result: huntResult,
      }).success;

    it('accepts the consistent baseline', () => {
      expect(parses(confirmedTier1)).toBe(true);
    });
    it.each([
      [
        'a reversed time_range',
        { time_range: { from: '2026-01-02T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' } },
      ],
      [
        'an equal time_range (to is exclusive)',
        { time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' } },
      ],
      [
        'per_index hit counts that sum past total_hits',
        {
          tier1: {
            ...confirmedTier1.tier1,
            per_index: [
              { index: 'logs-a', hit_count: 100, required: true },
              { index: 'logs-b', hit_count: 100, required: false },
            ],
          },
        },
      ],
      [
        'tier2 behaviors_proposed with no behaviors',
        { tier2: { status: 'behaviors_proposed', behaviors: [] } },
      ],
      [
        'tier2 no_behaviors_found with behavior rows',
        {
          tier2: {
            status: 'no_behaviors_found',
            behaviors: [
              { technique_id: 'T1021', tactic_ids: ['TA0008'], confidence: 0.8, title: 'r' },
            ],
          },
        },
      ],
    ])('rejects %s', (_label, override) => {
      expect(parses({ ...confirmedTier1, ...override })).toBe(false);
    });

    it.each([
      ['a whitespace-only report_id', { report_id: '   ' }],
      ['a whitespace-only alert_id', { alerts: [{ alert_id: '  ', index: '.alerts-x' }] }],
      ['a whitespace-only event_id', { events: [{ event_id: '  ', source_index: 'logs-a' }] }],
      [
        'an over-long alert timestamp',
        {
          alerts: [
            {
              alert_id: 'a',
              index: '.alerts-x',
              timestamp: `2026-01-01T00:00:00.${'0'.repeat(80)}Z`,
            },
          ],
        },
      ],
    ])('rejects %s', (_label, override) => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        ...override,
      });

      expect(result.success).toBe(false);
    });

    // The hunt routes accept a 512-character `report_id` and look it up unshortened, so a
    // tighter cap here would reject the finding for a report the hunt was asked to run.
    it('accepts the longest report_id the hunt routes accept', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        report_id: 'r'.repeat(512),
      });

      expect(result.success).toBe(true);
    });

    it('rejects a report_id longer than the hunt routes accept', () => {
      const result = significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        report_id: 'r'.repeat(513),
      });

      expect(result.success).toBe(false);
    });
  });

  describe('hunt_result.actionable_indices', () => {
    const withActionable = (actionable_indices: unknown) =>
      significantSecurityEventAttachmentDataSchema.safeParse({
        ...validPayload,
        hunt_result: {
          has_confirmed_hit: true,
          hit_sources: ['tier1'],
          time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
          tier1: {
            status: 'environment_hits_found',
            counts: { total_hits: 1, returned_hits: 1, affected_hosts: 0, affected_users: 0 },
            per_index: [{ index: 'logs-aws.cloudtrail-default', hit_count: 1, required: true }],
            resolved_iocs: [],
          },
          actionable_indices,
        },
      });

    it('accepts a bounded actionable_indices list', () => {
      expect(withActionable(['logs-endpoint.events.process-*']).success).toBe(true);
    });

    it('rejects more than 64 actionable_indices entries', () => {
      const tooMany = Array.from({ length: 65 }, (_, i) => `logs-endpoint.events.process-${i}-*`);
      expect(withActionable(tooMany).success).toBe(false);
    });

    it('rejects an empty-string actionable_indices entry', () => {
      expect(withActionable(['']).success).toBe(false);
    });
  });
});
