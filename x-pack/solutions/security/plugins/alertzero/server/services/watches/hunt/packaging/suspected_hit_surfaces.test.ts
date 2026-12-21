/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pick } from 'lodash';
import type { VersionedAttachment } from '@kbn/agent-builder-common';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import type { ActionCatalogEntry, HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import {
  ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  buildSignificantSecurityEventHeadline,
  parseSignificantSecurityEventData,
  toSseViewModel,
} from '../../../../../public/agent_builder/attachment_types/significant_security_event/view_model';
import type { PackageReportBehavior } from '../../../../../common/step_types/package_report';
import { createHuntCoordinatorResultAttachmentType } from '../../../../agent_builder/attachments/hunt_coordinator_result';
import { createSignificantSecurityEventAttachmentType } from '../../../../agent_builder/attachments/significant_security_event';
import { formatToText } from '../../../../agent_builder/attachments/test_utils';
import { buildProposalId } from '../../../proposals/dedup';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';
import { buildHuntHeadline, buildHuntNarrative } from '../common/build_hunt_narrative';
import { buildImpactEntities } from '../common/build_impact_entities';
import { buildHuntInvestigationConversationId } from '../common/hunt_investigation_id';
import { MATCH_HOST, findingAttachments, matchRunResult } from '../common/match_run_shapes.fixture';
import {
  MATCH_REASON_SENTINEL,
  READ_AS_ROUTINE,
  suspectedAt,
  withValidatedMatches,
} from '../common/match_validation.fixture';
import { buildSseData, buildUnconfirmedSseData } from '../common/sse_mapper';
import { readCurrentRunState } from './read_current_run_state';
import type { RehydrateProcessSelectors } from './rehydrate_process_selectors';
import { runPackageReport } from './run_package_report';
import { selectHostActions } from './select_process_actions';
import type { CoverageSubject, ProcessSelector } from './types';

const REPORT_ID = 'rpt-suspected-1';
const SPEC = { spaceId: 'default' };
const CONVERSATION_ID = buildHuntInvestigationConversationId({ ...SPEC, reportId: REPORT_ID });
const CARD_READS_AS_CLEARED = /benign|not a hit|no confirmed hit|\bclean\b/i;
const AGENT_READS_AS_CLEARED = /benign|not a hit|no confirmed hit|\(clean\)/i;
const EXTRACTION_NUMBERS = /0\.93|93%|critical|risk_score/;

const MATCHES_ONLY = 'matches only';
const CONFIRMED_PLUS_MATCH = 'a confirmed technique plus a match on another';
/** The host the confirmed technique's rows are on, and the event that puts it there. */
const CONFIRMED_HOST = 'linked-host-1';
const CONFIRMED_EVENT = 'linked-evt-1';

const catalogEntry = (workflowId: string, parameters: boolean): ActionCatalogEntry => ({
  workflowId,
  approvalPolicy: 'autonomy-dependent',
  name: workflowId,
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      ...(parameters ? { parameters: { type: 'object' } } : {}),
    },
    required: parameters ? ['endpoint_ids', 'parameters'] : ['endpoint_ids'],
  },
});
const DEFEND_CATALOG = [
  catalogEntry(ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID, false),
  catalogEntry(ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID, true),
  catalogEntry(ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID, true),
];
const DEFEND_IDS = DEFEND_CATALOG.map(({ workflowId }) => workflowId);

const confirmedProcess: ProcessSelector = {
  processKey: 'proc-1',
  processName: 'payload-runner',
  entityId: 'entity-1',
  hostName: CONFIRMED_HOST,
  iocMatched: true,
};

/** Rehydrates the confirmed event only, the way the real rehydrator reads the refs it is handed. */
const rehydrateConfirmedEvent: RehydrateProcessSelectors = async ({ events }) =>
  events.some(({ event_id: id }) => id === CONFIRMED_EVENT) ? [confirmedProcess] : [];

const enrolled = async () => ({
  enrolled: true as const,
  agentId: 'agent-1',
  capabilities: ['isolation'],
  capabilitiesSource: 'reported' as const,
});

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

