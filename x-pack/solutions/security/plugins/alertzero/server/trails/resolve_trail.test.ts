/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailNode, TrailResolution } from '@kbn/alertzero-common';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import { ProposalLookupTruncatedError } from '@kbn/proposals-plugin/server';
import { ExecutionStatus } from '@kbn/workflows';
import {
  alertDoc,
  conversationRecord,
  createFakeTrailDeps,
  proposalRecord,
} from './__fixtures__/fake_trail_deps';
import type { FakeDepsOptions } from './__fixtures__/fake_trail_deps';
import {
  COVERAGE_CREATION_EXECUTION_ID,
  CREATION_EXECUTION_ID,
  CREATION_INVESTIGATION_ID,
  CREATION_PROPOSAL_ID,
  CREATION_REVIEW_EXECUTION_ID,
  alertCreationExecution,
  alertReviewExecution,
  coverageCreationExecution,
  coverageReviewExecution,
} from './__fixtures__/proposal_creation_fixtures';
import { resolveTrail } from './resolve_trail';

const MINTED_TAGS = ['az:false_positive', 'az:proposal:p1', 'az:triage_investigation:conv-1'];

const classifyOutput = {
  verdicts: [
    {
      alert_id: 'a1',
      classification: 'false_positive',
      confidence_score: 0.9,
      rationale: 'rationale a1',
      contributing_factors: ['known tool'],
    },
    { alert_id: 'a2', classification: 'false_positive', confidence_score: 0.95 },
  ],
  missing_alert_ids: [],
  false_positive_count: 2,
  true_positive_count: 0,
  inconclusive_count: 0,
};

/** Two confident false positives that minted proposal `p1`; its review is waiting for a human. */
const mintedScenario = (overrides: FakeDepsOptions = {}): FakeDepsOptions => ({
  executions: [
    {
      id: 'batch-1',
      inputs: {
        rule_name: 'Suspicious PowerShell Download',
        rule_id: 'rule-1',
        confidence_floor: 0.85,
        autonomy: 'supervised',
        alert_ids: ['a1', 'a2'],
      },
      classifyOutput,
    },
    {
      id: 'review-1',
      workflowId: 'system-create-proposal',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    },
  ],
  alerts: [
    alertDoc('a1', { tags: MINTED_TAGS }),
    alertDoc('a2', { tags: MINTED_TAGS, severity: 'low' }),
  ],
  conversations: [
    conversationRecord('conv-1', {
      title: 'Closure proposal investigation',
      metadata: { status: 'open', workflow_execution_ids: ['batch-1'] },
    }),
  ],
  proposals: [proposalRecord()],
  ...overrides,
});

const trailOf = (resolution: TrailResolution): Trail => {
  if (resolution.kind !== 'trail') {
    throw new Error(`Expected a trail, got unavailable (${resolution.reason})`);
  }
  return resolution.trail;
};

type NodeOf<T extends TrailNode['type']> = Extract<TrailNode, { type: T }>;

const onlyNode = <T extends TrailNode['type']>(trail: Trail, type: T): NodeOf<T> => {
  const nodes = trail.nodes.filter((node): node is NodeOf<T> => node.type === type);
  expect(nodes).toHaveLength(1);
  return nodes[0];
};

