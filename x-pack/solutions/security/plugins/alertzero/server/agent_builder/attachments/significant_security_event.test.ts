/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { createSignificantSecurityEventAttachmentType } from './significant_security_event';
import { formatToText } from './test_utils';
import {
  buildSseData,
  buildUnconfirmedSseData,
} from '../../services/watches/hunt/common/sse_mapper';
import {
  MATCH_EXTRACTION_CONFIDENCE,
  MATCH_RUN_SHAPES,
  MATCH_TECHNIQUE_ID,
  matchRunResult,
} from '../../services/watches/hunt/common/match_run_shapes.fixture';
import {
  MATCH_REASON_SENTINEL,
  READ_AS_ROUTINE,
  suspectedAt,
  withValidatedMatches,
} from '../../services/watches/hunt/common/match_validation.fixture';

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

describe('createSignificantSecurityEventAttachmentType', () => {
  const attachmentType = createSignificantSecurityEventAttachmentType();
  const formatContext = agentBuilderMocks.attachments.createFormatContextMock();

  // Generic zod-shape cases (required fields, enum bounds, array caps) live in
  // common/significant_security_event_schema.test.ts. Only the schema's custom
  // superRefine checks are re-verified here, through the attachment type's own
  // validate() entry point.
  describe('validate', () => {
    it('rejects a technique indicator missing technique_id', async () => {
      const result = await attachmentType.validate({
        ...validPayload,
        security_knowledge_indicators: [{ type: 'technique', value: 'T1021' }],
      });

      expect(result.valid).toBe(false);
    });

    it('rejects an ioc indicator missing ioc', async () => {
      const result = await attachmentType.validate({
        ...validPayload,
        security_knowledge_indicators: [{ type: 'ioc', value: 'suspicious hash' }],
      });

      expect(result.valid).toBe(false);
    });
  });

  describe('format', () => {
    it('returns a text representation quoting the title and severity', async () => {
      const value = await formatToText(attachmentType, formatContext, validPayload);

      expect(value).toContain(validPayload.title);
      expect(value).toContain('high');
    });

    it('hides a legacy timeline from the agent', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        timeline: [{ at: '2026-01-01T00:00:00Z', what: 'RDP session established' }],
      });

      expect(value).not.toContain('Timeline:');
      expect(value).not.toContain('RDP session established');
    });

    it('includes indicators, structured entities, evidence, and the evaluation record ref', async () => {
      const value = await formatToText(attachmentType, formatContext, validPayload);

      expect(value).toContain('technique: T1021 [T1021] (confidence 0.9)');
      expect(value).toContain('host.name: srv-01');
      expect(value).toContain('user.name: jdoe');
      expect(value).toContain('- RDP session from unusual host');
      expect(value).toContain('Evidence against:\n  none recorded');
      expect(value).toContain('Evaluation record: eval-record-1');
      expect(value).toContain('taxonomy labels, not Discover IOCs');
    });

    it('omits the Evaluation record line when evaluation_record_ref is absent', async () => {
      const { evaluation_record_ref: _omit, ...withoutEval } = validPayload;
      const value = await formatToText(attachmentType, formatContext, withoutEval);

      expect(value).not.toContain('Evaluation record:');
    });

    it('formats a hunt_result without resolved_iocs', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        hunt_result: {
          has_confirmed_hit: true,
          hit_sources: ['tier1'],
          time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
          tier1: {
            status: 'environment_hits_found',
            counts: { total_hits: 2, returned_hits: 2, affected_hosts: 1, affected_users: 0 },
            per_index: [
              { index: 'logs-endpoint.events.process-default', hit_count: 2, required: true },
            ],
            searched_ioc_count: 1,
          },
        },
      });

      expect(value).toContain('IOC Hunt: environment_hits_found');
      expect(value).not.toContain('Resolved IOCs');
    });

    it('surfaces summary, basis and detections so the agent sees what the card leads with', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        summary: 'ip 203.0.113.10 seen 12x on 3 hosts',
        basis: 'ioc_and_behavior',
        detections: [
          {
            id: 'ioc:ip:203.0.113.10',
            kind: 'ioc',
            field: 'destination.ip',
            basis: 'ioc_strong',
            matched_on: [{ field: 'destination.ip', value: '203.0.113.10' }],
            total: 12,
            host_count: 3,
            user_count: 1,
          },
          {
            id: 'behavior:T1078.004',
            kind: 'behavior',
            technique_id: 'T1078.004',
            technique_name: 'Cloud Accounts',
            basis: 'ioc_and_behavior',
            matched_on: [],
            total: 4,
            host_count: 2,
            from_sample: true,
          },
        ],
      });

      expect(value).toContain('Summary: ip 203.0.113.10 seen 12x on 3 hosts');
      expect(value).toContain('Basis: ioc_and_behavior');
      expect(value).toContain(
        '  - ioc 203.0.113.10 on destination.ip [ioc_strong]: 12 event(s), 3 host(s), 1 user(s)'
      );
      expect(value).toContain(
        '  - behavior T1078.004 Cloud Accounts [ioc_and_behavior]: 4 event(s), 2 host(s), from sampled hits'
      );
    });

    it('omits the hit-centric lines on an old payload without them', async () => {
      const value = await formatToText(attachmentType, formatContext, validPayload);

      expect(value).not.toContain('Summary:');
      expect(value).not.toContain('Basis:');
      expect(value).not.toContain('Detections');
    });

    it('includes the report_id so the agent can tie the event back to its threat report', async () => {
      const value = await formatToText(attachmentType, formatContext, validPayload);

      expect(value).toContain(`Threat report: ${validPayload.report_id}`);
    });

    it('surfaces matched IOC and technique evidence on formatted events', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        events: [
          {
            event_id: 'evt-1',
            source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
            matched: { ioc: { type: 'ip', value: '203.0.113.5' }, field: 'destination.ip' },
          },
          {
            event_id: 'evt-2',
            source_index: '.ds-logs-endpoint.events.network-default-2026.09.22-000001',
            matched: { technique_id: 'T1021', field: 'process.command_line' },
          },
          {
            event_id: 'evt-3',
            source_index: '.ds-logs-endpoint.events.file-default-2026.09.22-000001',
          },
        ],
      });

      expect(value).toContain(
        '  evt-1 (.ds-logs-endpoint.events.process-default-2026.09.22-000001) [matched: ioc 203.0.113.5 on destination.ip]'
      );
      expect(value).toContain(
        '  evt-2 (.ds-logs-endpoint.events.network-default-2026.09.22-000001) [matched: technique T1021 on process.command_line]'
      );
      expect(value).toContain('  evt-3 (.ds-logs-endpoint.events.file-default-2026.09.22-000001)');
      expect(value).not.toContain(
        'evt-3 (.ds-logs-endpoint.events.file-default-2026.09.22-000001) [matched'
      );
    });

    it('does not render maps_to_proposal, which only packaging reads', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        maps_to_proposal: {
          category: 'containment',
          impact: 'Isolate affected hosts',
          confidence: 0.7,
          actionWorkflowId: 'workflow-1',
          actionInput: { endpoint_ids: 'abc-123', force: true },
          manual_remediation: ['Rotate the compromised key'],
        },
      });

      expect(value).not.toContain('Maps to proposal');
      expect(value).not.toContain('Isolate affected hosts');
      expect(value).not.toContain('workflow-1');
      expect(value).not.toContain('Rotate the compromised key');
    });

    it('surfaces the truncation note when the payload was truncated', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        truncated: true,
        truncated_original_count: 120,
      });

      expect(value).toContain('truncated from 120 original entries');
    });

    it('names the tier that confirmed the finding and what each behavior query found', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        hunt_result: {
          has_confirmed_hit: true,
          // Tier 2 alone, over a report whose Tier 1 was clean: the tier statuses below
          // cannot say which tier corroborated this finding, so the model needs the line.
          hit_sources: ['tier2'],
          time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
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
                technique_id: 'T1021',
                tactic_ids: ['TA0008'],
                confidence: 0.9,
                title: 'hit',
                execution: { executed: true, row_count: 3, hit: true },
              },
              {
                technique_id: 'T1053',
                tactic_ids: [],
                confidence: 0.9,
                title: 'at the limit',
                execution: { executed: true, row_count: 25, hit: true, row_limit_reached: true },
              },
              {
                technique_id: 'T1078',
                tactic_ids: [],
                confidence: 0.5,
                title: 'clean',
                execution: { executed: true, row_count: 0, hit: false },
              },
              {
                technique_id: 'T1098',
                tactic_ids: [],
                confidence: 0.5,
                title: 'no verdict',
                execution: {
                  executed: true,
                  row_count: 4,
                  hit: false,
                  inconclusive_reason: 'rows_unclassifiable',
                },
              },
              {
                technique_id: 'T1543.002',
                tactic_ids: [],
                confidence: 0.5,
                title: 'unlinked',
                execution: {
                  executed: true,
                  row_count: 2,
                  hit: false,
                  inconclusive_reason: 'unlinked_to_report',
                },
              },
              {
                technique_id: 'T1098.004',
                tactic_ids: [],
                confidence: 0.5,
                title: 'unlinked at the limit',
                execution: {
                  executed: true,
                  row_count: 25,
                  hit: false,
                  inconclusive_reason: 'unlinked_to_report',
                  row_limit_reached: true,
                },
              },
              {
                technique_id: 'T1110',
                tactic_ids: [],
                confidence: 0.5,
                title: 'never ran',
                execution: { executed: false, row_count: 0, hit: false },
              },
              {
                technique_id: 'T1136',
                tactic_ids: [],
                confidence: 0.5,
                title: 'unreported',
              },
            ],
          },
        },
      });

      expect(value).toContain('Confirmed by: Behavior Hunt');
      expect(value).toContain('hit — executed, hit (3 row(s) in required indices)');
      expect(value).toContain(
        'at the limit — executed, hit (at least 25 row(s) in required indices)'
      );
      expect(value).toContain('clean — executed, no rows in required indices (clean)');
      expect(value).toContain(
        'no verdict — executed, no verdict (rows_unclassifiable); this is not evidence the environment is clean'
      );
      expect(value).toContain(
        '  T1543.002: unlinked, needs review: executed and matched 2 row(s) in required indices, none tied to this report (unlinked_to_report). This is not evidence the environment is clean.'
      );
      expect(value).toContain(
        '  T1098.004: unlinked at the limit, needs review: executed and matched at least 25 row(s) in required indices, none tied to this report'
      );
      expect(value).toContain('never ran — not executed');
      // Absence is not a verdict: the producer reported no result, which is not "did not run".
      expect(value).toContain('unreported — execution not reported');
    });

    it('marks lists the producer truncated, and says nothing confirmed a clean run', async () => {
      const value = await formatToText(attachmentType, formatContext, {
        ...validPayload,
        hunt_result: {
          has_confirmed_hit: false,
          hit_sources: [],
          time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
          tier1: {
            status: 'no_environment_hits',
            counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
            per_index: [
              {
                index: 'logs-endpoint.events.process-default',
                hit_count: 0,
                required: true,
              },
            ],
            resolved_iocs: [{ type: 'hash', value: 'abc123' }],
            per_index_truncated: true,
            resolved_iocs_truncated: true,
          },
          tier2: {
            status: 'behaviors_proposed',
            behaviors: [
              { technique_id: 'T1021', tactic_ids: [], confidence: 0.5, title: 'proposal' },
            ],
            behaviors_truncated: true,
          },
        },
      });

      expect(value).toContain('Confirmed by: nothing (no confirmed hit)');
      expect(value).toContain('Per index (truncated by the producer: not the complete set):');
      expect(value).toContain('Resolved IOCs (truncated by the producer: not the complete set):');
      expect(value).toContain(
        'Behavior Hunt: behaviors_proposed (truncated by the producer: not the complete set)'
      );
    });
  });

  describe('a run with a match', () => {
    const spec = { spaceId: 'default' };
    const findings = MATCH_RUN_SHAPES.flatMap(({ name, result }) => [
      ...(result.has_confirmed_hit
        ? buildSseData(result, 'tr-1', spec).map(
            ({ data }) => [`the confirmed finding of ${name}`, data] as const
          )
        : []),
      ...buildUnconfirmedSseData(result, 'tr-1', spec).map(
        ({ data }) => [`the needs review finding of ${name}`, data] as const
      ),
    ]);
    const textOfNeedsReview = async (name: string) => {
      const [entry] = buildUnconfirmedSseData(matchRunResult(name), 'tr-1', spec);
      return formatToText(attachmentType, formatContext, entry.data);
    };
    const findingsListingTheMatch = findings.filter(([, data]) =>
      data.hunt_result?.tier2?.behaviors.some(
        ({ technique_id: techniqueId }) => techniqueId === MATCH_TECHNIQUE_ID
      )
    );
    const matchLines = (text: string): string[] =>
      text
        .split('\n')
        .filter(
          (line) =>
            line.startsWith(`  ${MATCH_TECHNIQUE_ID}`) ||
            line.startsWith(`  technique: ${MATCH_TECHNIQUE_ID}`)
        );

    it.each(findingsListingTheMatch)(
      "shows the match's rows as needing review, with no extraction confidence, on %s",
      async (_name, data) => {
        const lines = matchLines(await formatToText(attachmentType, formatContext, data));
        const [behaviorLine] = lines.filter((line) => !line.startsWith('  technique:'));

        expect({
          behaviorLine,
          extractionConfidence: lines.filter((line) =>
            line.includes(String(MATCH_EXTRACTION_CONFIDENCE))
          ),
          confidenceOnBehaviorLine: behaviorLine.includes('confidence'),
        }).toEqual({
          behaviorLine: expect.stringContaining(
            'needs review: executed and matched at least 100 row(s) in required indices, none tied to this report'
          ),
          extractionConfidence: [],
          confidenceOnBehaviorLine: false,
        });
      }
    );

    it.each(findings)('never reads as cleared, on %s', async (_name, data) => {
      const value = await formatToText(attachmentType, formatContext, data);

      expect(value).not.toMatch(/benign|not a hit|no confirmed hit|\(clean\)/i);
    });

    it('heads a "Needs review" finding as one, with no extraction numbers anywhere', async () => {
      const value = await textOfNeedsReview('matches only');

      expect({
        lines: value
          .split('\n')
          .filter(
            (line) =>
              line.startsWith('Finding:') ||
              line.startsWith('Severity:') ||
              line.startsWith('Hunt result:') ||
              line.startsWith('Confirmed by:')
          ),
        extraction: /0\.93|critical|risk_score/.test(value),
      }).toEqual({
        lines: [
          'Finding: needs review. A Behavior Hunt query matched rows that nothing ties to this report, so nothing here is confirmed yet.',
          'Severity: low',
          'Hunt result: needs review (2026-07-30T13:00:00.000Z to 2026-07-30T15:00:00.000Z)',
          'Confirmed by: nothing yet (needs review)',
        ],
        extraction: false,
      });
    });

    const headLines = (text: string): string[] =>
      text
        .split('\n')
        .filter(
          (line) =>
            line.startsWith('Finding:') ||
            line.startsWith('Severity:') ||
            line.startsWith('Hunt result:') ||
            line.startsWith('Confirmed by:')
        );
    const validatedFinding = (
      name: string,
      validation: Parameters<typeof withValidatedMatches>[1]
    ) => {
      const [{ data }] = buildUnconfirmedSseData(
        withValidatedMatches(matchRunResult(name), validation),
        'tr-1',
        spec
      );
      return data;
    };

    it('heads a Suspected hit as one, at the severity the model gave, and never with its reason', async () => {
      const value = await formatToText(
        attachmentType,
        formatContext,
        validatedFinding('matches only', suspectedAt('high'))
      );
      const [behaviorLine] = matchLines(value).filter((line) => !line.startsWith('  technique:'));

      expect({
        lines: headLines(value),
        behaviorLine,
        reason: value.includes(MATCH_REASON_SENTINEL),
        extraction: /0\.93|critical|risk_score/.test(value),
      }).toEqual({
        lines: [
          'Finding: suspected hit, high severity. A model read at least one row a Behavior Hunt query matched as attack activity, but nothing ties the rows to this report, so nothing here is confirmed yet.',
          'Severity: high',
          'Hunt result: suspected hit, not confirmed (2026-07-30T13:00:00.000Z to 2026-07-30T15:00:00.000Z)',
          'Confirmed by: nothing yet (suspected hit)',
        ],
        behaviorLine:
          '  T1543.002 (TA0003): Hunt: Systemd Service (T1543.002), suspected hit at high severity: executed and matched 3 row(s) in required indices, none tied to this report (unlinked_to_report). A model read at least one row as attack activity. This is not confirmed.',
        reason: false,
        extraction: false,
      });
    });

    it('heads a match a model read as routine as one that needs review, never with its reason', async () => {
      const value = await formatToText(
        attachmentType,
        formatContext,
        validatedFinding('matches only', READ_AS_ROUTINE)
      );

      expect({ lines: headLines(value), reason: value.includes(MATCH_REASON_SENTINEL) }).toEqual({
        lines: headLines(await textOfNeedsReview('matches only')),
        reason: false,
      });
    });

    it.each(
      MATCH_RUN_SHAPES.flatMap(({ name, result }) =>
        [suspectedAt('high'), READ_AS_ROUTINE].flatMap((validation) =>
          buildUnconfirmedSseData(withValidatedMatches(result, validation), 'tr-1', spec).map(
            ({ data }) => [`the ${validation.outcome} finding of ${name}`, data] as const
          )
        )
      )
    )('never reads as cleared and never quotes the model, on %s', async (_name, data) => {
      const value = await formatToText(attachmentType, formatContext, data);

      expect(value).not.toMatch(/benign|not a hit|no confirmed hit|\(clean\)/i);
      expect(value).not.toContain(MATCH_REASON_SENTINEL);
    });

    it('reads a stored Suspected hit whose validation is invalid as one that needs review, keeping its rows', async () => {
      const data = validatedFinding('matches only', {
        ...suspectedAt('high'),
        reason: 'r'.repeat(601),
      });
      const [behavior] = data.hunt_result?.tier2?.behaviors ?? [];
      const stored = {
        ...data,
        hunt_result: data.hunt_result && {
          ...data.hunt_result,
          tier2: {
            status: 'behaviors_proposed' as const,
            behaviors: [
              {
                ...behavior,
                unlinked_match: {
                  ...behavior.unlinked_match,
                  validation: { ...suspectedAt('high'), reason: 'r'.repeat(601) },
                },
              },
            ],
          },
        },
      };
      const value = await formatToText(attachmentType, formatContext, stored);

      expect(headLines(value)[0]).toBe(
        'Finding: needs review. A Behavior Hunt query matched rows that nothing ties to this report, so nothing here is confirmed yet.'
      );
      expect(value).toContain('match-evt-1');
      expect(value).not.toContain('r'.repeat(601));
    });

    it("says IOC Hunt's figures are the whole report's and none is tied to the match", async () => {
      const value = await textOfNeedsReview(
        'a confirmed IOC Hunt hit with no technique plus a match'
      );

      expect(value.split('\n').filter((line) => line.startsWith('IOC Hunt'))).toEqual([
        'IOC Hunt, for the whole report: environment_hits_found, 3 total hits (1 returned), 1 affected hosts, 0 affected users. None of them is tied to this match.',
      ]);
    });
  });

  describe('getAgentDescription', () => {
    it('documents the payload shape and what the rendered card shows', () => {
      const description = attachmentType.getAgentDescription?.();

      expect(description).toContain('Significant Security Event');
      expect(description).not.toContain('timeline');
      expect(description).toContain('hypothesis_tested');
      expect(description).toContain('{ field, value }');
      expect(description).toContain('NOT Discover IOCs');
      expect(description).toContain(
        'Rendering this attachment inline displays the finding as a card'
      );
      expect(description).toContain('the hypothesis with its evidence for and against');
    });
  });

  describe('max-size payload', () => {
    it('keeps every section at the schema max sizes, naming what each one left out', async () => {
      const maxSizePayload = {
        ...validPayload,
        title: 't'.repeat(512),
        hypothesis_tested: 'h'.repeat(4000),
        security_knowledge_indicators: Array.from({ length: 50 }, () => ({
          type: 'ioc' as const,
          value: 'v'.repeat(2048),
          ioc: { type: 'hash' as const, value: 'h'.repeat(2048) },
        })),
        entities: Array.from({ length: 50 }, () => ({
          field: 'host.name' as const,
          value: 'e'.repeat(2048),
        })),
        alerts: Array.from({ length: 50 }, () => ({
          alert_id: 'a'.repeat(512),
          index: 'i'.repeat(256),
        })),
        events: Array.from({ length: 50 }, () => ({
          event_id: 'e'.repeat(512),
          source_index: 'i'.repeat(256),
        })),
        evidence_for: Array.from({ length: 50 }, () => 'f'.repeat(2000)),
        evidence_against: Array.from({ length: 50 }, () => 'a'.repeat(2000)),
        hunt_result: {
          has_confirmed_hit: true,
          // Both tiers, so the formatter emits the longest source list the schema allows;
          // `tier2` requires a behavior that actually executed and hit.
          hit_sources: ['tier1' as const, 'tier2' as const],
          time_range: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
          tier1: {
            status: 'environment_hits_found' as const,
            // One hit per `per_index` entry: the schema rejects a breakdown that sums past
            // the total, so the full 20 entries need a total of at least 20.
            counts: { total_hits: 20, returned_hits: 20, affected_hosts: 1, affected_users: 1 },
            per_index: Array.from({ length: 20 }, (_, index) => ({
              // Distinct names: 20 copies of one index is not a breakdown any search produces.
              index: `${index}`.padEnd(256, 'i'),
              hit_count: 1,
              required: true,
            })),
            resolved_iocs: Array.from({ length: 50 }, () => ({
              type: 'hash' as const,
              value: 'h'.repeat(2048),
            })),
          },
          tier2: {
            status: 'behaviors_proposed' as const,
            behaviors: Array.from({ length: 20 }, () => ({
              technique_id: 't'.repeat(32),
              tactic_ids: Array.from({ length: 20 }, () => 'x'.repeat(32)),
              confidence: 0.9,
              title: 'r'.repeat(256),
              execution: { executed: true, row_count: 1, hit: true },
            })),
          },
        },
        // `maps_to_proposal` at its schema maximums, including the 32KB `actionInput` cap. The
        // formatter does not emit it, so it must not count against the content limit.
        maps_to_proposal: {
          category: 'c'.repeat(256),
          impact: 'i'.repeat(2000),
          confidence: 1,
          actionWorkflowId: 'w'.repeat(512),
          // 50 keys at the 256-char key cap, with values sized so the serialized payload sits
          // just under the 32768-byte `actionInput` cap (32601 bytes).
          actionInput: Object.fromEntries(
            Array.from({ length: 50 }, (_, i) => [`key-${i}`.padEnd(256, 'k'), 'v'.repeat(390)])
          ),
          manual_remediation: Array.from({ length: 50 }, () => 'm'.repeat(2000)),
        },
      };

      const value = await formatToText(attachmentType, formatContext, maxSizePayload);

      // Asserting on the length alone cannot fail: `getRepresentation` slices to the limit
      // before returning. What matters is that the slice never happens — it cuts at one
      // point, mid-entry, and silently drops every section the formatter emits after it.
      expect(value).not.toContain('[truncated: representation exceeded');
      expect(value.length).toBeLessThanOrEqual(attachmentType.maxContentLength ?? Infinity);

      // Including the sections that come last, which a single cut would take first.
      for (const section of [
        'Hunt result:',
        'Confirmed by: IOC Hunt, Behavior Hunt',
        'Security knowledge indicators',
        'Entities:',
        'Alerts:',
        'Events:',
        'Evidence for:',
        'Evidence against:',
        `Evaluation record: ${validPayload.evaluation_record_ref}`,
      ]) {
        expect(value).toContain(section);
      }

      // Each section that ran out of budget says so, rather than ending mid-list.
      expect(value).toContain('more not shown (section size limit reached)');
    });
  });
});