const packageRun = async (
  result: HuntCoordinatorCoreResult,
  attachments: VersionedAttachment[] = Object.values(findingAttachments(result, REPORT_ID)).flat()
) => {
  const writeCoverageKis = jest.fn(async (subjects: CoverageSubject[]) => ({
    written: subjects.map(({ kiId, reportId }) => ({ kiId, subject: reportId })),
    skipped: [],
  }));
  const rehydrateProcessSelectors = jest.fn(rehydrateConfirmedEvent);
  const output = await runPackageReport({
    ...SPEC,
    reportId: REPORT_ID,
    investigationConversationId: CONVERSATION_ID,
    runId: result.run_id,
    huntStatus: 'retired_incomplete',
    hasConfirmedHit: result.has_confirmed_hit,
    expectedSseCount: findingAttachments(result, REPORT_ID).confirmed.length,
    coordinator: {
      reportIntentTargets: result.report_intent_targets,
      behaviors: behaviorsOf(result),
      coverageGaps: (result.tier2?.incomplete ?? []).map(
        ({ reason, detail, technique_id: techniqueId }) => ({
          reason,
          detail,
          ...(techniqueId ? { technique_id: techniqueId } : {}),
        })
      ),
    },
    attachments,
    deps: {
      listRespondActions: async () => ({ ok: true, actions: DEFEND_CATALOG }),
      writeCoverageKis,
      resolveHostEnrollment: enrolled,
      rehydrateProcessSelectors,
      countExistingProposals: async () => 0,
      resolveProposalSlot: async ({ subjectKey }) => ({
        kind: 'mint',
        proposalId: buildProposalId({ ...SPEC, subjectKey, generation: 0 }),
      }),
      appendAlsoRaisedBy: async () => 'revised',
      hasOpenProposal: async () => false,
    },
  });
  if (output.status !== 'packaged') {
    throw new Error(`expected packaged, got ${output.status}: ${output.reason}`);
  }
  return {
    output,
    coverage: writeCoverageKis.mock.calls.flatMap(([subjects]) => subjects),
    rehydratedEventIds: rehydrateProcessSelectors.mock.calls.flatMap(([{ events }]) =>
      events.map(({ event_id: id }) => id)
    ),
  };
};

const defendProposals = <T extends { actionWorkflowId?: string }>(proposals: T[]): T[] =>
  proposals.filter(
    ({ actionWorkflowId }) =>
      actionWorkflowId !== undefined && DEFEND_IDS.includes(actionWorkflowId)
  );

const sseType = createSignificantSecurityEventAttachmentType();
const coordinatorType = createHuntCoordinatorResultAttachmentType();
const formatContext = agentBuilderMocks.attachments.createFormatContextMock();

const parsed = (data: unknown) => {
  const finding = parseSignificantSecurityEventData(data);
  if (!finding) {
    throw new Error('expected the finding to parse');
  }
  return finding;
};

/** Every surface a run writes, each as the text a person or the agent reads. */
const surfacesOf = async (result: HuntCoordinatorCoreResult) => {
  const confirmed = buildSseData(result, REPORT_ID, SPEC);
  const unconfirmed = buildUnconfirmedSseData(result, REPORT_ID, SPEC);
  const findings = [...(result.has_confirmed_hit ? confirmed : []), ...unconfirmed];
  const { output, coverage } = await packageRun(result);
  const review = output.proposals.filter(({ actionWorkflowId }) => actionWorkflowId === undefined);
  return {
    storedFinding: JSON.stringify(unconfirmed.map(({ data }) => data)),
    card: JSON.stringify(findings.map(({ data }) => toSseViewModel(parsed(data)))),
    unconfirmedCard: JSON.stringify(unconfirmed.map(({ data }) => toSseViewModel(parsed(data)))),
    unconfirmedAgentText: (
      await Promise.all(unconfirmed.map(({ data }) => formatToText(sseType, formatContext, data)))
    ).join('\n'),
    reviewComment: review.map(({ comment }) => comment).join('\n'),
    elsewhere: {
      agentText: (
        await Promise.all(findings.map(({ data }) => formatToText(sseType, formatContext, data)))
      ).join('\n'),
      coordinatorResultAgentText: await formatToText(coordinatorType, formatContext, {
        run_id: result.run_id,
        report_id: REPORT_ID,
        state: 'completed',
        result: { ...result, unconfirmed_sse: unconfirmed },
      }),
      cardHeadline: JSON.stringify(
        findings.map(({ data }) => buildSignificantSecurityEventHeadline(parsed(data), undefined))
      ),
      huntHeadline: buildHuntHeadline(result),
      huntNarrative: buildHuntNarrative(result),
      proposals: JSON.stringify(output.proposals.map(({ title, comment }) => ({ title, comment }))),
      packagingSummary: JSON.stringify(pick(output, ['closureSummary', 'proposalBullets'])),
      coverageKnowledgeItems: JSON.stringify(coverage),
    },
  };
};