describe('resolveTrail', () => {
  it('builds a trail from the execution, step output, alerts, investigations, proposals and reviews', async () => {
    const { deps } = createFakeTrailDeps(mintedScenario());

    const trail = trailOf(
      await resolveTrail({ batchExecutionId: 'batch-1', focusAlertId: 'a1' }, deps)
    );

    expect(trail.batchExecutionId).toBe('batch-1');
    expect(trail.focusAlertId).toBe('a1');
    expect(trail.nodes.map(({ type }) => type)).toEqual([
      'detection_rule',
      'alerts',
      'connector',
      'triage_batch',
      'connector',
      'classification',
      'connector',
      'triage_decision',
      'connector',
      'investigation',
      'connector',
      'proposal',
      'connector',
      'review',
      'connector',
    ]);
    expect(onlyNode(trail, 'detection_rule').details).toEqual({
      ruleId: 'rule-1',
      ruleName: 'Suspicious PowerShell Download',
      alertCount: 2,
    });
    const alertsNode = onlyNode(trail, 'alerts');
    expect(alertsNode.details).toEqual(
      expect.objectContaining({
        ruleName: 'Suspicious PowerShell Download',
        ruleId: 'rule-1',
        alertCount: 2,
        severities: { high: 1, low: 1 },
      })
    );
    expect(onlyNode(trail, 'triage_batch').details).toEqual(
      expect.objectContaining({
        executionId: 'batch-1',
        confidenceFloor: 0.85,
        autonomy: 'supervised',
      })
    );
    // Own, not joined: the Investigation lists the batch execution.
    expect(onlyNode(trail, 'triage_decision').details).toEqual(
      expect.objectContaining({
        outcome: 'proposal_candidate',
        mode: 'mint',
        confidenceFloor: 0.85,
      })
    );
    expect(onlyNode(trail, 'investigation')).toEqual(
      expect.objectContaining({
        status: 'completed',
        details: expect.objectContaining({ conversationId: 'conv-1', investigationStatus: 'open' }),
      })
    );
    expect(onlyNode(trail, 'proposal')).toEqual(
      expect.objectContaining({
        status: 'in_progress',
        details: expect.objectContaining({
          proposalId: 'p1',
          revision: 1,
          proposalStatus: 'pending',
        }),
      })
    );
    expect(onlyNode(trail, 'review').status).toBe('in_progress');
    // The proposal awaits a decision: the trail ends at the review run, with no outcome node.
    expect(trail.nodes.some(({ type }) => type === 'outcome')).toBe(false);
    // Verdicts of the step output reach the alert refs.
    const classification = onlyNode(trail, 'classification');
    expect(classification.details.alerts[0]).toEqual(
      expect.objectContaining({
        id: 'a1',
        confidence: 0.9,
        rationale: 'rationale a1',
        contributingFactors: ['known tool'],
        isFocus: true,
      })
    );
  });

  it('reads each hop once, with the user request, for the distinct ids', async () => {
    const fake = createFakeTrailDeps(mintedScenario());

    await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps);

    expect(fake.conversations.bulkGet).toHaveBeenCalledTimes(1);
    expect(fake.conversations.bulkGet).toHaveBeenCalledWith(['conv-1']);
    expect(fake.getLatestRevisions).toHaveBeenCalledTimes(1);
    expect(fake.getLatestRevisions).toHaveBeenCalledWith(['p1'], 'default');
    expect(fake.management.getStepOutputs).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'system-security-floor-alert-triage-batch',
        stepId: 'classify_alerts',
        workflowExecutionIds: ['batch-1'],
      }),
      'default',
      fake.deps.request
    );
    expect(fake.management.getWorkflowExecution).toHaveBeenCalledWith(
      'review-1',
      'default',
      fake.deps.request
    );
  });

  it('batch execution null → unavailable not_found', async () => {
    const fake = createFakeTrailDeps(mintedScenario({ executions: [] }));

    expect(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    expect(fake.esClient.search).not.toHaveBeenCalled();
  });

  it('an execution of another workflow (a review run) is not a batch → unavailable not_found', async () => {
    const fake = createFakeTrailDeps(mintedScenario());

    expect(await resolveTrail({ batchExecutionId: 'review-1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    // No inputs, step output or alert is read for it.
    expect(fake.management.getExecutionInputs).not.toHaveBeenCalled();
    expect(fake.management.getStepOutputs).not.toHaveBeenCalled();
    expect(fake.esClient.search).not.toHaveBeenCalled();
  });

  it('batch execution read that is forbidden → unavailable forbidden; other errors propagate', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    fake.management.getWorkflowExecution.mockRejectedValueOnce(
      Object.assign(new Error('nope'), { statusCode: 403 })
    );
    expect(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'forbidden',
    });

    fake.management.getWorkflowExecution.mockRejectedValueOnce(new Error('boom'));
    await expect(resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).rejects.toThrow('boom');
  });

  it('falls back to inputs.alert_ids when the classify_alerts output is absent', async () => {
    const scenario = mintedScenario();
    const [batch, review] = scenario.executions ?? [];
    const fake = createFakeTrailDeps({
      ...scenario,
      executions: [{ ...batch, classifyOutput: undefined }, review],
    });

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'alerts').details.alertCount).toBe(2);
    // No verdict was read, and none is invented: the alerts fall back to their tags.
    expect(onlyNode(trail, 'classification').details.alerts[0].confidence).toBeUndefined();
  });

  it('leaves the floor undefined when the inputs cannot be read, so no floor number is printed', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    fake.management.getExecutionInputs.mockRejectedValue(new Error('forbidden'));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'triage_batch').details.confidenceFloor).toBeUndefined();
    expect(onlyNode(trail, 'alerts').details.alertCount).toBe(2);
  });

  it('a conversation read that throws becomes an unavailable investigation node and the trail still has a proposal node', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    fake.conversations.bulkGet.mockRejectedValue(new Error('403 forbidden'));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'investigation')).toEqual(
      expect.objectContaining({
        status: 'unavailable',
        unavailableReason: 'investigation_unreadable',
      })
    );
    expect(onlyNode(trail, 'proposal')).toBeDefined();
    expect(onlyNode(trail, 'review')).toBeDefined();
    expect(trail.nodes.some(({ type }) => type === 'outcome')).toBe(false);
  });

  it('an Investigation absent from the bulk read is unavailable, not a guess', async () => {
    const fake = createFakeTrailDeps(mintedScenario({ conversations: [] }));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'investigation')).toEqual(
      expect.objectContaining({
        status: 'unavailable',
        unavailableReason: 'investigation_not_found',
      })
    );
  });

  describe('which batch minted the proposal, from the Investigation workflow_execution_ids', () => {
    const modeFor = async (workflowExecutionIds?: MetadataFieldValue): Promise<unknown> => {
      const fake = createFakeTrailDeps(
        mintedScenario({
          conversations: [
            conversationRecord('conv-1', {
              metadata:
                workflowExecutionIds === undefined
                  ? {}
                  : { workflow_execution_ids: workflowExecutionIds },
            }),
          ],
        })
      );
      const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));
      return onlyNode(trail, 'triage_decision').details.mode;
    };

    it.each<[string, MetadataFieldValue | undefined]>([
      ['absent', undefined],
      ['an empty list', []],
      ['a malformed value (a number)', 7],
      ['a list with a non-string item', ['batch-1', 3] as string[]],
      ['a lone string naming this batch', 'batch-1'],
      ['a list naming this batch', ['batch-0', 'batch-1']],
    ])(
      '%s is not evidence of a join: the proposal counts as this batch own',
      async (_name, ids) => {
        expect(await modeFor(ids)).toBe('mint');
      }
    );

    it.each<[string, MetadataFieldValue]>([
      ['a lone string naming another batch', 'batch-0'],
      ['a list that does not name this batch', ['batch-0']],
    ])('%s is evidence of a join', async (_name, ids) => {
      expect(await modeFor(ids)).toBe('join');
    });
  });

  it('proposal lookup truncated marks proposals unavailable', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    fake.getLatestRevisions.mockRejectedValue(new ProposalLookupTruncatedError('too many'));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'proposal')).toEqual(
      expect.objectContaining({ status: 'unavailable', unavailableReason: 'proposals_truncated' })
    );
    expect(onlyNode(trail, 'investigation').status).toBe('completed');
  });

  it('any other proposal lookup error marks proposals unavailable too', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    fake.getLatestRevisions.mockRejectedValue(new Error('security_exception'));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'proposal')).toEqual(
      expect.objectContaining({ status: 'unavailable', unavailableReason: 'proposals_unreadable' })
    );
  });

  it('review execution null marks the review node unavailable', async () => {
    const scenario = mintedScenario();
    const fake = createFakeTrailDeps({
      ...scenario,
      executions: scenario.executions?.filter(({ id }) => id !== 'review-1'),
    });

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'review')).toEqual(
      expect.objectContaining({ status: 'unavailable', unavailableReason: 'review_not_found' })
    );
    expect(onlyNode(trail, 'proposal').status).toBe('in_progress');
  });

  it('a review execution read that throws marks the review node unavailable', async () => {
    const fake = createFakeTrailDeps(mintedScenario());
    const batchExecution = await fake.deps.management.getWorkflowExecution(
      'batch-1',
      'default',
      fake.deps.request
    );
    fake.management.getWorkflowExecution
      .mockResolvedValueOnce(batchExecution)
      .mockRejectedValueOnce(new Error('forbidden'));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'review')).toEqual(
      expect.objectContaining({ status: 'unavailable', unavailableReason: 'review_unreadable' })
    );
    expect(trail.nodes.some(({ type }) => type === 'outcome')).toBe(false);
  });

  it('a proposal id with no record yields pending_creation', async () => {
    const fake = createFakeTrailDeps(mintedScenario({ proposals: [] }));

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(onlyNode(trail, 'proposal').status).toBe('pending_creation');
    expect(trail.nodes.some(({ type }) => type === 'outcome')).toBe(false);
    // No review is read for a proposal that does not exist yet.
    expect(trail.nodes.some(({ type }) => type === 'review')).toBe(false);
  });

  it('a proposal without a review execution id has no review node', async () => {
    const fake = createFakeTrailDeps(
      mintedScenario({ proposals: [proposalRecord({ workflowExecutionId: undefined })] })
    );

    const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

    expect(trail.nodes.some(({ type }) => type === 'review')).toBe(false);
    // The proposal still awaits a decision, so the trail ends at the proposal.
    expect(trail.nodes.some(({ type }) => type === 'outcome')).toBe(false);
  });

  it('shows the earlier attempts the caller found, beyond what the tags reveal', async () => {
    const fake = createFakeTrailDeps(mintedScenario());

    const trail = trailOf(
      await resolveTrail(
        { batchExecutionId: 'batch-1', focusAlertId: 'a1', earlierAttempts: 2 },
        fake.deps
      )
    );

    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBe(2);
  });

  it('shows no earlier attempts when there are none', async () => {
    const fake = createFakeTrailDeps(mintedScenario());

    const trail = trailOf(
      await resolveTrail({ batchExecutionId: 'batch-1', focusAlertId: 'a1' }, fake.deps)
    );

    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBeUndefined();
  });

  describe('the run that created the proposal', () => {
    const REAL_BATCH_ID = 'aaf43342-2152-4c72-a95f-7e184a453ca3';
    const REAL_TAGS = [
      'az:false_positive',
      `az:proposal:${CREATION_PROPOSAL_ID}`,
      `az:triage_investigation:${CREATION_INVESTIGATION_ID}`,
    ];

    /** The alert trail of live proposal 9d6c3c5f…: its review run is a child of the creator run. */
    const realScenario = (overrides: FakeDepsOptions = {}): FakeDepsOptions => ({
      executions: [
        {
          id: REAL_BATCH_ID,
          inputs: { rule_name: 'gcp processes', rule_id: 'rule-1', alert_ids: ['alert-id-1'] },
          classifyOutput: {
            verdicts: [
              { alert_id: 'alert-id-1', classification: 'false_positive', confidence_score: 0.9 },
            ],
            missing_alert_ids: [],
            false_positive_count: 1,
            true_positive_count: 0,
            inconclusive_count: 0,
          },
        },
        alertReviewExecution(),
        alertCreationExecution(),
      ],
      alerts: [alertDoc('alert-id-1', { tags: REAL_TAGS })],
      conversations: [
        conversationRecord(CREATION_INVESTIGATION_ID, {
          metadata: { status: 'open', workflow_execution_ids: [REAL_BATCH_ID] },
        }),
      ],
      proposals: [
        proposalRecord({
          id: CREATION_PROPOSAL_ID,
          rootProposalId: CREATION_PROPOSAL_ID,
          conversationId: CREATION_INVESTIGATION_ID,
          workflowExecutionId: CREATION_REVIEW_EXECUTION_ID,
          status: 'pending',
          actionInput: { alertIds: ['alert-id-1'] },
        }),
      ],
      ...overrides,
    });

    const resolveReal = async (fake: ReturnType<typeof createFakeTrailDeps>): Promise<Trail> =>
      trailOf(await resolveTrail({ batchExecutionId: REAL_BATCH_ID }, fake.deps));

    it('draws the creator run of a real alert proposal before it, next to the Investigation', async () => {
      const fake = createFakeTrailDeps(realScenario());

      const trail = await resolveReal(fake);

      const steps = trail.nodes.filter(({ type }) => type !== 'connector').map(({ type }) => type);
      expect(steps).toEqual([
        'detection_rule',
        'alerts',
        'triage_batch',
        'classification',
        'triage_decision',
        'investigation',
        'proposal_creation',
        'proposal',
        'review',
      ]);
      expect(onlyNode(trail, 'proposal_creation')).toEqual({
        id: `creation:${CREATION_EXECUTION_ID}`,
        type: 'proposal_creation',
        status: 'completed',
        title: 'Proposal creation',
        timestamp: '2026-11-22T10:23:09.757Z',
        details: {
          executionId: CREATION_EXECUTION_ID,
          workflowId: 'system-create-alertzero-proposal',
          executionStatus: 'completed',
          triggeredBy: 'workflow-step',
          durationMs: 67514052,
        },
      });
      // The main flow is unchanged: Investigation -> proposal -> review, and the review is the run
      // the proposal itself points at.
      expect(onlyNode(trail, 'review').details).toEqual({
        executionId: CREATION_REVIEW_EXECUTION_ID,
        executionStatus: 'completed',
        workflowId: 'system-create-proposal',
      });
      const links = trail.nodes.flatMap((node) =>
        node.type === 'connector' ? [node.details.linkKind] : []
      );
      expect(links).toEqual([
        'raised',
        'triaged_in',
        'classified_as',
        'evaluated',
        'recorded_in',
        'opened',
        'created',
        'reviewed_by',
      ]);
    });

    it('reads the creator runs in one request-scoped call, and not at all for a trail without one', async () => {
      const fake = createFakeTrailDeps(realScenario());

      await resolveReal(fake);

      expect(fake.management.getExecutionsByIds).toHaveBeenCalledTimes(1);
      expect(fake.management.getExecutionsByIds).toHaveBeenCalledWith(
        [CREATION_EXECUTION_ID],
        'default',
        fake.deps.request
      );
      const without = createFakeTrailDeps(mintedScenario());
      await resolveTrail({ batchExecutionId: 'batch-1' }, without.deps);
      expect(without.management.getExecutionsByIds).not.toHaveBeenCalled();
    });

    it('draws a creator that is still waiting for its child as in progress (real coverage worker shapes)', async () => {
      const fake = createFakeTrailDeps(
        realScenario({
          executions: [
            ...(realScenario().executions ?? []).filter(
              ({ id }) => id !== CREATION_REVIEW_EXECUTION_ID && id !== CREATION_EXECUTION_ID
            ),
            { ...coverageReviewExecution(), id: CREATION_REVIEW_EXECUTION_ID },
            { ...coverageCreationExecution() },
          ],
        })
      );

      const trail = await resolveReal(fake);

      expect(onlyNode(trail, 'proposal_creation')).toMatchObject({
        id: `creation:${COVERAGE_CREATION_EXECUTION_ID}`,
        status: 'in_progress',
        details: { executionStatus: 'waiting_for_child', durationMs: undefined },
      });
      expect(onlyNode(trail, 'review').status).toBe('in_progress');
    });

    it.each([
      ['a review run with no parent', { spaceId: 'default', inputs: {} }],
      [
        'a review run whose parent is another workflow',
        {
          parentWorkflowId: 'system-security-floor-alert-triage-review',
          parentWorkflowExecutionId: CREATION_EXECUTION_ID,
        },
      ],
      [
        'a review run whose parent execution id is not a string',
        { parentWorkflowId: 'system-create-alertzero-proposal', parentWorkflowExecutionId: 12 },
      ],
    ])('%s has no creator node and no creator read, and no error', async (_name, context) => {
      const review = { ...alertReviewExecution(), context };
      const fake = createFakeTrailDeps(
        realScenario({
          executions: [
            ...(realScenario().executions ?? []).filter(
              ({ id }) => id !== CREATION_REVIEW_EXECUTION_ID
            ),
            review,
          ],
        })
      );

      const trail = await resolveReal(fake);

      expect(trail.nodes.some(({ type }) => type === 'proposal_creation')).toBe(false);
      expect(fake.management.getExecutionsByIds).not.toHaveBeenCalled();
      expect(onlyNode(trail, 'review').status).toBe('completed');
    });

    it('an unavailable review run gives no creator read', async () => {
      const fake = createFakeTrailDeps(
        realScenario({
          executions: (realScenario().executions ?? []).filter(
            ({ id }) => id !== CREATION_REVIEW_EXECUTION_ID
          ),
        })
      );

      const trail = await resolveReal(fake);

      expect(onlyNode(trail, 'review').unavailableReason).toBe('review_not_found');
      expect(trail.nodes.some(({ type }) => type === 'proposal_creation')).toBe(false);
      expect(fake.management.getExecutionsByIds).not.toHaveBeenCalled();
    });

    it('a creator run that is not found is drawn as an unavailable node and the trail is intact', async () => {
      const fake = createFakeTrailDeps(
        realScenario({
          executions: (realScenario().executions ?? []).filter(
            ({ id }) => id !== CREATION_EXECUTION_ID
          ),
        })
      );

      const trail = await resolveReal(fake);

      expect(onlyNode(trail, 'proposal_creation')).toMatchObject({
        id: `creation:${CREATION_EXECUTION_ID}`,
        status: 'unavailable',
        unavailableReason: 'creation_not_found',
        details: { executionId: CREATION_EXECUTION_ID },
      });
      expect(onlyNode(trail, 'proposal').status).toBe('in_progress');
      expect(onlyNode(trail, 'review').status).toBe('completed');
    });

    it.each([
      ['a failed read', new Error('es is down')],
      ['a forbidden read', Object.assign(new Error('Forbidden'), { statusCode: 403 })],
    ])('%s makes the creator unreadable and never fails the trail', async (_name, error) => {
      const fake = createFakeTrailDeps(realScenario());
      fake.management.getExecutionsByIds.mockRejectedValue(error);

      const trail = await resolveReal(fake);

      expect(onlyNode(trail, 'proposal_creation')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'creation_unreadable',
      });
      expect(onlyNode(trail, 'review').status).toBe('completed');
    });

    describe('two proposals', () => {
      const TWO_TAGS = [
        'az:false_positive',
        'az:proposal:p1',
        'az:proposal:p2',
        'az:triage_investigation:conv-1',
      ];
      const reviewRun = (id: string, creatorId: string) => ({
        id,
        status: ExecutionStatus.WAITING_FOR_INPUT,
        context: {
          parentWorkflowId: 'system-create-alertzero-proposal',
          parentWorkflowExecutionId: creatorId,
        },
      });
      const creatorRun = (id: string) => ({
        id,
        workflowId: 'system-create-alertzero-proposal',
        status: ExecutionStatus.COMPLETED,
        triggeredBy: 'workflow-step',
      });
      const twoProposals = (creatorOfP2: string): FakeDepsOptions => ({
        executions: [
          { id: 'batch-1', inputs: { alert_ids: ['a1', 'a2'] }, classifyOutput },
          reviewRun('review-1', 'creator-1'),
          reviewRun('review-2', creatorOfP2),
          creatorRun('creator-1'),
          creatorRun('creator-2'),
        ],
        alerts: [
          alertDoc('a1', { tags: [...TWO_TAGS.slice(0, 2), TWO_TAGS[3]] }),
          alertDoc('a2', { tags: [TWO_TAGS[0], TWO_TAGS[2], TWO_TAGS[3]] }),
        ],
        conversations: [
          conversationRecord('conv-1', {
            metadata: { status: 'open', workflow_execution_ids: ['batch-1'] },
          }),
        ],
        proposals: [
          proposalRecord({ actionInput: { alertIds: ['a1'] } }),
          proposalRecord({
            id: 'p2',
            rootProposalId: 'p2',
            workflowExecutionId: 'review-2',
            actionInput: { alertIds: ['a2'] },
          }),
        ],
      });

      it('with one creator run: one node, one created connector per proposal, one read of it', async () => {
        const fake = createFakeTrailDeps(twoProposals('creator-1'));

        const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

        expect(trail.nodes.filter(({ type }) => type === 'proposal_creation')).toHaveLength(1);
        expect(
          trail.nodes.filter(
            (node) => node.type === 'connector' && node.details.linkKind === 'created'
          )
        ).toHaveLength(2);
        expect(fake.management.getExecutionsByIds).toHaveBeenCalledTimes(1);
        expect(fake.management.getExecutionsByIds).toHaveBeenCalledWith(
          ['creator-1'],
          'default',
          fake.deps.request
        );
      });

      it('with different creator runs: a node each, still one read for both', async () => {
        const fake = createFakeTrailDeps(twoProposals('creator-2'));

        const trail = trailOf(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps));

        expect(
          trail.nodes.flatMap((node) => (node.type === 'proposal_creation' ? [node.id] : []))
        ).toEqual(['creation:creator-1', 'creation:creator-2']);
        expect(fake.management.getExecutionsByIds).toHaveBeenCalledTimes(1);
        expect(fake.management.getExecutionsByIds).toHaveBeenCalledWith(
          ['creator-1', 'creator-2'],
          'default',
          fake.deps.request
        );
      });
    });
  });

  describe('alerts read errors', () => {
    const esForbidden = Object.assign(new Error('security_exception'), { statusCode: 403 });
    const boomForbidden = Object.assign(new Error('Forbidden'), { output: { statusCode: 403 } });
    const indexNotFound = Object.assign(new Error('index_not_found_exception'), {
      statusCode: 404,
      meta: { body: { error: { type: 'index_not_found_exception' } } },
    });

    it.each([
      ['an Elasticsearch-shaped 403', esForbidden],
      ['a Boom-shaped 403', boomForbidden],
    ])('%s → unavailable forbidden', async (_name, error) => {
      const fake = createFakeTrailDeps(mintedScenario());
      fake.esClient.search.mockRejectedValue(error);

      expect(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).toEqual({
        kind: 'unavailable',
        reason: 'forbidden',
      });
    });

    it('a missing alerts index → unavailable not_found', async () => {
      const fake = createFakeTrailDeps(mintedScenario());
      fake.esClient.search.mockRejectedValue(indexNotFound);

      expect(await resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).toEqual({
        kind: 'unavailable',
        reason: 'not_found',
      });
    });

    it('any other error is rethrown unchanged', async () => {
      const fake = createFakeTrailDeps(mintedScenario());
      fake.esClient.search.mockRejectedValue(new Error('boom'));

      await expect(resolveTrail({ batchExecutionId: 'batch-1' }, fake.deps)).rejects.toThrow(
        'boom'
      );
    });
  });
});
