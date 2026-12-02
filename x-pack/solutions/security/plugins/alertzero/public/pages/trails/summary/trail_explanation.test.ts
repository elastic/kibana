/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID } from '@kbn/alertzero-common';
import type { Trail, TrailAlertRef, TrailNode, TrailOutcome } from '@kbn/alertzero-common';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connectLinks,
  creationTrail,
  decisionNode,
  edge,
  evidenceNode,
  forkedTrail,
  investigationNode,
  outcomeNode,
  proposalNode,
  recordedInvestigationNode,
  reviewNode,
  twoCandidateTrail,
} from '../graph/__fixtures__/trail_fixtures';
import { buildTrailExplanation } from './trail_explanation';

const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const FUTURE = '2026-12-01T12:00:00.000Z';
const PAST = '2026-11-29T12:00:00.000Z';

type ProposalDetails = Extract<TrailNode, { type: 'proposal' }>['details'];

const proposalWith = (id: string, details: Partial<ProposalDetails> = {}) =>
  proposalNode(id, {
    details: {
      proposalId: id,
      rootProposalId: id,
      proposalStatus: 'pending',
      category: 'false_positive',
      actionWorkflowId: TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID,
      expiresAt: FUTURE,
      ...details,
    },
  });

interface CandidateOptions {
  alerts?: TrailAlertRef[];
  proposal?: TrailNode;
  outcome?: TrailOutcome;
  extraNodes?: TrailNode[];
  batch?: Partial<Parameters<typeof batchNode>[0]>;
  focusAlertId?: string;
}

/** One confident false-positive group: batch, classification, decision, investigation, proposal. */
const candidateTrail = ({
  alerts = [
    alertRef('a1', 'false_positive', { confidence: 0.92 }),
    alertRef('a2', 'false_positive', { confidence: 0.95 }),
  ],
  proposal = proposalWith('prop-1'),
  outcome,
  extraNodes = [],
  batch,
  focusAlertId,
}: CandidateOptions = {}): Trail =>
  connectLinks({
    batchExecutionId: 'batch-exec-1',
    focusAlertId,
    nodes: [
      alertsNode(),
      batchNode({ details: { ...batchNode().details, confidenceFloor: 0.5 }, ...batch }),
      classificationNode(alerts),
      decisionNode('g1', alerts, {
        mode: 'mint',
        confidenceFloor: 0.5,
        proposalId: 'prop-1',
      }),
      investigationNode('inv-1'),
      proposal,
      reviewNode('review-1'),
      ...(outcome ? [outcomeNode('g1', outcome, alerts.length)] : []),
      ...extraNodes,
    ],
    edges: [
      edge('alerts', 'triaged_in', 'batch'),
      edge('batch', 'classified_as', 'class:false_positive'),
      edge('class:false_positive', 'evaluated', 'decision:g1'),
      edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
      edge('investigation:inv-1', 'opened', proposal.id),
      edge(proposal.id, 'reviewed_by', 'review:review-1'),
    ],
  });

const firstGroup = (trail: Trail, now = NOW) => buildTrailExplanation(trail, now).groups[0];

