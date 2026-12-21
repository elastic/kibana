/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep, get, pick } from 'lodash';
import type { ActionCatalogEntry } from '@kbn/alertzero-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common';
import { buildHuntInvestigationConversationId } from '../common/hunt_investigation_id';
import {
  buildProposalId,
  buildProposalSubjectKey,
  computeExpectedProposalCount,
  type LiveProposal,
  type ProposalSlot,
  type WantedProposal,
} from '../../../proposals/dedup';
import type {
  PackageReportBehavior,
  PackageReportCoverageGap,
  PackageReportInput,
} from '../../../../../common/step_types/package_report';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';
import {
  MATCH_HOST,
  MATCH_TECHNIQUE_ID,
  findingAttachments,
  matchBehavior,
  matchRunResult,
} from '../common/match_run_shapes.fixture';
import { buildCleanInvestigationSummary } from './build_investigation_summary';
import { dedupeCoverageGaps } from './dedupe_coverage_gaps';
import { deriveCleanCoverageSubjects } from './derive_clean_coverage_subjects';
import { PackageReportIdentityError, runPackageReport } from './run_package_report';
import type { RunPackageReportDeps } from './run_package_report';
import type { CoverageSubject } from './types';

const reportId = 'rpt-package-1';
const conversationId = buildHuntInvestigationConversationId({ spaceId: 'default', reportId });
const runId = 'run-abc';

const isolateHost: ActionCatalogEntry = {
  workflowId: 'system-security-action-isolate-host',
  approvalPolicy: 'autonomy-dependent',
  name: 'Isolate host',
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
    },
    required: ['endpoint_ids'],
  },
};

const killProcess: ActionCatalogEntry = {
  workflowId: 'system-security-action-kill-process',
  approvalPolicy: 'autonomy-dependent',
  name: 'Kill process',
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      parameters: { type: 'object' },
    },
    required: ['endpoint_ids', 'parameters'],
  },
};

const suspendProcess: ActionCatalogEntry = {
  workflowId: 'system-security-action-suspend-process',
  approvalPolicy: 'autonomy-dependent',
  name: 'Suspend process',
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      parameters: { type: 'object' },
    },
    required: ['endpoint_ids', 'parameters'],
  },
};

// An installed catalog can still carry the retired action; packaging must never fill it.
const staleSetAssetCriticality: ActionCatalogEntry = {
  workflowId: 'system-alertzero-action-set-asset-criticality',
  approvalPolicy: 'autonomy-dependent',
  name: 'Set asset criticality',
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: { id_field: { type: 'string' }, id_value: { type: 'string' } },
    required: ['id_field', 'id_value'],
  },
};

const sseAttachment = ({
  hit,
  hostName,
  hypothesis = 'test',
  userName,
}: {
  hit: boolean;
  hostName?: string;
  hypothesis?: string;
  userName?: string;
}): VersionedAttachment => ({
  id: 'sse-1',
  type: 'security.significant_security_event',
  current_version: 1,
  versions: [
    {
      version: 1,
      created_at: '2026-09-25T00:00:00.000Z',
      content_hash: 'abc',
      data: {
        title: 'Test SSE',
        severity: 'high',
        confidence: 0.9,
        status: 'open',
        source_watch: 'system-security-hunt-continuous-threat-hunt',
        capability: 'continuous_threat_hunt',
        run_id: runId,
        report_id: reportId,
        security_knowledge_indicators: hit
          ? [{ type: 'technique', value: 'T1078.004', technique_id: 'T1078.004' }]
          : [],
        entities: [
          ...(hostName ? [{ field: 'host.name', value: hostName }] : []),
          ...(userName ? [{ field: 'user.name', value: userName }] : []),
        ],
        timeline: [],
        hypothesis_tested: hypothesis,
        evidence_for: hit ? ['Tier 1 hit'] : [],
        evidence_against: [],
        evaluation_record_ref: 'eval-1',
        hunt_result: hit
          ? {
              has_confirmed_hit: true,
              hit_sources: ['tier1'],
              time_range: {
                from: '2026-09-25T00:00:00.000Z',
                to: '2026-09-25T01:00:00.000Z',
              },
              tier1: {
                status: 'environment_hits_found',
                counts: {
                  total_hits: 1,
                  returned_hits: 1,
                  affected_hosts: 1,
                  affected_users: 0,
                },
                per_index: [
                  {
                    index: 'logs-endpoint.events*',
                    hit_count: 1,
                    required: true,
                  },
                ],
                resolved_iocs: [],
              },
            }
          : {
              has_confirmed_hit: false,
              hit_sources: [],
              time_range: {
                from: '2026-09-25T00:00:00.000Z',
                to: '2026-09-25T01:00:00.000Z',
              },
              tier1: {
                status: 'no_environment_hits',
                counts: {
                  total_hits: 0,
                  returned_hits: 0,
                  affected_hosts: 0,
                  affected_users: 0,
                },
                per_index: [
                  {
                    index: 'logs-endpoint.events*',
                    hit_count: 0,
                    required: true,
                  },
                ],
                resolved_iocs: [],
              },
            },
      },
    },
  ],
});

/** The subject key of "isolate host-a" as the default fixtures resolve it (agent `agent-1`). */
const isolateKey = buildProposalSubjectKey({
  subjectId: 'agent-1',
  actionWorkflowId: isolateHost.workflowId,
});

/** A live Proposal that another Investigation raised, which a finding can converge onto. */
const liveProposal = (overrides: Partial<LiveProposal> = {}): LiveProposal => ({
  proposalId: 'proposal-live',
  conversationId: 'conv-other',
  title: 'Isolate host',
  comment: 'Isolate host.',
  revision: 1,
  revisable: true,
  ...overrides,
});

const deps = (overrides: Partial<RunPackageReportDeps> = {}): RunPackageReportDeps => ({
  listRespondActions: async () => ({ ok: true, actions: [isolateHost] }),
  writeCoverageKis: async (subjects) => ({
    written: subjects.map((s) => ({ kiId: s.kiId, subject: s.reportId })),
    skipped: [],
  }),
  resolveHostEnrollment: async () => ({
    enrolled: true,
    agentId: 'agent-1',
    capabilities: [],
    capabilitiesSource: 'reported',
  }),
  rehydrateProcessSelectors: async () => [],
  countExistingProposals: async () => 0,
  // Every subject is free by default, at the first generation, as it is in an empty space.
  resolveProposalSlot: async ({ subjectKey }) => ({
    kind: 'mint',
    proposalId: buildProposalId({ spaceId: 'default', subjectKey, generation: 0 }),
  }),
  appendAlsoRaisedBy: async () => 'revised',
  hasOpenProposal: async () => false,
  ...overrides,
});

/** A retired run with no confirmed hit and no attachments, unless the input says otherwise. */
const runNoHit = ({
  depOverrides,
  ...input
}: Partial<Parameters<typeof runPackageReport>[0]> & {
  depOverrides?: Partial<RunPackageReportDeps>;
} = {}) =>
  runPackageReport({
    spaceId: 'default',
    reportId,
    investigationConversationId: conversationId,
    runId,
    huntStatus: 'retired_incomplete',
    hasConfirmedHit: false,
    attachments: [],
    expectedSseCount: 0,
    deps: deps(depOverrides),
    ...input,
  });