const VALIDATIONS: Array<[string, HuntUnlinkedMatchValidation]> = [
  ['a Suspected hit', suspectedAt('high')],
  ['a match a model read as routine', READ_AS_ROUTINE],
];
const RUN_SHAPES: Array<[string, string]> = [
  ['with no confirmed hit', MATCHES_ONLY],
  ['beside a confirmed hit', CONFIRMED_PLUS_MATCH],
];
const CASES = VALIDATIONS.flatMap(([outcome, validation]) =>
  RUN_SHAPES.map(
    ([where, name]) =>
      [
        `${outcome} ${where}`,
        withValidatedMatches(matchRunResult(name), validation),
        validation,
      ] as const
  )
);

describe('what a model made of a match, on every surface a run writes', () => {
  it.each(CASES)(
    'keeps the model reason on the stored finding, and on the card only for a Suspected hit, for %s',
    async (_name, result, validation) => {
      const surfaces = await surfacesOf(result);

      expect(surfaces.storedFinding).toContain(MATCH_REASON_SENTINEL);
      expect(surfaces.card.includes(MATCH_REASON_SENTINEL)).toBe(
        validation.outcome === 'suspected'
      );
      expect(
        Object.entries(surfaces.elsewhere)
          .filter(([, text]) => text.includes(MATCH_REASON_SENTINEL))
          .map(([surface]) => surface)
      ).toEqual([]);
    }
  );

  it.each(CASES)(
    'never reads the unconfirmed finding as cleared, for %s',
    async (_name, result) => {
      const surfaces = await surfacesOf(result);

      expect({
        card: CARD_READS_AS_CLEARED.test(surfaces.unconfirmedCard),
        agentText: AGENT_READS_AS_CLEARED.test(surfaces.unconfirmedAgentText),
        reviewComment: CARD_READS_AS_CLEARED.test(surfaces.reviewComment),
      }).toEqual({ card: false, agentText: false, reviewComment: false });
    }
  );

  it.each(CASES)(
    'prints no extraction confidence or severity for the match, for %s',
    async (_name, result) => {
      const surfaces = await surfacesOf(result);

      expect({
        card: EXTRACTION_NUMBERS.test(surfaces.unconfirmedCard),
        agentText: EXTRACTION_NUMBERS.test(surfaces.unconfirmedAgentText),
        reviewComment: EXTRACTION_NUMBERS.test(surfaces.reviewComment),
      }).toEqual({ card: false, agentText: false, reviewComment: false });
    }
  );

  it.each(RUN_SHAPES)(
    'names a Suspected hit at its severity on the review line, and a Needs review match as one, %s',
    async (_where, name) => {
      const lineOf = async (validation: HuntUnlinkedMatchValidation) =>
        (await surfacesOf(withValidatedMatches(matchRunResult(name), validation))).reviewComment
          .split('\n')
          .filter((line) => line.startsWith('- Create or Modify System Process'));

      expect({
        suspected: await lineOf(suspectedAt('high')),
        needsReview: await lineOf(READ_AS_ROUTINE),
      }).toEqual({
        suspected: [
          `- Create or Modify System Process: Systemd Service (T1543.002): Suspected hit, high, 3 rows on ${MATCH_HOST}.`,
        ],
        needsReview: [
          `- Create or Modify System Process: Systemd Service (T1543.002): Needs review, 3 rows on ${MATCH_HOST}.`,
        ],
      });
    }
  );

  it.each(RUN_SHAPES)(
    'writes the same headline and package summary for a critical Suspected hit as for Needs review, %s',
    async (_where, name) => {
      const suspected = withValidatedMatches(matchRunResult(name), suspectedAt('critical'));
      const needsReview = withValidatedMatches(matchRunResult(name), READ_AS_ROUTINE);
      const [suspectedRun, needsReviewRun] = await Promise.all([
        packageRun(suspected),
        packageRun(needsReview),
      ]);
      const summaryOf = ({ output }: typeof suspectedRun) =>
        pick(output, ['closureSummary', 'proposalBullets', 'omittedProposalCount']);

      expect(suspected.tier2?.incomplete).not.toEqual(needsReview.tier2?.incomplete);
      expect(buildHuntHeadline(suspected)).toBe(buildHuntHeadline(needsReview));
      expect(summaryOf(suspectedRun)).toEqual(summaryOf(needsReviewRun));
      expect(suspectedRun.coverage).toEqual(needsReviewRun.coverage);
    }
  );
});