describe('buildTrailExplanation', () => {
  describe('what a group means', () => {
    it('reads a pending proposal as awaiting a decision, with its expiry and what it would do', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: 0.92, contributingFactors: ['a', 'b'] }),
        alertRef('a2', 'false_positive', { confidence: 0.95, contributingFactors: ['a', 'b'] }),
      ];

      const group = firstGroup(candidateTrail({ alerts }));

      expect(group.meaning.kind).toBe('awaiting_decision');
      expect(group.meaning.expiresAt).toBe(FUTURE);
      expect(group.proposal).toEqual({
        proposalStatus: 'pending',
        category: 'false_positive',
        expiresAt: FUTURE,
        action: 'close_alerts_as_false_positive',
        alertCount: 2,
      });
      expect(group.confidenceMin).toBe(0.92);
      expect(group.confidenceMax).toBe(0.95);
      expect(group.floor).toBe(0.5);
      expect(group.confidencesDiffer).toBe(true);
      expect(group.reasons).toEqual(['a', 'b']);
      expect(group.verdict).toBe('false_positive');
      expect(group.alertCount).toBe(2);
    });

    it('says the confidences differ when the alerts of a group have different ones', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: 0.9 }),
        alertRef('a2', 'false_positive', { confidence: 0.95 }),
      ];

      expect(firstGroup(candidateTrail({ alerts })).confidencesDiffer).toBe(true);
    });

    it('does not say the confidences differ when they are the same', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: 0.9 }),
        alertRef('a2', 'false_positive', { confidence: 0.9 }),
      ];

      expect(firstGroup(candidateTrail({ alerts })).confidencesDiffer).toBe(false);
    });

    it('compares only the confidences that exist, so one missing is no difference', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: 0.9 }),
        alertRef('a2', 'false_positive'),
      ];

      expect(firstGroup(candidateTrail({ alerts })).confidencesDiffer).toBe(false);
    });

    it('reads a confidence under the floor as below the floor, with no proposal', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.4 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, {
            outcome: 'below_floor',
            confidenceFloor: 0.5,
            confidenceMin: 0.4,
          }),
          investigationNode('inv-1'),
          outcomeNode('g1', 'no_action'),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
          edge('investigation:inv-1', 'resulted_in', 'outcome:g1'),
        ],
      });

      const group = firstGroup(trail);

      expect(group.meaning.kind).toBe('below_floor');
      expect(group.proposal).toBeUndefined();
      expect(group.confidenceMin).toBe(0.4);
      expect(group.floor).toBe(0.5);
    });

    it('reads a true positive as not a false positive, even though its outcome is no action', () => {
      const groups = buildTrailExplanation(forkedTrail(), NOW).groups;

      expect(groups.find(({ groupId }) => groupId === 'tp')?.meaning.kind).toBe(
        'not_a_false_positive'
      );
    });

    it.each<TrailOutcome>([
      'closed_as_false_positive',
      'dismissed',
      'rejected',
      'expired',
      'action_failed',
      'no_action',
      'triage_failed',
    ])('reads the %s outcome node as that outcome', (outcome) => {
      const group = firstGroup(candidateTrail({ outcome }));

      expect(group.meaning.kind).toBe(outcome);
    });

    it('reads each decided group of a trail by its own outcome', () => {
      const kinds = buildTrailExplanation(twoCandidateTrail(), NOW).groups.map(
        ({ meaning }) => meaning.kind
      );

      expect(kinds).toEqual(['closed_as_false_positive', 'dismissed']);
    });

    it('reads a pending proposal past its expiry as expired but undecided, never as awaiting', () => {
      const trail = candidateTrail({ proposal: proposalWith('prop-1', { expiresAt: PAST }) });

      const { meaning } = firstGroup(trail);

      expect(meaning.kind).toBe('awaiting_expired');
      expect(meaning.expiresAt).toBe(PAST);
    });

    it('reads a proposal not created yet as pending creation', () => {
      const trail = candidateTrail({
        proposal: proposalNode('prop-1', {
          status: 'pending_creation',
          details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
        }),
      });

      const group = firstGroup(trail);

      expect(group.meaning.kind).toBe('proposal_pending_creation');
    });

    it('shows no proposal block for a proposal that is only tagged on the alerts', () => {
      const trail = candidateTrail({
        proposal: proposalNode('prop-1', {
          status: 'pending_creation',
          details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
        }),
      });

      const group = firstGroup(trail);

      expect(group.proposal).toBeUndefined();
      expect(group.unavailable).toEqual([]);
    });

    it('shows an outcome this UI does not know as it is, and an unknown action as unknown', () => {
      const trail = candidateTrail({
        outcome: 'something_new' as TrailOutcome,
        proposal: proposalWith('prop-1', { actionWorkflowId: 'system-other' }),
      });

      const group = firstGroup(trail);

      expect(group.meaning.kind).toBe('something_new');
      expect(group.proposal?.action).toBe('unknown');
    });

    it('reads a proposal with no action id as an unknown action', () => {
      const trail = candidateTrail({
        proposal: proposalWith('prop-1', { actionWorkflowId: undefined }),
      });

      expect(firstGroup(trail).proposal?.action).toBe('unknown');
    });

    it.each(['executing', 'superseded'])(
      'reads a %s proposal, which has no outcome node, by its own kind',
      (proposalStatus) => {
        const trail = candidateTrail({ proposal: proposalWith('prop-1', { proposalStatus }) });

        const group = firstGroup(trail);

        expect(group.meaning).toEqual({ kind: proposalStatus });
        expect(group.proposal?.proposalStatus).toBe(proposalStatus);
      }
    );

    it('shows a proposal status it does not know as it is', () => {
      const trail = candidateTrail({
        proposal: proposalWith('prop-1', { proposalStatus: 'something_new' }),
      });

      expect(firstGroup(trail).meaning.kind).toBe('something_new');
    });

    it('counts the alerts of other runs on the proposal and of the groups that share it', () => {
      const trail = candidateTrail({
        proposal: proposalWith('prop-1', { otherAlertCount: 3 }),
      });

      expect(firstGroup(trail).proposal?.alertCount).toBe(5);
    });

    it.each([
      ['missing', undefined],
      ['not a number', NaN],
    ])(
      'counts a decision whose alert count is %s as no alerts, never as NaN',
      (_label, alertCount) => {
        const trail = candidateTrail();
        const broken: Trail = {
          ...trail,
          nodes: trail.nodes.map((node) =>
            node.type === 'triage_decision'
              ? { ...node, details: { ...node.details, alertCount: alertCount as number } }
              : node
          ),
        };

        expect(firstGroup(broken).proposal?.alertCount).toBe(0);
      }
    );

    it('counts a proposal whose other alert count is not a number as holding no other alerts', () => {
      const trail = candidateTrail({
        proposal: proposalWith('prop-1', { otherAlertCount: NaN }),
      });

      expect(firstGroup(trail).proposal?.alertCount).toBe(2);
    });

    it('reads a group with no verdict as triage failed, from its outcome node alone', () => {
      const trail: Trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [batchNode(), outcomeNode('nv', 'triage_failed', 2)],
        edges: [edge('batch', 'resulted_in', 'outcome:nv')],
      });

      const [group] = buildTrailExplanation(trail, NOW).groups;

      expect(group).toMatchObject({
        groupId: 'nv',
        verdict: 'no_verdict',
        alertCount: 2,
        alerts: [],
        meaning: { kind: 'triage_failed' },
      });
    });
  });

  describe('a proposal shared by several groups', () => {
    interface SharedGroup {
      key: string;
      alerts: TrailAlertRef[];
      outcome?: Extract<TrailNode, { type: 'triage_decision' }>['details']['outcome'];
    }

    /** Groups that all carry the tag of one proposal `P`, on one Investigation. */
    const sharedProposalTrail = (groups: SharedGroup[], proposal: TrailNode): Trail =>
      connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(groups.flatMap(({ alerts }) => alerts)),
          ...groups.map(({ key, alerts, outcome }) =>
            decisionNode(key, alerts, {
              mode: 'join',
              proposalId: 'P',
              ...(outcome ? { outcome } : {}),
            })
          ),
          investigationNode('inv-1'),
          proposal,
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          ...groups.flatMap(({ key }) => [
            edge('class:false_positive', 'evaluated', `decision:${key}`),
            edge(`decision:${key}`, 'recorded_in', 'investigation:inv-1'),
          ]),
          edge('investigation:inv-1', 'opened', proposal.id),
        ],
      });

    const makeAlerts = (prefix: string, count: number): TrailAlertRef[] =>
      Array.from({ length: count }, (_, index) =>
        alertRef(`${prefix}${index}`, 'false_positive', { confidence: 0.9 })
      );

    it('counts the alerts of every candidate group that joined the proposal, for each of them', () => {
      const trail = sharedProposalTrail(
        [
          { key: 'g-two', alerts: makeAlerts('a', 2) },
          { key: 'g-three', alerts: makeAlerts('b', 3) },
        ],
        proposalWith('P')
      );

      const { groups } = buildTrailExplanation(trail, NOW);

      expect(groups.map(({ groupId }) => groupId)).toEqual(['g-two', 'g-three']);
      expect(groups.map(({ proposal }) => proposal?.alertCount)).toEqual([5, 5]);
    });

    it('does not look the proposal up for a below-floor group that carries its tag', () => {
      const trail = sharedProposalTrail(
        [
          { key: 'g-below', alerts: makeAlerts('a', 2), outcome: 'below_floor' },
          { key: 'g-candidate', alerts: makeAlerts('b', 3) },
        ],
        proposalWith('P')
      );

      const { groups } = buildTrailExplanation(trail, NOW);
      const below = groups.find(({ groupId }) => groupId === 'g-below');
      const candidate = groups.find(({ groupId }) => groupId === 'g-candidate');

      expect(below?.meaning.kind).toBe('below_floor');
      expect(below?.proposal).toBeUndefined();
      expect(candidate?.proposal?.alertCount).toBe(3);
    });

    it('keeps the proposal of a not-a-false-positive group out of its lists, and out of the count', () => {
      const trail = sharedProposalTrail(
        [
          { key: 'g-tp', alerts: makeAlerts('a', 2), outcome: 'not_a_false_positive' },
          { key: 'g-candidate', alerts: makeAlerts('b', 3) },
        ],
        proposalNode('P', {
          status: 'unavailable',
          unavailableReason: 'proposals_unreadable',
          details: { proposalId: 'P', rootProposalId: 'P' },
        })
      );

      const { groups } = buildTrailExplanation(trail, NOW);
      const notFalsePositive = groups.find(({ groupId }) => groupId === 'g-tp');
      const candidate = groups.find(({ groupId }) => groupId === 'g-candidate');

      expect(notFalsePositive?.meaning.kind).toBe('not_a_false_positive');
      expect(notFalsePositive?.unavailable).toEqual([]);
      expect(notFalsePositive?.notRecorded).toEqual([]);
      expect(candidate?.unavailable.map(({ nodeId }) => nodeId)).toEqual(['proposal:P']);
    });
  });

  describe('focus and order', () => {
    it('lists the groups in graph order, none focused, when no group lists the focus alert', () => {
      const { groups } = buildTrailExplanation(forkedTrail('unlisted'), NOW);

      expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-candidate', 'fp-below', 'tp']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([false, false, false]);
    });

    it('puts the group of the focus alert first and marks it', () => {
      const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW);

      expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-below', 'fp-candidate', 'tp']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([true, false, false]);
    });

    describe('with a pinned alert', () => {
      it('lists the group of the pinned alert first, over the server focus alert', () => {
        const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW, { pinnedAlertId: 'a4' });

        expect(groups.map(({ groupId }) => groupId)).toEqual(['tp', 'fp-candidate', 'fp-below']);
        expect(groups.map(({ isFocus }) => isFocus)).toEqual([true, false, false]);
      });

      it('lists the pinned alert first when the trail has no server focus alert', () => {
        const { groups } = buildTrailExplanation(forkedTrail(), NOW, { pinnedAlertId: 'a3' });

        expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-below', 'fp-candidate', 'tp']);
      });

      it('takes the rationale of the pinned alert, not of the server focus alert', () => {
        const alerts = [
          alertRef('a1', 'false_positive', { rationale: 'first', isFocus: true }),
          alertRef('a2', 'false_positive', { rationale: 'second' }),
        ];
        const trail = candidateTrail({ alerts, focusAlertId: 'a1' });

        const group = buildTrailExplanation(trail, NOW, { pinnedAlertId: 'a2' }).groups[0];

        expect(group.rationale).toBe('second');
        expect(group.rationaleAlertId).toBe('a2');
      });

      it('ignores a pinned alert that no group lists and keeps the server focus alert', () => {
        const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW, {
          pinnedAlertId: 'unlisted',
        });

        expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-below', 'fp-candidate', 'tp']);
        expect(groups.map(({ isFocus }) => isFocus)).toEqual([true, false, false]);
      });

      it('is the same as no option when there is no pinned alert', () => {
        const trail = forkedTrail('a3');

        expect(buildTrailExplanation(trail, NOW, {})).toEqual(buildTrailExplanation(trail, NOW));
        expect(buildTrailExplanation(trail, NOW, { pinnedAlertId: undefined })).toEqual(
          buildTrailExplanation(trail, NOW)
        );
      });

      it('does not change the trail it reads', () => {
        const trail = forkedTrail('a3');
        const before = JSON.stringify(trail);

        buildTrailExplanation(trail, NOW, { pinnedAlertId: 'a4' });

        expect(JSON.stringify(trail)).toBe(before);
      });
    });
  });

  describe('a trail opened from a proposal', () => {
    it('lists the group of that proposal first, and marks nothing as the focus', () => {
      const { groups } = buildTrailExplanation(twoCandidateTrail('a1'), NOW, {
        proposalId: 'prop-2',
      });

      expect(groups.map(({ groupId }) => groupId)).toEqual(['cand-2', 'cand-1']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([false, false]);
    });

    it('puts it before the group of the server focus alert, which is only a lookup key', () => {
      const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW, { proposalId: 'prop-1' });

      expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-candidate', 'fp-below', 'tp']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([false, false, false]);
    });

    it('highlights no alert: the rationale is the first alert, not the focus alert', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { rationale: 'first' }),
        alertRef('a2', 'false_positive', { rationale: 'second', isFocus: true }),
      ];
      const trail = candidateTrail({ alerts, focusAlertId: 'a2' });
      expect(buildTrailExplanation(trail, NOW).groups[0].rationaleAlertId).toBe('a2');

      const group = buildTrailExplanation(trail, NOW, { proposalId: 'prop-1' }).groups[0];

      expect(group.rationale).toBe('first');
      expect(group.rationaleAlertId).toBe('a1');
      expect(group.isFocus).toBe(false);
    });

    it('keeps the graph order, with nothing focused, for a proposal no group names', () => {
      const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW, { proposalId: 'ghost' });

      expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-candidate', 'fp-below', 'tp']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([false, false, false]);
    });

    it('does not match a group below the floor that carries a stale proposal tag', () => {
      const trail = forkedTrail();
      const tagged: Trail = {
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.type === 'triage_decision' && node.details.groupId === 'fp-below'
            ? { ...node, details: { ...node.details, proposalId: 'prop-stale' } }
            : node
        ),
      };

      const { groups } = buildTrailExplanation(tagged, NOW, { proposalId: 'prop-stale' });

      expect(groups.map(({ groupId }) => groupId)).toEqual(['fp-candidate', 'fp-below', 'tp']);
    });

    it('lets a pinned alert win: its group is first, as without a proposal', () => {
      const { groups } = buildTrailExplanation(forkedTrail('a3'), NOW, {
        pinnedAlertId: 'a4',
        proposalId: 'prop-1',
      });

      expect(groups.map(({ groupId }) => groupId)).toEqual(['tp', 'fp-candidate', 'fp-below']);
      expect(groups.map(({ isFocus }) => isFocus)).toEqual([true, false, false]);
    });

    it('is the same as no option without a proposal, and does not change the trail', () => {
      const trail = forkedTrail('a3');
      const before = JSON.stringify(trail);

      expect(buildTrailExplanation(trail, NOW, { proposalId: undefined })).toEqual(
        buildTrailExplanation(trail, NOW)
      );
      buildTrailExplanation(trail, NOW, { proposalId: 'prop-1' });
      expect(JSON.stringify(trail)).toBe(before);
    });
  });

  describe('missing data', () => {
    it('omits the confidence and the reasons for alerts that have none, without throwing', () => {
      const alerts = [alertRef('a1', 'false_positive'), alertRef('a2', 'false_positive')];

      const group = firstGroup(candidateTrail({ alerts }));

      expect(group.confidenceMin).toBeUndefined();
      expect(group.confidenceMax).toBeUndefined();
      expect(group.reasons).toEqual([]);
      expect(group.rationale).toBeUndefined();
      expect(group.confidencesDiffer).toBe(false);
    });

    // A server of another version can send a shape the types do not allow. The trail is rebuilt
    // through JSON, which is untyped, so the test needs no cast to `any` or `unknown`.
    type JsonValue = string | number | boolean | null | undefined | object;
    const reshaped = (
      trail: Trail,
      replacer: (key: string, value: JsonValue) => JsonValue
    ): Trail => JSON.parse(JSON.stringify(trail, replacer));

    it.each([
      ['not an array', 'x'],
      ['absent', undefined],
    ])('reads the alerts of a decision that are %s as an empty list', (_label, replacement) => {
      const trail = reshaped(candidateTrail(), (key, value) =>
        key === 'alerts' && Array.isArray(value) ? replacement : value
      );

      const group = firstGroup(trail);

      expect(group.alerts).toEqual([]);
      expect(group.reasons).toEqual([]);
      expect(group.confidenceMin).toBeUndefined();
      expect(group.rationale).toBeUndefined();
    });

    it.each([
      ['not an array', 'x'],
      ['null', null],
    ])('reads contributing factors that are %s as none', (_label, replacement) => {
      const trail = reshaped(candidateTrail(), (key, value) =>
        key === 'contributingFactors' ? replacement : value
      );

      expect(firstGroup(trail).reasons).toEqual([]);
    });

    it('ignores a confidence that is not a number, and uses the others', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: NaN }),
        alertRef('a2', 'false_positive', { confidence: 0.95 }),
      ];

      const group = firstGroup(candidateTrail({ alerts }));

      expect(group.confidenceMin).toBe(0.95);
      expect(group.confidenceMax).toBe(0.95);
      expect(group.confidencesDiffer).toBe(false);
    });

    it('has no confidence when every confidence is not a number', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { confidence: NaN }),
        alertRef('a2', 'false_positive', { confidence: NaN }),
      ];

      const group = firstGroup(candidateTrail({ alerts }));

      expect(group.confidenceMin).toBeUndefined();
      expect(group.confidenceMax).toBeUndefined();
    });

    it('keeps the two most frequent contributing factors, most frequent first', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { contributingFactors: ['x', 'y'] }),
        alertRef('a2', 'false_positive', { contributingFactors: ['y', 'z'] }),
        alertRef('a3', 'false_positive', { contributingFactors: ['y', 'x'] }),
      ];

      expect(firstGroup(candidateTrail({ alerts })).reasons).toEqual(['y', 'x']);
    });

    it('takes the rationale of the focus alert, else of the first alert', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { rationale: 'first' }),
        alertRef('a2', 'false_positive', { rationale: 'second', isFocus: true }),
      ];

      expect(firstGroup(candidateTrail({ alerts })).rationale).toBe('second');
      expect(
        firstGroup(candidateTrail({ alerts: alerts.map((a) => ({ ...a, isFocus: false })) }))
          .rationale
      ).toBe('first');
    });

    it('names the alert the rationale belongs to, and none when there is no rationale', () => {
      const alerts = [
        alertRef('a1', 'false_positive', { rationale: 'first' }),
        alertRef('a2', 'false_positive', { rationale: 'second', isFocus: true }),
      ];

      expect(firstGroup(candidateTrail({ alerts })).rationaleAlertId).toBe('a2');
      expect(
        firstGroup(candidateTrail({ alerts: alerts.map((a) => ({ ...a, isFocus: false })) }))
          .rationaleAlertId
      ).toBe('a1');
      expect(
        firstGroup(
          candidateTrail({
            alerts: [alertRef('a1', 'false_positive'), alertRef('a2', 'false_positive')],
          })
        ).rationaleAlertId
      ).toBeUndefined();
    });

    it('lists an unavailable proposal and investigation, and makes no claim about the proposal', () => {
      const unavailableInvestigation: TrailNode = {
        ...investigationNode('inv-1'),
        status: 'unavailable',
        unavailableReason: 'investigation_not_found',
      };
      const unavailableProposal: TrailNode = {
        ...proposalNode('prop-1', {
          status: 'unavailable',
          unavailableReason: 'proposals_unreadable',
          details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
        }),
      };
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint', proposalId: 'prop-1' }),
          unavailableInvestigation,
          unavailableProposal,
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
          edge('investigation:inv-1', 'opened', 'proposal:prop-1'),
        ],
      });

      const group = firstGroup(trail);

      expect(group.meaning).toEqual({ kind: 'unavailable', reason: 'proposals_unreadable' });
      expect(group.proposal).toBeUndefined();
      expect(group.investigation).toBeUndefined();
      expect(group.unavailable).toEqual([
        { nodeId: 'investigation:inv-1', hop: 'investigation', reason: 'investigation_not_found' },
        { nodeId: 'proposal:prop-1', hop: 'proposal', reason: 'proposals_unreadable' },
      ]);
      expect(group.notRecorded).toEqual([]);
    });

    it('carries the raw value of an unrecognized proposal status into the meaning and the list', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint', proposalId: 'prop-1' }),
          investigationNode('inv-1'),
          proposalNode('prop-1', {
            status: 'unavailable',
            unavailableReason: 'unrecognized_proposal_status',
            unavailableDetail: 'foo',
            details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
          }),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
          edge('investigation:inv-1', 'opened', 'proposal:prop-1'),
        ],
      });

      const group = firstGroup(trail);

      expect(group.meaning).toEqual({
        kind: 'unavailable',
        reason: 'unrecognized_proposal_status',
        detail: 'foo',
      });
      expect(group.unavailable).toEqual([
        {
          nodeId: 'proposal:prop-1',
          hop: 'proposal',
          reason: 'unrecognized_proposal_status',
          detail: 'foo',
        },
      ]);
    });

    it('finds the unavailable proposal of a candidate that has none recorded', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint' }),
          investigationNode('inv-1'),
          {
            ...proposalNode('none', {
              id: 'proposal:none:g1',
              status: 'unavailable',
              unavailableReason: 'no_proposal_recorded',
              details: { proposalId: '', rootProposalId: '' },
            }),
          },
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
          edge('investigation:inv-1', 'opened', 'proposal:none:g1'),
        ],
      });

      const group = firstGroup(trail);

      expect(group.meaning).toEqual({ kind: 'unavailable', reason: 'no_proposal_recorded' });
      expect(group.unavailable).toEqual([]);
      expect(group.notRecorded).toEqual([
        { nodeId: 'proposal:none:g1', hop: 'proposal', reason: 'no_proposal_recorded' },
      ]);
    });

    it('lists an unavailable review of the proposal without changing what the group means', () => {
      const trail = candidateTrail();
      const unavailableTrail: Trail = {
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.type === 'review'
            ? { ...node, status: 'unavailable', unavailableReason: 'review_not_found' }
            : node
        ),
      };

      const group = firstGroup(unavailableTrail);

      expect(group.meaning.kind).toBe('awaiting_decision');
      expect(group.unavailable).toEqual([
        { nodeId: 'review:review-1', hop: 'review', reason: 'review_not_found' },
      ]);
    });

    it('splits what was never recorded from what could not be read', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const unavailableNode = (node: TrailNode, unavailableReason: string): TrailNode => ({
        ...node,
        status: 'unavailable',
        unavailableReason,
      });
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint' }),
          unavailableNode(investigationNode('none:g1'), 'no_investigation_recorded'),
          unavailableNode(
            proposalNode('none', {
              id: 'proposal:none:g1',
              details: { proposalId: '', rootProposalId: '' },
            }),
            'no_proposal_recorded'
          ),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:none:g1'),
          edge('investigation:none:g1', 'opened', 'proposal:none:g1'),
        ],
      });

      const group = firstGroup(trail);

      expect(group.unavailable).toEqual([]);
      expect(group.notRecorded).toEqual([
        {
          nodeId: 'investigation:none:g1',
          hop: 'investigation',
          reason: 'no_investigation_recorded',
        },
        { nodeId: 'proposal:none:g1', hop: 'proposal', reason: 'no_proposal_recorded' },
      ]);
    });

    it('keeps an Investigation that could not be read apart from one that was not recorded', () => {
      const trail = candidateTrail();
      const mixed: Trail = {
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.type === 'investigation'
            ? { ...node, status: 'unavailable', unavailableReason: 'investigation_unreadable' }
            : node
        ),
      };

      const group = firstGroup(mixed);

      expect(group.unavailable.map(({ reason }) => reason)).toEqual(['investigation_unreadable']);
      expect(group.notRecorded).toEqual([]);
    });
  });

  describe('the run', () => {
    it('reads the state from the batch node', () => {
      const stateOf = (status: TrailNode['status']) =>
        buildTrailExplanation(candidateTrail({ batch: { status } }), NOW).state;

      expect(stateOf('in_progress')).toBe('in_progress');
      expect(stateOf('failed')).toBe('failed');
      expect(stateOf('completed')).toBe('ready');
      expect(stateOf('skipped')).toBe('skipped');
      expect(stateOf('unavailable')).toBe('unavailable');
    });

    it('reads a trail with no batch node as ready', () => {
      const trail = candidateTrail();

      expect(
        buildTrailExplanation(
          { ...trail, nodes: trail.nodes.filter(({ type }) => type !== 'triage_batch') },
          NOW
        ).state
      ).toBe('ready');
    });

    it.each([['pending_creation'], ['a_status_from_the_future']])(
      'reads a batch with the status %s as unavailable, with the raw status when it has no reason',
      (status) => {
        const trail = candidateTrail({ batch: { status: status as TrailNode['status'] } });

        const explanation = buildTrailExplanation(trail, NOW);

        expect(explanation.state).toBe('unavailable');
        expect(explanation.unavailable).toEqual({
          reason: 'unrecognized_execution_status',
          detail: status,
        });
      }
    );

    it('keeps the reason of a batch with an unknown status that has one', () => {
      const trail = candidateTrail({
        batch: {
          status: 'a_status_from_the_future' as TrailNode['status'],
          unavailableReason: 'unrecognized_execution_status',
          unavailableDetail: 'weird',
        },
      });

      expect(buildTrailExplanation(trail, NOW).unavailable).toEqual({
        reason: 'unrecognized_execution_status',
        detail: 'weird',
      });
    });

    it('copies the rule, floor, autonomy, start, duration and earlier attempts', () => {
      const trail = candidateTrail({
        batch: { timestamp: '2026-11-30T10:00:00.000Z' },
        extraNodes: [],
      });
      const withAttempts: Trail = {
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.type === 'alerts'
            ? { ...node, details: { ...node.details, earlierAttempts: 2 } }
            : node
        ),
      };

      const explanation = buildTrailExplanation(withAttempts, NOW);

      expect(explanation).toMatchObject({
        ruleName: 'Suspicious Login',
        floor: 0.5,
        autonomy: 'auto',
        durationMs: 65_000,
        startedAt: '2026-11-30T10:00:00.000Z',
        earlierAttempts: 2,
      });
    });

    it('reads a batch that could not be read as unavailable, with its own reason and value', () => {
      const trail = candidateTrail({
        batch: {
          status: 'unavailable',
          unavailableReason: 'unrecognized_execution_status',
          unavailableDetail: 'weird',
        },
      });

      const explanation = buildTrailExplanation(trail, NOW);

      expect(explanation.state).toBe('unavailable');
      expect(explanation.unavailable).toEqual({
        reason: 'unrecognized_execution_status',
        detail: 'weird',
      });
    });

    it('falls back to an unknown reason for a batch that has none', () => {
      const trail = candidateTrail({ batch: { status: 'unavailable' } });

      expect(buildTrailExplanation(trail, NOW).unavailable).toEqual({ reason: 'unknown' });
    });

    it('reads a skipped batch as skipped, with no reason of its own', () => {
      const explanation = buildTrailExplanation(
        candidateTrail({ batch: { status: 'skipped' } }),
        NOW
      );

      expect(explanation.state).toBe('skipped');
      expect(explanation.unavailable).toBeUndefined();
    });

    it('carries no batch reason for a run that is readable', () => {
      expect(buildTrailExplanation(candidateTrail(), NOW).unavailable).toBeUndefined();
    });

    it('reads a group of a run in progress that has no proposal yet as in progress', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode({ status: 'in_progress' }),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint', proposalId: 'prop-1' }),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
        ],
      });

      const explanation = buildTrailExplanation(trail, NOW);

      expect(explanation.state).toBe('in_progress');
      expect(explanation.groups[0].meaning.kind).toBe('in_progress');
    });
  });

  describe('links between nodes', () => {
    it('copies the mode from the decision', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const joined = connectLinks({
        ...candidateTrail({ alerts }),
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'join', proposalId: 'prop-1' }),
          investigationNode('inv-1'),
          proposalWith('prop-1'),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
          edge('investigation:inv-1', 'opened', 'proposal:prop-1'),
        ],
      });

      expect(firstGroup(joined).mode).toBe('join');
      expect(firstGroup(candidateTrail()).mode).toBe('mint');
    });

    it('finds the investigation through the recorded_in link, not by parsing ids', () => {
      const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
      const trail = connectLinks({
        batchExecutionId: 'batch-exec-1',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('g1', alerts, { mode: 'mint' }),
          { ...investigationNode('conv-xyz'), id: 'node-without-the-conversation-id' },
          investigationNode('conv-other'),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:g1'),
          edge('decision:g1', 'recorded_in', 'node-without-the-conversation-id'),
        ],
      });

      expect(firstGroup(trail).investigation).toEqual({
        nodeId: 'node-without-the-conversation-id',
        conversationId: 'conv-xyz',
        status: 'open',
      });
    });

    it('shares one investigation between the groups that record into it', () => {
      const { groups } = buildTrailExplanation(forkedTrail(), NOW);

      expect(groups.map(({ investigation }) => investigation?.nodeId)).toEqual([
        'investigation:inv-1',
        'investigation:inv-1',
        'investigation:inv-2',
      ]);
    });

    it('reads a trail with a creator run like one without', () => {
      const { groups } = buildTrailExplanation(creationTrail(), NOW);

      expect(groups).toHaveLength(1);
      expect(groups[0].proposal?.proposalStatus).toBe('pending');
    });
  });

  describe('the evidence', () => {
    const withEvidence = (node: TrailNode): Trail =>
      candidateTrail({
        extraNodes: [node],
      });

    it('reads the evidence from the evidence node', () => {
      const node = evidenceNode();

      expect(buildTrailExplanation(withEvidence(node), NOW).evidence).toEqual({
        status: 'ok',
        details: node.details,
      });
    });

    it('has no evidence when the trail has no evidence node', () => {
      const explanation = buildTrailExplanation(candidateTrail(), NOW);

      expect(explanation.evidence).toBeUndefined();
    });

    it('reads an unavailable node as unavailable, with its reason and detail', () => {
      const node = evidenceNode({
        status: 'unavailable',
        unavailableReason: 'evidence_unreadable',
        unavailableDetail: 'forbidden',
        details: { alerts: [], alertCount: 0 },
      });

      expect(buildTrailExplanation(withEvidence(node), NOW).evidence).toEqual({
        status: 'unavailable',
        reason: 'evidence_unreadable',
        detail: 'forbidden',
      });
    });

    it('reads an unavailable node with no reason as unavailable with an unknown reason', () => {
      const node = evidenceNode({ status: 'unavailable', details: { alerts: [], alertCount: 0 } });

      expect(buildTrailExplanation(withEvidence(node), NOW).evidence).toEqual({
        status: 'unavailable',
        reason: 'unknown',
        detail: undefined,
      });
    });

    it('does not trust a completed node whose details are not an object', () => {
      // A server of another shape: the type says details is an object, the wire may not.
      const node = { ...evidenceNode(), details: null as never };

      expect(buildTrailExplanation(withEvidence(node), NOW).evidence?.status).toBe('unavailable');
    });

    it('gives every group the ids of its own alerts to pick from the node', () => {
      const { groups } = buildTrailExplanation(forkedTrail(), NOW);

      expect(groups.map(({ evidenceAlertIds }) => evidenceAlertIds)).toEqual([
        ['a1', 'a2'],
        ['a3'],
        ['a4'],
      ]);
    });

    it('gives a group of alerts with no verdict no alert ids', () => {
      const trail = candidateTrail({
        extraNodes: [outcomeNode('nv', 'triage_failed', 2)],
      });
      const group = buildTrailExplanation(trail, NOW).groups.find(
        ({ groupId }) => groupId === 'nv'
      );

      expect(group?.evidenceAlertIds).toEqual([]);
    });

    it('does not change the groups, with or without the evidence node', () => {
      const without = buildTrailExplanation(candidateTrail(), NOW);
      const withNode = buildTrailExplanation(withEvidence(evidenceNode()), NOW);

      expect(withNode.groups).toEqual(without.groups);
      expect(withNode.state).toBe(without.state);
    });
  });

  describe('what the investigation recorded', () => {
    const withInvestigation = (node: TrailNode): Trail => {
      const trail = candidateTrail();
      return { ...trail, nodes: trail.nodes.map((n) => (n.id === node.id ? node : n)) };
    };
    const investigationOf = (node: TrailNode) =>
      buildTrailExplanation(withInvestigation(node), NOW).groups[0].investigation;

    it('reads the summary, the update time and the counts from the node', () => {
      expect(investigationOf(recordedInvestigationNode('inv-1'))).toStrictEqual({
        nodeId: 'investigation:inv-1',
        conversationId: 'inv-1',
        status: 'open',
        summary: recordedInvestigationNode('inv-1').details.summary,
        updatedAt: '2026-11-30T15:29:39.384Z',
        entityCount: 2,
        eventCount: 4,
      });
    });

    it('leaves out what the node does not have: absent fields stay absent', () => {
      const investigation = investigationOf(investigationNode('inv-1'));

      expect(investigation).toStrictEqual({
        nodeId: 'investigation:inv-1',
        conversationId: 'inv-1',
        status: 'open',
      });
      expect(Object.keys(investigation ?? {})).not.toContain('summary');
      expect(Object.keys(investigation ?? {})).not.toContain('eventCount');
    });

    it('carries the reason the details could not be read, with the summary that was', () => {
      const investigation = investigationOf(
        investigationNode('inv-1', {
          summary: 'Stored.',
          detailsUnavailableReason: 'investigation_details_unreadable',
        })
      );

      expect(investigation).toStrictEqual({
        nodeId: 'investigation:inv-1',
        conversationId: 'inv-1',
        status: 'open',
        summary: 'Stored.',
        detailsUnavailableReason: 'investigation_details_unreadable',
      });
    });

    it('reads the counts of the node, zero included', () => {
      const investigation = investigationOf(
        investigationNode('inv-1', { entities: [], activity: { eventCount: 0, events: [] } })
      );

      expect(investigation).toMatchObject({ entityCount: 0, eventCount: 0 });
    });

    it('reads fields of another shape as absent', () => {
      const investigation = investigationOf(
        investigationNode('inv-1', {
          summary: 42 as never,
          updatedAt: {} as never,
          entities: 'x' as never,
          activity: { eventCount: 'many' as never, events: [] },
        })
      );

      expect(investigation).toStrictEqual({
        nodeId: 'investigation:inv-1',
        conversationId: 'inv-1',
        status: 'open',
      });
    });

    it('has none for an unavailable investigation, which has nothing recorded', () => {
      const node = recordedInvestigationNode(
        'inv-1',
        {},
        { status: 'unavailable', unavailableReason: 'investigation_unreadable' }
      );

      expect(investigationOf(node)).toBeUndefined();
    });

    it('does not change the hops that could not be read: a failed details read is not a failed hop', () => {
      const node = investigationNode('inv-1', {
        summary: 'Stored.',
        detailsUnavailableReason: 'investigation_details_unreadable',
      });
      const group = buildTrailExplanation(withInvestigation(node), NOW).groups[0];

      expect(group.unavailable).toEqual([]);
      expect(group.notRecorded).toEqual([]);
    });
  });
});