describe('runPackageReport', () => {
  it('rejects identity binding mismatches', async () => {
    await expect(
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: 'wrong-id',
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'h1' })],
        expectedSseCount: 1,
        deps: deps(),
      })
    ).rejects.toBeInstanceOf(PackageReportIdentityError);
  });

  // A hunt that confirmed no hit writes no SSE attachment at all, so this is the shape of
  // every no-hit run in production, not an edge case. It must close the Investigation.
  it('packages a completed no-hit run as a dismissal', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: false,
      attachments: [],
      expectedSseCount: 0,
      deps: deps(),
    });

    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    expect(result.dismiss).toBe(true);
    expect(result.proposals).toEqual([]);
    expect(result.expectedProposalCount).toBe(0);
    expect(result.closureSummary).toContain('no confirmed hits');
    expect(result.mintSuppression).toBe('none');
    // The coordinator never emits an SSE for a clean run, so this is the real clean path --
    // not the synthetic clean-with-SSE case below -- and it must still write coverage.
    expect(result.coverage.written.length).toBeGreaterThan(0);
    expect(result.coverage.skipped).toEqual([]);
  });

  describe('coverage subjects', () => {
    const writeCoverageKis = jest.fn(async (subjects: CoverageSubject[]) => ({
      written: subjects.map((s) => ({ kiId: s.kiId, subject: s.reportId })),
      skipped: [],
    }));
    const getEsReportContextClient = jest.fn(() => ({
      search: jest.fn().mockResolvedValue({
        hits: {
          hits: [
            {
              _source: {
                content: { title: 'CloudTrail brief', body_text: 'AssumeRole into a shadow role.' },
                severity: { level: 'medium' },
              },
            },
          ],
        },
      }),
    }));

    beforeEach(() => {
      writeCoverageKis.mockClear();
      getEsReportContextClient.mockClear();
    });

    const cleanRun = () =>
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: false,
        attachments: [],
        expectedSseCount: 0,
        coordinator: {
          reportIntentTargets: ['logs-aws.cloudtrail-*'],
          behaviors: [
            {
              technique_id: 'T1110.003',
              technique_name: 'Password Spraying',
              confidence: 0.9,
              validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 25',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
        },
        deps: deps({ writeCoverageKis, getEsReportContextClient }),
      });

    it('writes a report-scoped subject and one per executed technique on a clean run', async () => {
      await cleanRun();

      expect(writeCoverageKis.mock.calls[0][0].map((s) => s.technique)).toEqual([
        undefined,
        'T1110.003',
      ]);
    });

    it('derives a clean run data source from the coordinator inputs', async () => {
      await cleanRun();

      expect(writeCoverageKis.mock.calls[0][0][0].dataSources).toEqual(['logs-aws.cloudtrail-*']);
    });

    it('carries the executed query on a clean run', async () => {
      await cleanRun();

      expect(writeCoverageKis.mock.calls[0][0][0].esqlStatus).toBe('executed_no_rows');
    });

    it('does not load the report on a hit when the finding has a hypothesis', async () => {
      await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'h1' })],
        expectedSseCount: 1,
        deps: deps({ writeCoverageKis, getEsReportContextClient }),
      });

      expect(getEsReportContextClient).not.toHaveBeenCalled();
    });

    it('loads the report on a hit when the finding only has the generic hypothesis', async () => {
      await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [
          sseAttachment({
            hit: true,
            hostName: 'h1',
            hypothesis: 'Hunt Watch evaluated report rpt against the environment.',
          }),
        ],
        expectedSseCount: 1,
        deps: deps({ writeCoverageKis, getEsReportContextClient }),
      });

      expect(getEsReportContextClient).toHaveBeenCalledTimes(1);
    });

    it('keeps the SSE severity on a hit even when the report is loaded and has its own', async () => {
      await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [
          sseAttachment({
            hit: true,
            hostName: 'h1',
            hypothesis: 'Hunt Watch evaluated report rpt against the environment.',
          }),
        ],
        expectedSseCount: 1,
        deps: deps({ writeCoverageKis, getEsReportContextClient }),
      });

      expect(getEsReportContextClient).toHaveBeenCalledTimes(1);
      const [subjects] = writeCoverageKis.mock.calls[0];
      expect(subjects.map((subject) => subject.severity)).toEqual(subjects.map(() => 'high'));
    });

    it('does not claim actions were proposed when every finding converged onto an existing proposal', async () => {
      await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'h1' })],
        expectedSseCount: 1,
        deps: deps({
          writeCoverageKis,
          getEsReportContextClient,
          resolveProposalSlot: async () => ({ kind: 'converge', live: liveProposal() }),
        }),
      });

      expect(writeCoverageKis.mock.calls[0][0][0].investigationSummary).toContain(
        'Packaging: no new proposals, 1 already raised by another Investigation'
      );
    });

    it('keeps the full investigation summary on the written subjects', async () => {
      await cleanRun();

      expect(writeCoverageKis.mock.calls[0][0][0].investigationSummary).toContain(
        'Behaviors executed: Password Spraying (T1110.003) (0 rows)'
      );
    });
  });

  // A hunt that did not complete may leave its report eligible, in which case a later sweep
  // hunts it again — into this same Investigation. Closing it here would mean those findings
  // land in a conversation already closed, so an unfinished run must not dismiss.
  it.each(['partial', 'failed'] as const)(
    'leaves the Investigation open and writes no coverage when a no-hit run was %s',
    async (huntStatus) => {
      const writeCoverageKis = jest.fn(async (_subjects: CoverageSubject[]) => ({
        written: [],
        skipped: [],
      }));
      const result = await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus,
        hasConfirmedHit: false,
        attachments: [],
        expectedSseCount: 0,
        deps: deps({ writeCoverageKis }),
      });

      expect(result).toEqual({
        status: 'run_incomplete',
        reason: expect.stringContaining(huntStatus),
      });
      expect(writeCoverageKis).not.toHaveBeenCalled();
    }
  );

  describe('a run the hunt retired after a gap no rerun can close', () => {
    const gaps = [
      { reason: 'unknown_technique_id', detail: 'T9999', technique_id: 'T9999' },
      { reason: 'input_truncated', detail: 'only a prefix was hunted' },
    ];
    const writeCoverageKis = jest.fn(async (subjects: CoverageSubject[]) => ({
      written: subjects.map((subject) => ({ kiId: subject.kiId, subject: subject.reportId })),
      skipped: [],
    }));
    const retiredRun = (
      overrides: {
        coverageGaps?: typeof gaps;
        hasOpenProposal?: RunPackageReportDeps['hasOpenProposal'];
        hasConfirmedHit?: boolean;
        huntStatus?: 'retired_incomplete' | 'failed';
      } = {}
    ) =>
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: overrides.huntStatus ?? 'retired_incomplete',
        hasConfirmedHit: overrides.hasConfirmedHit ?? false,
        attachments: [],
        expectedSseCount: 0,
        coordinator: { coverageGaps: 'coverageGaps' in overrides ? overrides.coverageGaps : gaps },
        deps: deps({
          writeCoverageKis,
          ...(overrides.hasOpenProposal ? { hasOpenProposal: overrides.hasOpenProposal } : {}),
        }),
      });

    beforeEach(() => writeCoverageKis.mockClear());

    it('packages it as a settled dismissal that says part of the report was not searched', async () => {
      const result = await retiredRun();

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(result.dismiss).toBe(true);
      expect(result.dismissHold).toBe('none');
      expect(result.closureSummary).toContain('2 gaps left part of the report unsearched');
      expect(result.closureSummary).toContain('retired without a full search');
      expect(result.closureSummary).not.toContain('nothing in this environment matched');
      // This string is the Investigation's own summary, so it names what was not searched.
      expect(result.closureSummary).toContain(
        'Not searched: T9999 (unknown technique id), input truncated.'
      );
      expect(result.closureSummary).not.toContain('unknown whether');
      expect(result.coverage.written.length).toBeGreaterThan(0);
    });

    it('names what was not searched on the report-scoped KI and the Investigation summary', async () => {
      await retiredRun();

      const [subjects] = writeCoverageKis.mock.calls[0];
      expect(subjects[0].threatSummary).toContain(
        'Not searched by Hunt Watch (2 gaps): T9999 (unknown technique id), input truncated'
      );
      expect(subjects[0].content).toContain('Not searched by Hunt Watch');
      expect(subjects[0].investigationSummary).toContain(
        'no confirmed hits, but 2 gaps left part of the report unsearched'
      );
      expect(subjects[0].investigationSummary).toContain(
        'Not searched: T9999 (unknown technique id)'
      );
    });

    it.each([
      ['omitted', undefined],
      ['empty', []],
    ])(
      'writes count-less retired prose, not the clean prose, when the gaps are %s',
      async (_label, coverageGaps) => {
        const result = await retiredRun({ coverageGaps });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismiss).toBe(true);
        expect(result.closureSummary).toContain('part of the report could not be searched');
        expect(result.closureSummary).not.toContain('Not searched:');
        expect(result.closureSummary).not.toMatch(/\d+ gaps?/);
        expect(result.closureSummary).not.toContain('nothing in this environment matched');
        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects[0].investigationSummary).toContain('retired without a full search');
        expect(subjects[0].threatSummary).not.toContain('Not searched by Hunt Watch');
      }
    );

    describe('when every gap is a match nothing ties to the report', () => {
      const unlinked: Array<{
        reason: 'unlinked_to_report';
        detail: string;
        technique_id: string;
      }> = [
        { reason: 'unlinked_to_report', detail: 'matched 2 rows', technique_id: 'T1543.002' },
        { reason: 'unlinked_to_report', detail: 'matched 1 row', technique_id: 'T1098.004' },
      ];

      it('says the matches were not tied to the report, not that part of it was unsearched', async () => {
        const result = await retiredRun({ coverageGaps: unlinked });

        expect(result.status === 'packaged' && result.closureSummary).toBe(
          `Hunt for report ${reportId} found no confirmed hits, but 2 matches could not be tied to the report. Not tied to the report: T1543.002, T1098.004. Closing: the report is retired.`
        );
        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects[0].threatSummary).toContain(
          'Matched but not tied to the report (2 matches): T1543.002, T1098.004'
        );
        expect(subjects[0].investigationSummary).toContain(
          'Outcome: no confirmed hits, but 2 matches could not be tied to the report; the report is retired.'
        );
        expect(subjects[0].investigationSummary).toContain(
          'Not tied to the report: T1543.002, T1098.004'
        );
        expect(subjects[0].investigationSummary).not.toContain('unsearched');
        expect(subjects[0].investigationSummary).not.toContain('Not searched');
      });

      it('lists the matches apart from a search that did not run when a run has both', async () => {
        const result = await retiredRun({ coverageGaps: [...unlinked, gaps[1]] });

        expect(result.status === 'packaged' && result.closureSummary).toBe(
          `Hunt for report ${reportId} found no confirmed hits, but 1 gap left part of the report unsearched and 2 matches could not be tied to the report. Not searched: input truncated. Not tied to the report: T1543.002, T1098.004. Closing: the report is retired without a full search.`
        );
        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects[0].threatSummary).toContain(
          'Not searched by Hunt Watch (1 gap): input truncated'
        );
        expect(subjects[0].threatSummary).toContain(
          'Matched but not tied to the report (2 matches): T1543.002, T1098.004'
        );
        expect(subjects[0].investigationSummary).toContain('Not searched: input truncated');
        expect(subjects[0].investigationSummary).toContain(
          'Not tied to the report: T1543.002, T1098.004'
        );
      });

      it.each([
        [
          'only matches',
          unlinked,
          `Hunt for report ${reportId} found no confirmed hits, but 2 matches could not be tied to the report. Leaving the Investigation open: it still has a pending or executing Proposal from an earlier run.`,
        ],
        [
          'matches beside a gap',
          [...unlinked, gaps[1]],
          'found no confirmed hits, but part of the report could not be searched and 2 matches could not be tied to the report. Leaving the Investigation open',
        ],
      ])(
        'says the Investigation is left open when an open Proposal holds the dismissal of %s',
        async (_label, coverageGaps, expected) => {
          const result = await retiredRun({ coverageGaps, hasOpenProposal: async () => true });

          expect(result.status === 'packaged' && result.closureSummary).toContain(expected);
        }
      );

      it('writes the coverage items of a run with no hit, with a packaging line that says a recommendation was proposed', async () => {
        const behaviors = [
          matchBehavior({
            technique_id: 'T1543.002',
            validated_esql: 'FROM logs-endpoint.events.process-* | LIMIT 25',
            execution: {
              executed: true,
              row_count: 2,
              hit: false,
              inconclusive_reason: 'unlinked_to_report',
            },
          }),
          matchBehavior({
            technique_id: 'T1098.004',
            technique_name: 'Account Manipulation: SSH Authorized Keys',
            title: 'Hunt: SSH Authorized Keys (T1098.004)',
            validated_esql: 'FROM logs-endpoint.events.file-* | LIMIT 25',
            execution: {
              executed: true,
              row_count: 1,
              hit: false,
              inconclusive_reason: 'unlinked_to_report',
            },
          }),
        ];
        const huntResult: HuntCoordinatorCoreResult = {
          ...matchRunResult('matches only'),
          run_id: runId,
          tier2: {
            tier: 2,
            status: 'behaviors_proposed',
            behaviors,
            indexed_behaviors: [],
            has_hit: false,
            next_step: 'n/a',
            incomplete: unlinked,
          },
        };
        const coordinator = {
          coverageGaps: unlinked,
          behaviors: behaviors.map((behavior) =>
            pick(behavior, [
              'technique_id',
              'technique_name',
              'title',
              'evidence_quote',
              'confidence',
              'severity',
              'validated_esql',
              'execution',
            ])
          ),
        };
        const { unconfirmed } = findingAttachments(huntResult, reportId);
        await runNoHit({
          coordinator,
          attachments: unconfirmed,
          depOverrides: { writeCoverageKis },
        });

        const unsearched = dedupeCoverageGaps(unlinked);
        const noFindingsSubjects = deriveCleanCoverageSubjects({
          spaceId: 'default',
          reportId,
          inputs: coordinator,
          investigationSummary: buildCleanInvestigationSummary({
            inputs: coordinator,
            retired: true,
            unsearched,
          }),
          investigationConversationId: conversationId,
          unsearched,
        });
        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects.map(({ technique }) => technique)).toEqual([
          undefined,
          'T1543.002',
          'T1098.004',
        ]);
        expect(subjects).toEqual(
          noFindingsSubjects.map((subject) => ({
            ...subject,
            investigationSummary: subject.investigationSummary?.replace(
              'Packaging: dismissed, no proposals',
              'Packaging: proposed an Analyst recommendation to review the matches'
            ),
          }))
        );
        for (const { investigationSummary } of subjects) {
          expect(investigationSummary).toContain(
            'Packaging: proposed an Analyst recommendation to review the matches'
          );
          expect(investigationSummary).not.toContain('dismissed');
        }
      });
    });

    it('still holds the dismissal for an open Proposal, and says why', async () => {
      const result = await retiredRun({ hasOpenProposal: async () => true });

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(result.dismiss).toBe(false);
      expect(result.dismissHold).toBe('open_proposal');
      expect(result.closureSummary).toContain('part of the report could not be searched');
      expect(result.closureSummary).toContain('Leaving the Investigation open');
      expect(result.closureSummary).not.toContain('unknown whether');
      expect(result.coverage.written.length).toBeGreaterThan(0);
    });

    describe('when no search ran at all', () => {
      const nothingSearchedGap = {
        reason: 'nothing_searched',
        detail: 'IOC Hunt mapped no searchable term and Behavior Hunt executed no query.',
      };
      const SHORT_SUMMARY =
        'Hunt Watch searched nothing for this report. This is not a statement that the environment is clean.';

      it('says nothing was searched, and not that the environment is clean', async () => {
        const result = await retiredRun({ coverageGaps: [nothingSearchedGap] });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismiss).toBe(true);
        expect(result.closureSummary).toBe(SHORT_SUMMARY);
      });

      it('says the same when other gaps accompany it', async () => {
        const result = await retiredRun({
          coverageGaps: [nothingSearchedGap, { reason: 'query_ungrounded', detail: 'no quote' }],
        });

        expect(result.status === 'packaged' && result.closureSummary).toBe(SHORT_SUMMARY);
      });

      it('still holds the dismissal for an open Proposal, and says why', async () => {
        const result = await retiredRun({
          coverageGaps: [nothingSearchedGap],
          hasOpenProposal: async () => true,
        });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismiss).toBe(false);
        expect(result.closureSummary).toBe(
          'Hunt for report ' +
            reportId +
            ' found no confirmed hits, but no search ran. Leaving the Investigation open: it still has a pending or executing Proposal from an earlier run.'
        );
        expect(result.closureSummary).not.toContain('part of the report could not be searched');
      });

      it('keeps the existing text for a retired run whose gaps do not include it', async () => {
        const result = await retiredRun({
          coverageGaps: [{ reason: 'input_truncated', detail: 'only a prefix was hunted' }],
        });

        expect(result.status === 'packaged' && result.closureSummary).toContain(
          'retired without a full search'
        );
        expect(result.status === 'packaged' && result.closureSummary).not.toContain(
          'searched nothing'
        );
      });
    });

    describe('when the hunt did not finish', () => {
      const unfinishedGap = {
        reason: 'hunt_unfinished',
        detail: 'The hunt did not finish, so no result was recorded.',
      };

      it('closes saying the outcome is unknown, never that there were no hits', async () => {
        const result = await retiredRun({ coverageGaps: [unfinishedGap] });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismiss).toBe(true);
        expect(result.closureSummary).toBe(
          `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit. Closing: the report is retired without a finished hunt.`
        );
      });

      it('writes a coverage KI that says the outcome is unknown, not that nothing hit', async () => {
        await retiredRun({ coverageGaps: [unfinishedGap] });

        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects).toHaveLength(1);
        const [subject] = subjects;
        expect(subject.hasConfirmedHit).toBe(false);
        expect(subject.description).toBe(
          'Hunt did not finish, so it is unknown whether the environment has a hit. Coverage review needed for the reported behavior.'
        );
        expect(subject.investigationSummary).toContain(
          'Outcome: unknown. The hunt did not finish, so no result was recorded; the report is retired without a finished hunt.'
        );
        for (const text of [subject.title, subject.description, subject.investigationSummary]) {
          expect(text).not.toMatch(/no (confirmed hits|environment hit)/i);
          expect(text).not.toContain('part of the report could not be searched');
        }
      });

      it('still holds the dismissal for an open Proposal, and says the outcome is unknown', async () => {
        const result = await retiredRun({
          coverageGaps: [unfinishedGap],
          hasOpenProposal: async () => true,
        });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismiss).toBe(false);
        expect(result.closureSummary).toBe(
          `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit. Leaving the Investigation open: it still has a pending or executing Proposal from an earlier run.`
        );
      });

      // A give-up that retired a report whose evidence keeps a hit an earlier run recorded: the hunt
      // child reports the hit, and this run attached nothing of its own.
      it('keeps an earlier hit: writes no coverage KI, closes nothing and says nothing is unknown', async () => {
        const result = await retiredRun({ coverageGaps: [unfinishedGap], hasConfirmedHit: true });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(writeCoverageKis).not.toHaveBeenCalled();
        expect(result.coverage).toEqual({ written: [], skipped: [] });
        expect(result.dismiss).toBe(false);
        expect(result.dismissHold).toBe('none');
        expect(result.proposals).toEqual([]);
        expect(result.closureSummary).toBe(
          `Hunt for report ${reportId} did not finish, and the report keeps the confirmed hit an earlier run recorded, so this run changed nothing on the Investigation.`
        );
      });

      it.each(['retired_incomplete', 'failed'] as const)(
        'keeps an earlier hit the same way when the hunt status is %s',
        async (huntStatus) => {
          const result = await retiredRun({
            coverageGaps: [unfinishedGap],
            hasConfirmedHit: true,
            huntStatus,
          });

          expect(result.status).toBe('packaged');
          if (result.status !== 'packaged') return;
          expect(writeCoverageKis).not.toHaveBeenCalled();
          expect(result.dismiss).toBe(false);
          expect(result.closureSummary).toContain(
            'the report keeps the confirmed hit an earlier run recorded'
          );
        }
      );

      it.each(['retired_incomplete', 'failed'] as const)(
        'still reports a missing hit attachment when the hunt finished (%s)',
        async (huntStatus) => {
          const result = await retiredRun({ hasConfirmedHit: true, huntStatus });

          expect(result).toEqual({
            status: 'run_incomplete',
            reason: `No current-run SSE attachment for runId=${runId}`,
          });
        }
      );

      it('holds the dismissal when the Proposal lookup fails, and says the outcome is unknown', async () => {
        const result = await retiredRun({
          coverageGaps: [unfinishedGap],
          hasOpenProposal: async () => {
            throw new Error('search unavailable');
          },
        });

        expect(result.status).toBe('packaged');
        if (result.status !== 'packaged') return;
        expect(result.dismissHold).toBe('check_failed');
        expect(result.closureSummary).toBe(
          `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit. Leaving the Investigation open: could not verify whether it has an open Proposal.`
        );
      });
    });

    it('holds the dismissal when the Proposal lookup fails', async () => {
      const result = await retiredRun({
        hasOpenProposal: async () => {
          throw new Error('search unavailable');
        },
      });

      expect(result.status === 'packaged' && result.dismissHold).toBe('check_failed');
      expect(result.status === 'packaged' && result.dismiss).toBe(false);
      expect(result.status === 'packaged' && result.closureSummary).toContain(
        'found no confirmed hits'
      );
      expect(result.status === 'packaged' && result.closureSummary).not.toContain(
        'unknown whether'
      );
    });

    it('sends a confirmed hit through the SSE path and names the gaps', async () => {
      const result = await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'retired_incomplete',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'h1' })],
        expectedSseCount: 1,
        coordinator: { coverageGaps: gaps },
        deps: deps({ writeCoverageKis }),
      });

      expect(result.status === 'packaged' && result.dismiss).toBe(false);
      expect(result.status === 'packaged' && result.proposals.length).toBeGreaterThan(0);
      const [subjects] = writeCoverageKis.mock.calls[0];
      expect(subjects[0].investigationSummary).toContain(
        'left part of the report unsearched; the report is retired without a full search'
      );
      expect(subjects[0].investigationSummary).toContain('Not searched:');
      // The Investigation's own summary, written when its Proposals settle.
      expect(result.status === 'packaged' && result.closureSummary).toMatch(
        /Confirmed hit\..* 2 gaps left part of the report unsearched, so the report is retired without a full search\. Not searched: T9999 \(unknown technique id\), input truncated\.$/
      );
    });

    it.each(['partial', 'success'] as const)(
      'names no gap on a confirmed hit whose hunt ended %s, even if some arrive',
      async (huntStatus) => {
        const result = await runPackageReport({
          spaceId: 'default',
          reportId,
          investigationConversationId: conversationId,
          runId,
          huntStatus,
          hasConfirmedHit: true,
          attachments: [sseAttachment({ hit: true, hostName: 'h1' })],
          expectedSseCount: 1,
          coordinator: { coverageGaps: gaps },
          deps: deps({ writeCoverageKis }),
        });

        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects[0].investigationSummary).not.toContain('Not searched');
        expect(subjects[0].investigationSummary).not.toContain('retired without a full search');
        expect(result.status === 'packaged' && result.closureSummary).not.toContain('unsearched');
      }
    );

    it('does not name gaps on a successful run even if some arrive', async () => {
      await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: false,
        attachments: [],
        expectedSseCount: 0,
        coordinator: { coverageGaps: gaps },
        deps: deps({ writeCoverageKis }),
      });

      const [subjects] = writeCoverageKis.mock.calls[0];
      expect(subjects[0].threatSummary).not.toContain('Not searched');
      expect(subjects[0].investigationSummary).toContain('Nothing in this environment matched');
    });

    it.each([
      [
        'no Proposal is open',
        async () => false,
        'Closing: nothing in this environment matched the report at the confirming-index bar.',
      ],
      [
        'a Proposal is open',
        async () => true,
        'Leaving the Investigation open: it still has a pending or executing Proposal from an earlier run.',
      ],
      [
        'the Proposal lookup fails',
        async () => {
          throw new Error('search unavailable');
        },
        'Leaving the Investigation open: could not verify whether it has an open Proposal.',
      ],
    ])(
      'names no gap in the closure summary of a successful no-hit run when %s',
      async (_label, hasOpenProposal, ending) => {
        const result = await runNoHit({
          huntStatus: 'success',
          coordinator: { coverageGaps: gaps },
          depOverrides: { writeCoverageKis, hasOpenProposal },
        });

        expect(result.status === 'packaged' && result.closureSummary).toBe(
          `Hunt for report ${reportId} found no confirmed hits. ${ending}`
        );
      }
    );
  });

  describe('a run retired because the environment has no data for the technology', () => {
    const noDataGap = {
      reason: 'no_data_for_technology',
      detail: 'Siemens RUGGEDCOM APE1808. Checked: IOC Hunt found no match in any index.',
    };
    const otherGap = { reason: 'input_truncated', detail: 'only a prefix was hunted' };
    const writeCoverageKis = jest.fn(async (subjects: CoverageSubject[]) => ({
      written: subjects.map((subject) => ({ kiId: subject.kiId, subject: subject.reportId })),
      skipped: [],
    }));
    const run = (
      coverageGaps: Array<{ reason: string; detail: string }>,
      overrides: {
        huntStatus?: 'retired_incomplete' | 'partial';
        hasOpenProposal?: RunPackageReportDeps['hasOpenProposal'];
      } = {}
    ) =>
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: overrides.huntStatus ?? 'retired_incomplete',
        hasConfirmedHit: false,
        attachments: [],
        expectedSseCount: 0,
        coordinator: { coverageGaps },
        deps: deps({
          writeCoverageKis,
          ...(overrides.hasOpenProposal ? { hasOpenProposal: overrides.hasOpenProposal } : {}),
        }),
      });

    beforeEach(() => writeCoverageKis.mockClear());

    it('writes no coverage KI and returns the report-scoped subject as skipped with the reason', async () => {
      const result = await run([noDataGap]);

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(writeCoverageKis).not.toHaveBeenCalled();
      expect(result.coverage.written).toEqual([]);
      expect(result.coverage.skipped).toEqual([
        {
          kiId: expect.any(String),
          subject: expect.stringContaining(reportId),
          reason: 'no_data_for_technology',
        },
      ]);
      expect(result.dismiss).toBe(true);
      expect(result.dismissHold).toBe('none');
    });

    it('writes the coverage KI as before for the same run without the gap', async () => {
      const result = await run([otherGap]);

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(writeCoverageKis).toHaveBeenCalledTimes(1);
      expect(result.coverage.written.length).toBeGreaterThan(0);
      expect(result.coverage.skipped).toEqual([]);
    });

    it('writes nothing when other gaps accompany it', async () => {
      const result = await run([otherGap, noDataGap]);

      expect(result.status).toBe('packaged');
      expect(writeCoverageKis).not.toHaveBeenCalled();
    });

    it('still writes nothing beside nothing_searched', async () => {
      const result = await run([
        noDataGap,
        {
          reason: 'nothing_searched',
          detail: 'IOC Hunt mapped no searchable term and Behavior Hunt executed no query.',
        },
      ]);

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(writeCoverageKis).not.toHaveBeenCalled();
      expect(result.coverage.skipped.map(({ reason }) => reason)).toEqual([
        'no_data_for_technology',
      ]);
    });

    it('closes a run that also searched nothing with the plain nothing-searched line', async () => {
      const result = await run([
        noDataGap,
        {
          reason: 'nothing_searched',
          detail: 'IOC Hunt mapped no searchable term and Behavior Hunt executed no query.',
        },
      ]);

      expect(result.status === 'packaged' && result.closureSummary).toBe(
        'Hunt Watch searched nothing for this report. This is not a statement that the environment is clean.'
      );
    });

    it('leaves the closure of a run that only searched nothing as it was', async () => {
      const result = await run([{ reason: 'nothing_searched', detail: 'no query ran.' }]);

      expect(result.status === 'packaged' && result.closureSummary).toBe(
        'Hunt Watch searched nothing for this report. This is not a statement that the environment is clean.'
      );
    });

    it('is not packaged when the hunt is only partial: the report stays eligible and nothing is written', async () => {
      const result = await run([noDataGap], { huntStatus: 'partial' });

      expect(result.status).toBe('run_incomplete');
      expect(writeCoverageKis).not.toHaveBeenCalled();
    });

    it('still holds the Investigation open for an open Proposal, and writes nothing', async () => {
      const result = await run([noDataGap], { hasOpenProposal: async () => true });

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(writeCoverageKis).not.toHaveBeenCalled();
      expect(result.dismiss).toBe(false);
      expect(result.dismissHold).not.toBe('none');
      expect(result.closureSummary).toContain('Leaving the Investigation open');
    });

    it('names the gap in the closure summary of the settled run', async () => {
      const result = await run([noDataGap]);

      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') return;
      expect(result.closureSummary).toContain('no data for this technology in this environment');
      expect(result.closureSummary).toContain('retired without a full search');
    });
  });

  it('says a partial run stays eligible for a later sweep, and leaves failed as it was', async () => {
    const base = {
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      hasConfirmedHit: false,
      attachments: [],
      expectedSseCount: 0,
      deps: deps(),
    };
    const partial = await runPackageReport({ ...base, huntStatus: 'partial' });
    const failed = await runPackageReport({ ...base, huntStatus: 'failed' });

    expect(partial.status === 'run_incomplete' && partial.reason).toContain(
      'the report stays eligible for a later sweep'
    );
    expect(failed.status === 'run_incomplete' && failed.reason).not.toContain('eligible');
  });

  // Only reachable when the run said it confirmed a hit: the attachment should exist and
  // does not, so the sweep has to report itself partial rather than close the Investigation.
  it('returns run_incomplete when a confirmed hit has no current-run SSE', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [],
      expectedSseCount: 1,
      deps: deps(),
    });
    expect(result).toEqual({
      status: 'run_incomplete',
      reason: expect.stringContaining(runId),
    });
  });

  // `attach_sse`'s foreach swallows a per-item attach failure with `continue`, so a shortfall
  // leaves a non-empty but incomplete current-run state -- the gap the all-missing case above
  // cannot see. This must not package off the findings that did land; the dropped one would
  // never get a proposal or a retry.
  it('returns run_incomplete when fewer current-run SSEs are found than the hunt prepared', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
      expectedSseCount: 2,
      deps: deps(),
    });
    expect(result).toEqual({
      status: 'run_incomplete',
      reason: expect.stringContaining('1'),
    });
  });

  // An already-installed Worker that has not yet picked up the call site supplying this field (it
  // keeps its previous YAML until it is re-rendered) must not have its packaging calls start
  // erroring just because this step's schema grew a field it does not send -- that would turn a
  // staleness gap into an outage. Omitting the field has to behave exactly as it did before this
  // check existed.
  it('skips the shortfall check when expectedSseCount is omitted', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
      expectedSseCount: undefined,
      deps: deps(),
    });
    expect(result.status).toBe('packaged');
  });

  it('packages a clean run: dismiss, coverage written, no proposals', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: false,
      attachments: [sseAttachment({ hit: false })],
      expectedSseCount: 1,
      deps: deps(),
    });
    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    expect(result.dismiss).toBe(true);
    expect(result.proposals).toEqual([]);
    expect(result.expectedProposalCount).toBe(0);
    expect(result.coverage.written.length).toBeGreaterThan(0);
  });

  it('packages a hit: mints proposals, commits expected count, writes coverage', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
      expectedSseCount: 1,
      deps: deps(),
    });
    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    expect(result.dismiss).toBe(false);
    expect(result.proposals.length).toBe(1);
    expect(result.proposals[0].actionWorkflowId).toBe(isolateHost.workflowId);
    expect(result.expectedProposalCount).toBe(1);
    expect(result.mintSuppression).toBe('none');
    expect(result.converged).toEqual([]);
    // Created under the id derived from what it proposes, which is what lets a second run meet it.
    expect(result.proposals[0].proposalId).toBe(
      buildProposalId({
        spaceId: 'default',
        subjectKey: result.proposals[0].subjectKey,
        generation: 0,
      })
    );
  });

  it('mints only a recommendation when Fleet is unavailable (no host resolves as enrolled)', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
      expectedSseCount: 1,
      deps: deps({ resolveHostEnrollment: async () => ({ enrolled: false }) }),
    });
    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    expect(result.dismiss).toBe(false);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].actionWorkflowId).toBeUndefined();
    expect(result.proposals[0].title).toBe('Analyst recommendation');
    expect(result.proposals[0].comment).toContain('host-a');
  });

  it('mints kill-process and suspend-process from a rehydrated, host-scoped process selector', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
      expectedSseCount: 1,
      deps: deps({
        listRespondActions: async () => ({ ok: true, actions: [killProcess, suspendProcess] }),
        rehydrateProcessSelectors: async () => [
          {
            entityId: 'ent-abc',
            processKey: 'entity_id:ent-abc',
            hostName: 'host-a',
            processName: 'powershell.exe',
            observedAt: '2026-09-26T10:00:00.000Z',
            iocMatched: false,
          },
        ],
      }),
    });
    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    expect(result.proposals).toHaveLength(2);
    expect(result.proposals.map((p) => p.actionWorkflowId).sort()).toEqual(
      [killProcess.workflowId, suspendProcess.workflowId].sort()
    );
    for (const proposal of result.proposals) {
      expect(proposal.hostName).toBe('host-a');
      expect(proposal.actionInput?.parameters).toEqual({ entity_id: 'ent-abc' });
      expect(proposal.actionInput?.endpoint_ids).toEqual(['agent-1']);
    }
  });

  it('proposes only the host action for an implicated user, and never changes its criticality', async () => {
    const result = await runPackageReport({
      spaceId: 'default',
      reportId,
      investigationConversationId: conversationId,
      runId,
      huntStatus: 'success',
      hasConfirmedHit: true,
      expectedSseCount: 1,
      attachments: [sseAttachment({ hit: true, hostName: 'host-a', userName: 'dev-user' })],
      deps: deps({
        listRespondActions: async () => ({
          ok: true,
          actions: [isolateHost, staleSetAssetCriticality],
        }),
      }),
    });
    expect(result.status).toBe('packaged');
    if (result.status !== 'packaged') {
      return;
    }
    // The host action, then the recommendation that names the user a host action cannot reach.
    expect(result.proposals.map((p) => p.actionWorkflowId)).toEqual([
      isolateHost.workflowId,
      undefined,
    ]);
    expect(result.proposals[1].title).toBe('Analyst recommendation');
    expect(result.proposals[1].comment).toContain('Identity dev-user (user) is implicated');
    expect(result.expectedProposalCount).toBe(2);
  });

  describe('open-Proposal dismiss guard', () => {
    const cleanRun = (hasOpenProposal: RunPackageReportDeps['hasOpenProposal']) =>
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: false,
        attachments: [],
        expectedSseCount: 0,
        deps: deps({ hasOpenProposal }),
      });

    it('dismisses a clean run when no Proposal is open', async () => {
      const result = await cleanRun(async () => false);
      expect(result.status === 'packaged' && result.dismiss).toBe(true);
      expect(result.status === 'packaged' && result.dismissHold).toBe('none');
    });

    it('holds a clean run open when a Proposal is still pending or executing', async () => {
      const result = await cleanRun(async () => true);
      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') {
        return;
      }
      expect(result.dismiss).toBe(false);
      expect(result.dismissHold).toBe('open_proposal');
      // The step output must not claim a closure that did not happen.
      expect(result.closureSummary).not.toContain('Closing');
      expect(result.closureSummary).toContain('Leaving the Investigation open');
      expect(result.proposals).toEqual([]);
      expect(result.expectedProposalCount).toBe(0);
      // Coverage is still recorded: the hunt did look.
      expect(result.coverage.written.length).toBeGreaterThan(0);
    });

    it('fails closed when the open-Proposal lookup throws', async () => {
      const result = await cleanRun(async () => {
        throw new Error('boom');
      });
      expect(result.status === 'packaged' && result.dismiss).toBe(false);
      expect(result.status === 'packaged' && result.dismissHold).toBe('check_failed');
    });

    it('holds the decided clean-with-SSE dismissal too', async () => {
      const result = await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: false,
        attachments: [sseAttachment({ hit: false })],
        expectedSseCount: 1,
        deps: deps({ hasOpenProposal: async () => true }),
      });
      expect(result.status === 'packaged' && result.dismiss).toBe(false);
      expect(result.status === 'packaged' && result.dismissHold).toBe('open_proposal');
    });

    it('does not look up open Proposals for a run that is not a dismissal', async () => {
      const hasOpenProposal = jest.fn().mockResolvedValue(true);
      const result = await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'host-a' })],
        expectedSseCount: 1,
        deps: deps({ hasOpenProposal }),
      });
      expect(hasOpenProposal).not.toHaveBeenCalled();
      expect(result.status === 'packaged' && result.dismissHold).toBe('none');
    });
  });

  // Per-subject convergence, which replaces phase 1's blunt guard (an Investigation with any
  // Proposal, even a settled one, minted nothing). What decides now is whether a live Proposal
  // already holds *this* finding's subject, and it does not matter which Investigation raised it.
  describe('converging findings onto live proposals', () => {
    const hitRun = (depsOverrides: Partial<RunPackageReportDeps> = {}, attachment = {}) =>
      runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: true,
        attachments: [sseAttachment({ hit: true, hostName: 'host-a', ...attachment })],
        expectedSseCount: 1,
        deps: deps(depsOverrides),
      });

    const packaged = async (...args: Parameters<typeof hitRun>) => {
      const result = await hitRun(...args);
      if (result.status !== 'packaged') {
        throw new Error(`expected packaged, got ${result.status}`);
      }
      return result;
    };

    it('asks for each finding’s slot by its subject key and the action input it wants to run, once', async () => {
      const resolveProposalSlot = jest.fn(
        async ({ subjectKey }: WantedProposal): Promise<ProposalSlot> => ({
          kind: 'mint',
          proposalId: buildProposalId({ spaceId: 'default', subjectKey, generation: 0 }),
        })
      );

      const result = await packaged({ resolveProposalSlot });

      expect(resolveProposalSlot.mock.calls.map(([wanted]) => wanted.subjectKey)).toEqual(
        result.proposals.map((proposal) => proposal.subjectKey)
      );
      // The input is what lets the resolver tell a proposal revised to act on something else from
      // one that still covers this finding.
      expect(resolveProposalSlot.mock.calls.map(([wanted]) => wanted.actionInput)).toEqual(
        result.proposals.map((proposal) => proposal.actionInput)
      );
    });

    it('mints under the id the slot gave, not a random one', async () => {
      const result = await packaged({
        resolveProposalSlot: async () => ({
          kind: 'mint',
          proposalId: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
        }),
      });

      expect(result.proposals.map((p) => p.proposalId)).toEqual([
        '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
      ]);
    });

    it('mints nothing for a finding a live proposal already covers, and says where it went', async () => {
      const appendAlsoRaisedBy = jest.fn(async () => 'revised' as const);

      const result = await packaged({
        resolveProposalSlot: async () => ({ kind: 'converge', live: liveProposal() }),
        appendAlsoRaisedBy,
      });

      expect(result.proposals).toEqual([]);
      expect(result.converged).toEqual([
        {
          // What this run found, in its own words; the note below names the live proposal's.
          title: 'Isolate host host-a',
          proposalId: 'proposal-live',
          ownerConversationId: 'conv-other',
          outcome: 'revised',
          note: expect.stringContaining('conv-other'),
        },
      ]);
      expect(appendAlsoRaisedBy).toHaveBeenCalledWith({
        live: liveProposal(),
        investigationConversationId: conversationId,
      });
      expect(result.mintSuppression).toBe('none');
      // Not a benign dismissal: the finding is real and an analyst has yet to decide it.
      expect(result.dismiss).toBe(false);
    });

    it('converges the finding that matches and mints the one that is new', async () => {
      // The changed-finding rerun the coarse guard could not do: an Investigation that already
      // has a Proposal for one subject still gets its own for a different one.
      const live = liveProposal();
      const result = await packaged(
        {
          listRespondActions: async () => ({
            ok: true,
            actions: [isolateHost],
          }),
          resolveProposalSlot: async ({ subjectKey }) =>
            subjectKey === isolateKey
              ? { kind: 'converge', live }
              : {
                  kind: 'mint',
                  proposalId: buildProposalId({
                    spaceId: 'default',
                    subjectKey,
                    generation: 0,
                  }),
                },
        },
        { userName: 'dev-user' }
      );

      expect(result.proposals.map((p) => p.actionWorkflowId)).toEqual([undefined]);
      expect(result.converged.map((c) => c.proposalId)).toEqual([live.proposalId]);
    });

    it('says nothing, and adds nothing, when the live proposal is this Investigation’s own', async () => {
      const appendAlsoRaisedBy = jest.fn(async () => 'same_investigation' as const);

      const result = await packaged({
        resolveProposalSlot: async () => ({
          kind: 'converge',
          live: liveProposal({ conversationId }),
        }),
        appendAlsoRaisedBy,
      });

      expect(result.proposals).toEqual([]);
      expect(result.converged).toEqual([]);
      // Reported by count instead, so the run's summary does not read as a dismissal while the
      // Investigation stays open on its own pending proposal.
      expect(result.alreadyOpenCount).toBe(1);
    });

    it('writes a summary that says the finding is already open here, not that the run was dismissed', async () => {
      const writeCoverageKis = jest.fn(async (subjects: CoverageSubject[]) => ({
        written: subjects.map((s) => ({ kiId: s.kiId, subject: s.reportId })),
        skipped: [],
      }));

      await packaged({
        writeCoverageKis,
        resolveProposalSlot: async () => ({
          kind: 'converge',
          live: liveProposal({ conversationId }),
        }),
        appendAlsoRaisedBy: async () => 'same_investigation',
      });

      const summary = writeCoverageKis.mock.calls[0][0][0].investigationSummary;
      expect(summary).toContain(
        'Packaging: no new proposals, 1 already open on this Investigation'
      );
      expect(summary).not.toContain('dismissed');
    });

    it('does not count what converged onto another Investigation as already open here', async () => {
      const result = await packaged({
        resolveProposalSlot: async () => ({ kind: 'converge', live: liveProposal() }),
      });

      expect(result.converged).toHaveLength(1);
      expect(result.alreadyOpenCount).toBe(0);
    });

    it('still converges when the revision fails, and does not claim it was added', async () => {
      const result = await packaged({
        resolveProposalSlot: async () => ({ kind: 'converge', live: liveProposal() }),
        appendAlsoRaisedBy: async () => 'failed',
      });

      expect(result.proposals).toEqual([]);
      expect(result.converged[0].outcome).toBe('failed');
      expect(result.converged[0].note).not.toContain('added to it');
    });

    it('settles the Investigation only against what this run mints, never what converged', async () => {
      // 2 Proposals already on this Investigation, 1 minted now, and another finding that
      // converged onto another Investigation's: the gate's all-time count has to reach 2 + 1.
      // The converged one lives in the other Investigation's conversation, so it adds nothing.
      const result = await packaged(
        {
          listRespondActions: async () => ({
            ok: true,
            actions: [isolateHost],
          }),
          countExistingProposals: async () => 2,
          resolveProposalSlot: async ({ subjectKey }) =>
            subjectKey === isolateKey
              ? { kind: 'converge', live: liveProposal() }
              : {
                  kind: 'mint',
                  proposalId: buildProposalId({
                    spaceId: 'default',
                    subjectKey,
                    generation: 0,
                  }),
                },
        },
        { userName: 'dev-user' }
      );

      expect(result.proposals).toHaveLength(1);
      expect(result.expectedProposalCount).toBe(2 + 1);
    });

    describe('when it cannot tell what already exists', () => {
      it('fails closed when the slot lookup throws: mints nothing, converges nothing', async () => {
        const result = await packaged({
          resolveProposalSlot: async () => {
            throw new Error('proposals index unavailable');
          },
        });

        expect(result.proposals).toEqual([]);
        expect(result.converged).toEqual([]);
        expect(result.expectedProposalCount).toBe(0);
        expect(result.mintSuppression).toBe('check_failed');
        expect(result.dismiss).toBe(false);
      });

      it('fails closed when the baseline count throws, without looking up any slot', async () => {
        const resolveProposalSlot = jest.fn();

        const result = await packaged({
          countExistingProposals: async () => {
            throw new Error('proposals index unavailable');
          },
          resolveProposalSlot,
        });

        expect(result.proposals).toEqual([]);
        expect(result.mintSuppression).toBe('check_failed');
        expect(resolveProposalSlot).not.toHaveBeenCalled();
      });

      it('a lookup that fails after one finding converged still mints nothing', async () => {
        let calls = 0;
        const result = await packaged(
          {
            listRespondActions: async () => ({
              ok: true,
              actions: [isolateHost],
            }),
            resolveProposalSlot: async () => {
              calls += 1;
              if (calls === 1) {
                return { kind: 'converge', live: liveProposal() };
              }
              throw new Error('boom');
            },
          },
          { userName: 'dev-user' }
        );

        expect(result.mintSuppression).toBe('check_failed');
        expect(result.proposals).toEqual([]);
        expect(result.converged).toEqual([]);
        expect(result.alreadyOpenCount).toBe(0);
      });
    });

    it('never looks anything up on a clean run: there is nothing to propose', async () => {
      const countExistingProposals = jest.fn(async () => 1);
      const resolveProposalSlot = jest.fn();
      const result = await runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId,
        huntStatus: 'success',
        hasConfirmedHit: false,
        attachments: [sseAttachment({ hit: false })],
        expectedSseCount: 1,
        deps: deps({ countExistingProposals, resolveProposalSlot }),
      });
      expect(result.status).toBe('packaged');
      if (result.status !== 'packaged') {
        return;
      }
      expect(result.dismiss).toBe(true);
      expect(result.mintSuppression).toBe('none');
      expect(countExistingProposals).not.toHaveBeenCalled();
      expect(resolveProposalSlot).not.toHaveBeenCalled();
    });
  });

  describe('Behavior Hunt matches that nothing ties to the report', () => {
    const REVIEW_TITLE = 'Review Behavior Hunt matches';
    const MATCH_LABEL = `Create or Modify System Process: Systemd Service (${MATCH_TECHNIQUE_ID})`;

    const MATCHES_ONLY = matchRunResult('matches only');
    const CONFIRMED_PLUS_MATCH = matchRunResult('a confirmed technique plus a match on another');
    const CORROBORATED_MATCH = matchRunResult(
      'a technique confirmed by an attributed IOC Hunt hit whose behavior has only unlinked rows'
    );

    const sshMatch = (over: Parameters<typeof matchBehavior>[0] = {}) =>
      matchBehavior({
        technique_id: 'T1098.004',
        technique_name: 'Account Manipulation: SSH Authorized Keys',
        title: 'Hunt: SSH Authorized Keys (T1098.004)',
        ...over,
      });

    const withBehaviors = (
      result: HuntCoordinatorCoreResult,
      behaviors: Array<ReturnType<typeof matchBehavior>>
    ): HuntCoordinatorCoreResult =>
      result.tier2 ? { ...result, tier2: { ...result.tier2, behaviors } } : result;

    const findingsOf = (result: HuntCoordinatorCoreResult) => findingAttachments(result, reportId);

    /** Every behavior that executed, as the hunt child hands it to packaging. */
    const behaviorsOf = (result: HuntCoordinatorCoreResult): PackageReportBehavior[] =>
      (result.tier2?.behaviors ?? [])
        .filter(({ execution }) => execution?.executed)
        .map((behavior) =>
          pick(behavior, [
            'technique_id',
            'technique_name',
            'title',
            'evidence_quote',
            'confidence',
            'severity',
            'validated_esql',
            'execution',
          ])
        );

    const gapsOf = (result: HuntCoordinatorCoreResult): PackageReportCoverageGap[] =>
      (result.tier2?.incomplete ?? []).map(({ reason, detail, technique_id: techniqueId }) => ({
        reason,
        detail,
        ...(techniqueId ? { technique_id: techniqueId } : {}),
      }));

    /** The same behaviors, with each match's rows read as rows the hunt could not classify. */
    const withoutMatches = (behaviors: PackageReportBehavior[]): PackageReportBehavior[] =>
      behaviors.map((behavior) =>
        behavior.execution?.inconclusive_reason === 'unlinked_to_report'
          ? {
              ...behavior,
              execution: { ...behavior.execution, inconclusive_reason: 'rows_unclassifiable' },
            }
          : behavior
      );

    const packageRun = ({
      result,
      huntStatus = 'retired_incomplete',
      attachments,
      expectedSseCount,
      behaviors = behaviorsOf(result),
      overrides = {},
    }: {
      result: HuntCoordinatorCoreResult;
      huntStatus?: PackageReportInput['huntStatus'];
      attachments?: VersionedAttachment[];
      expectedSseCount?: number;
      behaviors?: PackageReportBehavior[];
      overrides?: Partial<RunPackageReportDeps>;
    }) => {
      const { confirmed, unconfirmed } = findingsOf(result);
      return runPackageReport({
        spaceId: 'default',
        reportId,
        investigationConversationId: conversationId,
        runId: result.run_id,
        huntStatus,
        hasConfirmedHit: result.has_confirmed_hit,
        expectedSseCount: expectedSseCount ?? confirmed.length,
        coordinator: {
          reportIntentTargets: result.report_intent_targets,
          behaviors,
          coverageGaps: gapsOf(result),
        },
        attachments: attachments ?? [...confirmed, ...unconfirmed],
        deps: deps(overrides),
      });
    };

    const packaged = async (...args: Parameters<typeof packageRun>) => {
      const result = await packageRun(...args);
      if (result.status !== 'packaged') {
        throw new Error(`expected packaged, got ${result.status}: ${result.reason}`);
      }
      return result;
    };

    const coverageWriter = () =>
      jest.fn(async (subjects: CoverageSubject[]) => ({
        written: subjects.map((subject) => ({ kiId: subject.kiId, subject: subject.reportId })),
        skipped: [],
      }));

    const reviewProposals = <T extends { title?: string }>(proposals: T[]): T[] =>
      proposals.filter(({ title }) => title === REVIEW_TITLE);

    /** A rerun where the review recommendation under `pendingKey` is still pending, and the rest mint. */
    const reviewPending = (
      pendingKey: string,
      { existing, generation }: { existing: number; generation: number }
    ): Partial<RunPackageReportDeps> => ({
      countExistingProposals: async () => existing,
      resolveProposalSlot: async ({ subjectKey }) =>
        subjectKey === pendingKey
          ? { kind: 'converge', live: liveProposal({ conversationId, title: REVIEW_TITLE }) }
          : {
              kind: 'mint',
              proposalId: buildProposalId({ spaceId: 'default', subjectKey, generation }),
            },
      appendAlsoRaisedBy: async () => 'same_investigation',
    });

    const proposalsIndexDown: Partial<RunPackageReportDeps> = {
      resolveProposalSlot: async () => {
        throw new Error('proposals index unavailable');
      },
    };

    it('stays incomplete when the confirmed findings did not attach, even though a match finding did', async () => {
      const { unconfirmed } = findingsOf(CONFIRMED_PLUS_MATCH);

      const result = await packageRun({ result: CONFIRMED_PLUS_MATCH, attachments: unconfirmed });

      expect(unconfirmed).toHaveLength(1);
      expect(result).toEqual({
        status: 'run_incomplete',
        reason: `No current-run SSE attachment for runId=${CONFIRMED_PLUS_MATCH.run_id}`,
      });
    });

    it('stays incomplete when a confirmed finding did not attach, counting confirmed findings alone', async () => {
      const { confirmed } = findingsOf(CONFIRMED_PLUS_MATCH);

      const result = await packageRun({
        result: CONFIRMED_PLUS_MATCH,
        expectedSseCount: confirmed.length + 1,
      });

      expect(result).toEqual({
        status: 'run_incomplete',
        reason: `Hunt prepared ${confirmed.length + 1} significant security event attachment(s) but only ${confirmed.length} were found for runId=${CONFIRMED_PLUS_MATCH.run_id}; the remainder failed to attach`,
      });
    });

    it('drops only the review recommendation when a Needs review finding did not attach beside a confirmed hit', async () => {
      const { confirmed } = findingsOf(CONFIRMED_PLUS_MATCH);
      const noMatch = await packaged({
        result: CONFIRMED_PLUS_MATCH,
        attachments: confirmed,
        behaviors: withoutMatches(behaviorsOf(CONFIRMED_PLUS_MATCH)),
      });

      const result = await packaged({ result: CONFIRMED_PLUS_MATCH, attachments: confirmed });

      expect(noMatch.proposals.length).toBeGreaterThan(0);
      expect(result).toEqual(noMatch);
      expect(reviewProposals(result.proposals)).toEqual([]);
      expect(result.unconfirmedMatches).toBe(0);
    });

    it('stays incomplete when a no-hit run prepared Needs review findings that did not attach', async () => {
      const result = await packageRun({
        result: MATCHES_ONLY,
        attachments: [],
      });

      expect(result).toEqual({
        status: 'run_incomplete',
        reason: `Hunt prepared 1 Needs review finding(s) but only 0 were found for runId=${MATCHES_ONLY.run_id}; the remainder failed to attach`,
      });
    });

    describe('on a run that will be retried', () => {
      it('packages a confirmed hit beside a match exactly as it packages the same run with no match', async () => {
        const { confirmed } = findingsOf(CONFIRMED_PLUS_MATCH);
        const retried = {
          result: CONFIRMED_PLUS_MATCH,
          huntStatus: 'partial',
          attachments: confirmed,
        } as const;
        const withMatch = await packaged(retried);
        const noMatch = await packaged({
          ...retried,
          behaviors: withoutMatches(behaviorsOf(CONFIRMED_PLUS_MATCH)),
        });

        expect(withMatch).toEqual(noMatch);
        expect(reviewProposals(withMatch.proposals)).toEqual([]);
        expect(withMatch.unconfirmedMatches).toBe(0);
      });

      it('reports a run with only matches as incomplete, and opens nothing for them', async () => {
        const result = await packageRun({
          result: MATCHES_ONLY,
          huntStatus: 'partial',
          attachments: [],
        });

        expect(result).toEqual({
          status: 'run_incomplete',
          reason: `Hunt did not complete (status=partial), so there is no verdict to record for runId=${MATCHES_ONLY.run_id}; the report stays eligible for a later sweep`,
        });
      });
    });

    describe('on a run that retires the report with a confirmed hit', () => {
      it('packages the confirmed hit as it would with no match, and adds one review recommendation', async () => {
        const { confirmed } = findingsOf(CONFIRMED_PLUS_MATCH);
        const hasOpenProposal = jest.fn(async () => true);
        const withMatchCoverage = coverageWriter();
        const noMatchCoverage = coverageWriter();

        const withMatch = await packaged({
          result: CONFIRMED_PLUS_MATCH,
          overrides: { writeCoverageKis: withMatchCoverage, hasOpenProposal },
        });
        const noMatch = await packaged({
          result: CONFIRMED_PLUS_MATCH,
          attachments: confirmed,
          behaviors: withoutMatches(behaviorsOf(CONFIRMED_PLUS_MATCH)),
          overrides: { writeCoverageKis: noMatchCoverage },
        });

        expect(withMatch.proposals).toEqual([
          ...noMatch.proposals,
          {
            subjectKey: expect.any(String),
            proposalId: expect.any(String),
            conversationId,
            title: REVIEW_TITLE,
            comment: expect.stringContaining(`${MATCH_LABEL}: Needs review`),
            category: 'respond',
            confidence: 'low',
          },
        ]);
        expect(withMatch.proposals.map(({ hostName }) => hostName)).not.toContain(MATCH_HOST);
        expect(withMatch.expectedProposalCount).toBe(noMatch.expectedProposalCount + 1);
        expect(withMatchCoverage.mock.calls).toEqual(noMatchCoverage.mock.calls);
        expect(withMatch.closureSummary).toBe(noMatch.closureSummary);
        expect({
          dismiss: withMatch.dismiss,
          dismissHold: withMatch.dismissHold,
          unconfirmedMatches: withMatch.unconfirmedMatches,
        }).toEqual({ dismiss: false, dismissHold: 'none', unconfirmedMatches: 1 });
        expect(hasOpenProposal).not.toHaveBeenCalled();
      });

      it('lists no technique a confirmed finding corroborated, even when its behavior has only unlinked rows', async () => {
        const otherMatch = sshMatch({
          execution: {
            executed: true,
            row_count: 3,
            hit: false,
            inconclusive_reason: 'unlinked_to_report',
          },
          unlinked_match: { hosts: ['other-match-host'] },
        });
        const corroboratedOnly = await packaged({ result: CORROBORATED_MATCH });
        const beside = await packaged({
          result: withBehaviors(CORROBORATED_MATCH, [
            ...(CORROBORATED_MATCH.tier2?.behaviors ?? []),
            otherMatch,
          ]),
        });

        expect(reviewProposals(corroboratedOnly.proposals)).toEqual([]);
        expect(corroboratedOnly.unconfirmedMatches).toBe(0);
        const [review] = reviewProposals(beside.proposals);
        expect(review.comment).toContain(
          '- Account Manipulation: SSH Authorized Keys (T1098.004): Needs review, 3 rows on other-match-host.'
        );
        expect(review.comment).not.toContain(MATCH_TECHNIQUE_ID);
        expect(beside.unconfirmedMatches).toBe(1);
      });

      it('mints its own Proposals on a rerun while the review recommendation is still pending', async () => {
        const first = await packaged({ result: CONFIRMED_PLUS_MATCH });
        const [review] = reviewProposals(first.proposals);
        const writeCoverageKis = coverageWriter();

        const rerun = await packaged({
          result: CONFIRMED_PLUS_MATCH,
          overrides: {
            writeCoverageKis,
            ...reviewPending(review.subjectKey, {
              existing: first.proposals.length,
              generation: 1,
            }),
          },
        });

        const confirmedProposals = first.proposals.filter(({ title }) => title !== REVIEW_TITLE);
        expect(confirmedProposals.length).toBeGreaterThan(0);
        expect(rerun.proposals).toEqual(
          confirmedProposals.map((proposal) => ({
            ...proposal,
            proposalId: buildProposalId({
              spaceId: 'default',
              subjectKey: proposal.subjectKey,
              generation: 1,
            }),
          }))
        );
        expect(rerun.alreadyOpenCount).toBe(1);
        expect(rerun.expectedProposalCount).toBe(
          first.proposals.length + confirmedProposals.length
        );
        const [subjects] = writeCoverageKis.mock.calls[0];
        expect(subjects[0].investigationSummary).not.toContain('already open');
      });

      it('still mints the Defend Proposals of a confirmed finding whose unlinked_match does not parse', async () => {
        const { confirmed, unconfirmed } = findingsOf(CONFIRMED_PLUS_MATCH);
        const withInvalidRows = cloneDeep(confirmed);
        withInvalidRows.forEach(({ versions }) =>
          versions.forEach(({ data }) =>
            (
              get(data, 'hunt_result.tier2.behaviors', []) as Array<Record<string, unknown>>
            ).forEach((behavior) => {
              behavior.unlinked_match = { hosts: ['h'.repeat(600)] };
            })
          )
        );
        const defendProposals = (proposals: Array<{ actionWorkflowId?: string }>) =>
          proposals.filter(({ actionWorkflowId }) => actionWorkflowId !== undefined);

        const valid = await packaged({ result: CONFIRMED_PLUS_MATCH });
        const invalid = await packaged({
          result: CONFIRMED_PLUS_MATCH,
          attachments: [...withInvalidRows, ...unconfirmed],
        });

        expect(defendProposals(invalid.proposals)).toEqual(defendProposals(valid.proposals));
        expect(invalid.proposals.map(({ actionWorkflowId }) => actionWorkflowId)).toContain(
          isolateHost.workflowId
        );
      });
    });

    it.each([
      ['a confirmed hit beside a match', CONFIRMED_PLUS_MATCH],
      ['only matches', MATCHES_ONLY],
    ])(
      'flags no match when the review recommendation of %s could not be settled',
      async (_name, result) => {
        const packagedRun = await packaged({ result, overrides: proposalsIndexDown });

        expect(packagedRun.proposals).toEqual([]);
        expect(packagedRun).toMatchObject({
          dismiss: false,
          mintSuppression: 'check_failed',
          unconfirmedMatches: 0,
        });
        expect(packagedRun.closureSummary).not.toContain('flagged for review');
      }
    );

    describe('on a run that retires the report with no confirmed hit', () => {
      const CLOSURE = `Hunt for report ${reportId} found no confirmed hits, but 1 match could not be tied to the report. Not tied to the report: ${MATCH_TECHNIQUE_ID}. Closing: the report is retired. 1 match was flagged for review in an Analyst recommendation.`;

      it('keeps the Investigation open with one review recommendation, and closes it later with the retired summary', async () => {
        const hasOpenProposal = jest.fn(async () => false);

        const result = await packaged({ result: MATCHES_ONLY, overrides: { hasOpenProposal } });

        expect(result.proposals).toEqual([
          {
            subjectKey: expect.any(String),
            proposalId: buildProposalId({
              spaceId: 'default',
              subjectKey: result.proposals[0].subjectKey,
              generation: 0,
            }),
            conversationId,
            title: REVIEW_TITLE,
            comment: expect.any(String),
            category: 'respond',
            confidence: 'low',
          },
        ]);
        expect(result).toMatchObject({
          closureSummary: CLOSURE,
          dismiss: false,
          dismissHold: 'none',
          mintSuppression: 'none',
          expectedProposalCount: 1,
          unconfirmedMatches: 1,
          proposalBullets: [`- **${REVIEW_TITLE}**: recommendation only`],
        });
        expect(hasOpenProposal).not.toHaveBeenCalled();
      });

      it('still counts the matches when the review recommendation is already open on the Investigation', async () => {
        const first = await packaged({ result: MATCHES_ONLY });
        const result = await packaged({
          result: MATCHES_ONLY,
          overrides: reviewPending(first.proposals[0].subjectKey, { existing: 1, generation: 0 }),
        });

        expect(result.proposals).toEqual([]);
        expect(result.unconfirmedMatches).toBe(1);
        expect(result.closureSummary).toBe(CLOSURE);
      });

      it('writes the same summary, and never holds for it, when an earlier Proposal is still pending', async () => {
        const hasOpenProposal = jest.fn(async () => true);

        const result = await packaged({
          result: MATCHES_ONLY,
          overrides: { hasOpenProposal, countExistingProposals: async () => 1 },
        });

        expect(result.closureSummary).toBe(CLOSURE);
        expect({
          dismiss: result.dismiss,
          dismissHold: result.dismissHold,
          expectedProposalCount: result.expectedProposalCount,
          proposals: reviewProposals(result.proposals).length,
        }).toEqual({ dismiss: false, dismissHold: 'none', expectedProposalCount: 2, proposals: 1 });
        expect(hasOpenProposal).not.toHaveBeenCalled();
      });

      it('lists each match with its row count and the hosts its finding names', async () => {
        const result = await packaged({ result: MATCHES_ONLY });

        expect(result.proposals[0].comment).toBe(
          [
            '**Action:** Analyst follow-up. No automated action is proposed.',
            '',
            '**Why**',
            "- Each query below matched rows that nothing ties to this report: it filters on no indicator the report names, and no row is on a host or user where IOC Hunt matched one. The hunt cannot tell from the rows alone whether they are this report's activity.",
            '',
            '**Matches**',
            `- ${MATCH_LABEL}: Needs review, at least 100 rows on ${MATCH_HOST}.`,
          ].join('\n')
        );
      });

      it('lists a match from its finding hosts when the finding did attach', async () => {
        const result = await packaged({ result: MATCHES_ONLY });

        const [review] = reviewProposals(result.proposals);
        expect(review.comment).toContain(
          `- ${MATCH_LABEL}: Needs review, at least 100 rows on ${MATCH_HOST}.`
        );
        expect(result.closureSummary).toBe(CLOSURE);
      });

      it('names five hosts at most, and counts the rest', async () => {
        const hosts = Array.from({ length: 7 }, (_, index) => `match-host-${index + 1}`);
        const result = await packaged({
          result: withBehaviors(MATCHES_ONLY, [matchBehavior({ unlinked_match: { hosts } })]),
        });

        expect(result.proposals[0].comment).toContain(
          `- ${MATCH_LABEL}: Needs review, at least 100 rows on match-host-1, match-host-2, match-host-3, match-host-4, match-host-5 and 2 more hosts.`
        );
        expect(result.proposals[0].comment).not.toContain('match-host-6');
      });

      it('keeps one review recommendation key for the same matches on an Investigation, apart from the Analyst recommendation', async () => {
        const matchesOnly = await packaged({ result: MATCHES_ONLY });
        const besideHit = await packaged({
          result: CONFIRMED_PLUS_MATCH,
          overrides: { resolveHostEnrollment: async () => ({ enrolled: false }) },
        });

        const keyOf = (proposals: Array<{ title?: string; subjectKey: string }>, title: string) =>
          proposals.find((proposal) => proposal.title === title)?.subjectKey;
        const reviewKey = keyOf(matchesOnly.proposals, REVIEW_TITLE);
        expect(reviewKey).toEqual(expect.any(String));
        expect(keyOf(besideHit.proposals, REVIEW_TITLE)).toBe(reviewKey);
        expect(keyOf(besideHit.proposals, 'Analyst recommendation')).toEqual(expect.any(String));
        expect(keyOf(besideHit.proposals, 'Analyst recommendation')).not.toBe(reviewKey);
      });

      it('opens its own review recommendation when a rerun matches another technique while the first is pending', async () => {
        const first = await packaged({ result: MATCHES_ONLY });
        const pending = reviewPending(first.proposals[0].subjectKey, {
          existing: 1,
          generation: 0,
        });

        const sameMatches = await packaged({ result: MATCHES_ONLY, overrides: pending });
        const otherMatches = await packaged({
          result: withBehaviors(MATCHES_ONLY, [sshMatch(), matchBehavior()]),
          overrides: pending,
        });

        expect(sameMatches.proposals).toEqual([]);
        expect(sameMatches.alreadyOpenCount).toBe(1);
        expect(otherMatches.proposals.map(({ title }) => title)).toEqual([REVIEW_TITLE]);
        expect(otherMatches.proposals[0].comment).toContain(
          'Account Manipulation: SSH Authorized Keys (T1098.004): Needs review'
        );
        expect(otherMatches.proposals[0].comment).toContain(`${MATCH_LABEL}: Needs review`);
        expect(otherMatches.expectedProposalCount).toBe(2);
      });

      it('settles onto the pending review recommendation when a rerun lists the same techniques in another order', async () => {
        const keyFor = async (behaviors: Array<ReturnType<typeof matchBehavior>>) =>
          (await packaged({ result: withBehaviors(MATCHES_ONLY, behaviors) })).proposals[0]
            .subjectKey;

        expect(await keyFor([sshMatch(), matchBehavior()])).toBe(
          await keyFor([matchBehavior(), sshMatch()])
        );
      });

      it('opens one new review recommendation on a manual rerun after the first was rejected', async () => {
        const result = await packaged({
          result: MATCHES_ONLY,
          overrides: {
            countExistingProposals: async () => 1,
            resolveProposalSlot: async ({ subjectKey }) => ({
              kind: 'mint',
              proposalId: buildProposalId({ spaceId: 'default', subjectKey, generation: 1 }),
            }),
          },
        });

        expect(result.proposals.map(({ title, proposalId }) => ({ title, proposalId }))).toEqual([
          {
            title: REVIEW_TITLE,
            proposalId: buildProposalId({
              spaceId: 'default',
              subjectKey: result.proposals[0].subjectKey,
              generation: 1,
            }),
          },
        ]);
        expect(result.expectedProposalCount).toBe(2);
      });

      it('packages a run the hunt gave up on as it did, whatever earlier runs matched', async () => {
        const hasOpenProposal = jest.fn(async () => false);
        const result = await runNoHit({
          coordinator: {
            behaviors: [],
            coverageGaps: [
              {
                reason: 'hunt_unfinished',
                detail: 'The hunt did not finish, so no result was recorded.',
              },
            ],
          },
          depOverrides: { hasOpenProposal },
        });

        expect(result).toEqual({
          status: 'packaged',
          coverage: expect.any(Object),
          proposals: [],
          converged: [],
          alreadyOpenCount: 0,
          proposalBullets: [],
          omittedProposalCount: 0,
          dismiss: true,
          dismissHold: 'none',
          closureSummary: `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit. Closing: the report is retired without a finished hunt.`,
          expectedProposalCount: 0,
          mintSuppression: 'none',
          unconfirmedMatches: 0,
        });
        expect(hasOpenProposal).toHaveBeenCalledTimes(1);
      });
    });
  });

  // The settlement barrier's arithmetic, tested directly: the baseline is every Proposal the
  // Investigation already carries, because the gate's `created_count` is its all-time total, and
  // this run adds only what it mints. A rerun that mints a new Proposal beside older ones is the
  // case it exists for.
  describe('computeExpectedProposalCount', () => {
    it("sums the pre-run baseline and this run's new proposals", () => {
      expect(
        computeExpectedProposalCount({
          mintSuppression: 'none',
          existingProposalCount: 4,
          newProposalCount: 3,
        })
      ).toBe(7);
    });

    it('is the baseline alone when this run mints nothing', () => {
      expect(
        computeExpectedProposalCount({
          mintSuppression: 'none',
          existingProposalCount: 4,
          newProposalCount: 0,
        })
      ).toBe(4);
    });

    it('is 0 when the Proposals look-up failed, regardless of baseline', () => {
      expect(
        computeExpectedProposalCount({
          mintSuppression: 'check_failed',
          existingProposalCount: 4,
          newProposalCount: 0,
        })
      ).toBe(0);
    });
  });
});