describe('Defend isolation beside a Suspected hit', () => {
  const beside = (validation: HuntUnlinkedMatchValidation) =>
    withValidatedMatches(matchRunResult(CONFIRMED_PLUS_MATCH), validation);

  const withSeverity =
    (severity: 'medium' | 'critical') =>
    (attachment: VersionedAttachment): VersionedAttachment => ({
      ...attachment,
      versions: attachment.versions.map((version) => ({
        ...version,
        data: { ...(version.data as object), severity },
      })),
    });

  const readState = (result: HuntCoordinatorCoreResult, attachments: VersionedAttachment[]) =>
    readCurrentRunState({
      attachments,
      reportId: REPORT_ID,
      runId: result.run_id,
      resolveHostEnrollment: enrolled,
      rehydrateProcessSelectors: rehydrateConfirmedEvent,
    });

  it('keeps a critical Suspected hit out of the run severity and the critical severity isolate rule', async () => {
    const result = beside(suspectedAt('critical'));
    const { confirmed, unconfirmed } = findingAttachments(result, REPORT_ID);
    const isolateRuleAt = async (severity: 'medium' | 'critical') => {
      const state = await readState(result, [
        ...confirmed.map(withSeverity(severity)),
        ...unconfirmed,
      ]);
      if (!state) {
        throw new Error('expected a run state');
      }
      return {
        severity: state.severity,
        hosts: state.hosts.map(({ name }) => name),
        rule: selectHostActions({
          host: state.hosts[0],
          state,
          activeProcessCount: 1,
          hostTechniqueIds: [],
        }).rule,
      };
    };

    expect(
      unconfirmed.map(({ versions }) => (versions[0].data as { severity: string }).severity)
    ).toEqual(['critical']);
    expect(await isolateRuleAt('medium')).toEqual({
      severity: 'medium',
      hosts: [CONFIRMED_HOST],
      rule: 'not_warranted',
    });
    expect(await isolateRuleAt('critical')).toEqual({
      severity: 'critical',
      hosts: [CONFIRMED_HOST],
      rule: 'critical_severity',
    });
  });

  it.each(RUN_SHAPES)(
    'leaves sse and the impact list as they are for the same run with Needs review, %s',
    (_where, name) => {
      const sseOf = (validation: HuntUnlinkedMatchValidation) =>
        buildSseData(withValidatedMatches(matchRunResult(name), validation), REPORT_ID, SPEC);
      const [suspectedFinding] = buildUnconfirmedSseData(
        withValidatedMatches(matchRunResult(name), suspectedAt('critical')),
        REPORT_ID,
        SPEC
      );

      expect(sseOf(suspectedAt('critical'))).toEqual(sseOf(READ_AS_ROUTINE));
      expect(buildImpactEntities(sseOf(suspectedAt('critical')))).toEqual(
        buildImpactEntities(sseOf(READ_AS_ROUTINE))
      );
      expect({
        severity: suspectedFinding.data.severity,
        hasConfirmedHit: suspectedFinding.data.hunt_result?.has_confirmed_hit,
      }).toEqual({ severity: 'critical', hasConfirmedHit: false });
    }
  );

  it.each(RUN_SHAPES)(
    'packages a Suspected hit the way it packages a match that needs review, %s',
    async (_where, name) => {
      const decisionOf = async (result: HuntCoordinatorCoreResult) => {
        const { output } = await packageRun(result);
        return {
          ...pick(output, [
            'status',
            'dismiss',
            'dismissHold',
            'unconfirmedMatches',
            'expectedProposalCount',
            'mintSuppression',
          ]),
          proposals: output.proposals.map((proposal) =>
            pick(proposal, ['subjectKey', 'title', 'confidence', 'actionWorkflowId', 'hostName'])
          ),
        };
      };
      const suspected = await decisionOf(
        withValidatedMatches(matchRunResult(name), suspectedAt('critical'))
      );

      expect(suspected).toEqual(
        await decisionOf(withValidatedMatches(matchRunResult(name), READ_AS_ROUTINE))
      );
      expect(suspected).toEqual(await decisionOf(matchRunResult(name)));
    }
  );

  it('opens no Defend Proposal for a Suspected hit with no confirmed hit', async () => {
    const { output } = await packageRun(
      withValidatedMatches(matchRunResult(MATCHES_ONLY), suspectedAt('critical'))
    );

    expect(defendProposals(output.proposals)).toEqual([]);
    expect(output.proposals.map(({ title, confidence }) => ({ title, confidence }))).toEqual([
      { title: 'Review Behavior Hunt matches', confidence: 'low' },
    ]);
  });

  it("mints Defend for the confirmed hit's own hosts only, beside a critical Suspected hit", async () => {
    const { output, rehydratedEventIds } = await packageRun(beside(suspectedAt('critical')));
    const defend = defendProposals(output.proposals);

    expect(defend.length).toBeGreaterThan(0);
    expect([...new Set(defend.map(({ hostName }) => hostName))]).toEqual([CONFIRMED_HOST]);
    expect(rehydratedEventIds).toEqual([CONFIRMED_EVENT]);
  });
});
