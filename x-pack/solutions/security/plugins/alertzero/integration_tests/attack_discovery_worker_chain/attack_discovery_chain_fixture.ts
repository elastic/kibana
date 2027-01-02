/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { analyticsServiceMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import YAML from 'yaml';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import { ExecutionStatus } from '@kbn/workflows';
import type { Proposal } from '@kbn/proposals-common';
import { ProposalsService } from '@kbn/proposals-plugin/server/services/proposals_service';
import type {
  ProposalDocument,
  ProposalsStorageClient,
} from '@kbn/proposals-plugin/server/storage/proposals_storage';
import type { ProposalPrivilegesChecker } from '@kbn/proposals-plugin/server/services/check_proposal_privileges';
import { getCheckDecidePrivilegesStepDefinition } from '@kbn/proposals-plugin/server/step_types/check_decide_privileges_step';
import { getCloneProposalStepDefinition } from '@kbn/proposals-plugin/server/step_types/clone_proposal_step';
import { getCreateProposalStepDefinition } from '@kbn/proposals-plugin/server/step_types/create_proposal_step';
import { getGetLatestRevisionStepDefinition } from '@kbn/proposals-plugin/server/step_types/get_latest_revision_step';
import { getGetProposalStepDefinition } from '@kbn/proposals-plugin/server/step_types/get_proposal_step';
import { getSettleIncompleteProposalStepDefinition } from '@kbn/proposals-plugin/server/step_types/settle_incomplete_proposal_step';
import { getUpdateProposalStepDefinition } from '@kbn/proposals-plugin/server/step_types/update_proposal_step';
import {
  CHAIN_WORKFLOW_ID_LIST,
  CHAIN_WORKFLOW_IDS,
  driveChain,
  managedWorkflowDocumentSource,
  managedWorkflowYaml,
  requestedWorkflowId,
} from './chain_plumbing_helpers';
import { createFakeAlertZeroBackend } from './chain_step_registry';
import { installKibanaRequestFake, withFakeAuthorizationHeader } from './kibana_request_fake';
import { WorkflowChainRunner } from './workflow_chain_runner';

/** A fixed attack id shaped like the real one (a SHA-256 hex), so the
 * Investigation id the review derives from it is a valid UUID, as
 * `ai.conversation.create`'s `conversation_id` schema requires. */
export const FAKE_ATTACK_DISCOVERY_ID =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
/** Same shape, but no document is ever seeded for it: `load_attack_discovery`
 * finds nothing and `_find` answers an empty list. */
export const MISSING_ATTACK_DISCOVERY_ID =
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
/**
 * The review DERIVES the Investigation id from the attack id — it is not an
 * independent value. `attack_discovery_review.yaml` `resolve_investigation_id`
 * re-slices the attack id into a UUID shape:
 *
 *   {{ attack | slice: 0,8 }}-{{ attack | slice: 8,4 }}-8{{ attack | slice: 12,3 }}
 *     -8{{ attack | slice: 15,3 }}-{{ attack | slice: 18,12 }}
 *
 * For a hex attack id that is a valid UUIDv8. Mirrored from the YAML rather than
 * hardcoded, so a change to its slicing turns the gate's payload assertion red
 * instead of silently following.
 */
const deriveInvestigationId = (attackDiscoveryId: string): string =>
  [
    attackDiscoveryId.slice(0, 8),
    attackDiscoveryId.slice(8, 12),
    `8${attackDiscoveryId.slice(12, 15)}`,
    `8${attackDiscoveryId.slice(15, 18)}`,
    attackDiscoveryId.slice(18, 30),
  ].join('-');
export const FAKE_INVESTIGATION_ID = deriveInvestigationId(FAKE_ATTACK_DISCOVERY_ID);
/**
 * What the persisted Attack Discovery document says its title and summary are,
 * i.e. what `GET /api/attack_discovery/_find` returns to the review's
 * `resolve_display_text` step. Deliberately NOT the strings `runReview` passes as
 * `inputs.title` / `inputs.summary_markdown`: the review falls back to the inputs
 * when the read yields nothing, so identical values would let a dead `_find` pass
 * for a working one.
 */
export const FAKE_DISCOVERY_DISPLAY_TITLE = 'Lateral movement from host-a to host-b over SMB';
export const FAKE_DISCOVERY_DISPLAY_SUMMARY =
  'host-a authenticated to host-b with a stolen ticket.';

/**
 * The service account the review runs as in production: a Worker picks the
 * Attack Discovery up under its own workload identity, and every `run-as-mode:
 * inherit` child — the AlertZero proposal bridge, the gate, the resolution and
 * the action — inherits it. The bridge reads `execution.effectiveIdentity` to
 * choose its forward: with an inherited service account it passes the caller's
 * `autoApprove` on to the gate; without one it hard-codes `false`, because the
 * unattended approval would run the action with an identity a user's run does
 * not have (upstream 5b6637f6eccfa, #310551).
 */
export const CHAIN_WORKER_IDENTITY = {
  type: 'service_account' as const,
  id: 'alertzero_alert_triage',
  inheritedFrom: { workloadId: 'system-security-attack-discovery-review' },
};
/** The persisted review inputs the display text is expected to win over. */
export const FAKE_REVIEW_INPUT_TITLE = 'Suspicious lateral movement';
export const FAKE_REVIEW_INPUT_SUMMARY = 'Correlated alerts across two hosts.';
export const FAKE_REVIEW_EXECUTION_ID = 'fake_workflow_execution_id';

/** The gate's literal `timeout` (`system-create-proposal`'s `settings.timeout`
 * is `168h`, but the HITL decision window inside it — the loop's own
 * per-park deadline — is 72h; same constant `proposal_gate_fixture.ts` uses. */
const GATE_TIMEOUT_MS = 72 * 60 * 60 * 1000;

/**
 * Elasticsearch replaced by a Map for both backing stores the chain reads
 * during a run: the persisted Attack Discovery document `load_attack_discovery`
 * reads in `attack_discovery_fp_tp_analysis.yaml`, and the proposals index the
 * escalation gate writes through the REAL `ProposalsService`.
 */
const createInMemoryProposalsStorage = () => {
  const documents = new Map<string, { document: ProposalDocument; seqNo: number }>();
  let seqNo = 0;

  type Clause = Record<string, any>;
  const matchesClause = (id: string, document: ProposalDocument, clause: Clause): boolean => {
    if (clause.ids) {
      return (clause.ids.values as string[]).includes(id);
    }
    if (clause.term) {
      const [field, value] = Object.entries(clause.term)[0] as [string, unknown];
      return (document as unknown as Record<string, unknown>)[field] === value;
    }
    if (clause.exists) {
      const field = clause.exists.field as string;
      return (document as unknown as Record<string, unknown>)[field] !== undefined;
    }
    throw new Error(`createInMemoryProposalsStorage: unsupported clause ${JSON.stringify(clause)}`);
  };

  return {
    documents,
    client: {
      index: jest.fn(async ({ id, document }: { id: string; document: ProposalDocument }) => {
        documents.set(id, { document, seqNo: (seqNo += 1) });
        return { _id: id };
      }),
      search: jest.fn(async ({ query }: { query: unknown }) => {
        const bool = (query as { bool?: { filter?: Clause[]; must_not?: Clause[] } })?.bool ?? {};
        const filter = bool.filter ?? [];
        const mustNot = bool.must_not ?? [];
        const hits = [...documents.entries()]
          .filter(
            ([id, { document }]) =>
              filter.every((clause) => matchesClause(id, document, clause)) &&
              mustNot.every((clause) => !matchesClause(id, document, clause))
          )
          .map(([id, { document, seqNo: docSeqNo }]) => ({
            _id: id,
            _source: document,
            _seq_no: docSeqNo,
            _primary_term: 1,
          }));
        return { hits: { hits, total: { value: hits.length } } };
      }),
    } as unknown as ProposalsStorageClient,
  };
};

export interface AttackDiscoveryChainFixture {
  engine: WorkflowRunFixture;
  /** Multi-execution runner over `engine` (see `workflow_chain_runner.ts`). */
  chain: WorkflowChainRunner;
  backend: ReturnType<typeof createFakeAlertZeroBackend>['backend'];
  proposals: () => Array<Proposal & { id: string }>;
  onlyProposal: () => Proposal & { id: string };
  /** Persists the `.alerts-security.attack.discovery.alerts-<space>` document
   * `load_attack_discovery` reads, matching the real field names the AD Worker
   * writes (`kibana.alert.attack_discovery.*`). */
  seedAttackDiscoveryDocument: (overrides?: Record<string, unknown>) => void;
  /** Runs the review workflow (the chain's entry point) to its first park or to
   * completion, resolving every nested `workflow.execute` child through the
   * SAME shared repository. */
  runReview: (inputs?: Record<string, unknown>) => Promise<void>;
  /** Answers the escalation gate as an analyst would, then drives the chain to
   * settle. Mirrors the platform's real resume payload, which is a bare
   * `{approved}` (`proposals_service.ts` `resumeGate`) — the route's annotate
   * path that would carry a dismiss reason is not part of this seam. */
  resumeEscalationGate: (decision: { approved: boolean; respondedBy?: string }) => Promise<void>;
  /** Wakes the parked escalation gate past its 72h decision deadline with no
   * answer — what the scheduled wake task does in production, per the review's
   * own `176h` workflow timeout comment (the gate has to settle before that
   * fires). Proves the review's escalation-gate branch handles an expired
   * proposal, using the SAME fake-timers pattern `proposal_gate_fixture.
   * timeOutGate()` already proves at the gate-workflow level. */
  timeOutEscalationGate: () => Promise<void>;
  reviewExecution: () => Record<string, any> | undefined;
  reviewOutput: () => Record<string, unknown> | undefined;
  setCanDecide: (canDecide: boolean) => void;
}

export const createAttackDiscoveryChainFixture = (): AttackDiscoveryChainFixture => {
  const engine = new WorkflowRunFixture();
  const chain = new WorkflowChainRunner(engine);
  const { backend, stepDefinitions: alertZeroStepDefinitions } = createFakeAlertZeroBackend();
  const { documents: proposalDocuments, client: proposalsStorageClient } =
    createInMemoryProposalsStorage();
  let canDecide = true;

  Object.assign(engine.fakeKibanaRequest, withFakeAuthorizationHeader(engine.fakeKibanaRequest));

  const workflowsApi = {
    // The escalation gate's own `getWorkflow` lookup, for the action's declared
    // metadata (category/impact/approvalPolicy). The forensics handoff action
    // declares `approvalPolicy: autonomy-dependent`, which is what lets
    // `autoApprove` (this review's `supervised` autonomy) actually skip the gate.
    getWorkflow: jest.fn().mockResolvedValue({
      definition: {
        consts: {
          actionMetadata: {
            name: 'Run a deep forensics investigation',
            category: 'investigate',
            impact: 'medium',
            approvalPolicy: 'autonomy-dependent',
          },
        },
      },
    }),
    // Both report the chain's own executions, so a read or a decision settles
    // a proposal only when its gate really ended.
    getWorkflowExecution: jest.fn(async (id: string) => {
      const execution = engine.workflowExecutionRepositoryMock.workflowExecutions.get(id);
      return execution ? { ...execution, stepExecutions: [] } : null;
    }),
    resumeWorkflowExecution: jest.fn(),
  };

  // Upstream's `resolveStepUser` now requires BOTH resolvers: it prefers
  // `resolveWorkerUser` (service-account display naming) and falls back to
  // `resolveUser`. Both returning undefined matches the harness's prior
  // behavior — proposals record no acting user. The service takes the same
  // `resolveUser`, so a gateless decision is attributed the way a gate one is.
  const resolveUser = async () => undefined;
  const resolveWorkerUser = async () => undefined;
  // The fake request carries no space, so stand in for the spaces plugin reading
  // the one every chain execution is scheduled in (the fixture's own space).
  const getSpaceId = () => engine.spaceId;

  // The chain never deletes proposals in bulk, so the `esClient` the storage
  // client does not cover is an unused real-shaped client rather than a cast.
  const proposalsService = new ProposalsService({
    storage: proposalsStorageClient,
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    logger: loggerMock.create(),
    analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    getWorkflowsApi: () => workflowsApi as never,
    getAttachmentsClient: async () => ({ create: jest.fn() }) as never,
    getConversationClient: async () => ({ addEvents: jest.fn() }) as never,
    decisionNoteAgentIds: new Set(),
    getConversationAgentId: async () => undefined,
    // No test deletes a conversation, so every proposal's conversation exists.
    conversationExists: async () => true,
    resolveUser,
  });

  const privileges: ProposalPrivilegesChecker = {
    assertCanManage: async () => undefined,
    assertCanRead: async () => undefined,
    canManage: async () => canDecide,
  };

  const proposalStepDefinitions = [
    getCreateProposalStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
      resolveUser,
      resolveWorkerUser,
      privileges,
    }),
    getUpdateProposalStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
      resolveUser,
      resolveWorkerUser,
      privileges,
    }),
    getCheckDecidePrivilegesStepDefinition({ privileges }),
    getGetProposalStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
      privileges,
    }),
    getCloneProposalStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
      privileges,
    }),
    getGetLatestRevisionStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
      privileges,
    }),
    getSettleIncompleteProposalStepDefinition({
      getProposalsService: () => proposalsService,
      getSpaceId,
    }),
  ];

  const byId = new Map(
    [...alertZeroStepDefinitions, ...proposalStepDefinitions].map((definition: any) => [
      definition.id,
      definition,
    ])
  );

  // Both getter and predicate: `nodes_factory` guards the custom-step lookup on
  // `hasStepDefinition` before calling `getStepDefinition`, so stubbing only the
  // getter leaves the branch unreachable and every one of these types falls
  // through to the connector path instead.
  engine.dependencies.workflowsExtensions.hasStepDefinition = jest.fn((stepType: string) =>
    byId.has(stepType)
  ) as never;
  engine.dependencies.workflowsExtensions.getStepDefinition = jest.fn((stepType: string) =>
    byId.get(stepType)
  ) as never;

  // The suite's one seam onto the REAL alertzero YAML: `workflow.execute`
  // resolves its target through `WorkflowRepository.getWorkflow`, which the
  // engine's own `setupDependencies` constructs from `coreStart.elasticsearch`.
  // Faking the ES client underneath that construction keeps the real
  // `buildWorkflowFilters` / `managedFilter` / `includeGlobal` query logic live,
  // rather than swapping the repository class the way the shared fixture already
  // mocks the execution repositories.
  const attackDiscoveryDocuments = new Map<string, Record<string, unknown>>();
  // Every `kibana.SetAlertsStatus` write the fetch fake saw, so the
  // `verify_alerts_retired` read-back below reports what the fakes actually
  // wrote rather than a canned answer.
  const alertStatusWrites: Array<{ status: string; alertIds: string[] }> = [];
  const fakeEsRequest = jest.fn(async (requestOptions: any) => {
    const body = requestOptions?.body ?? {};
    const path = requestOptions?.path ?? '';

    // `WorkflowRepository.getWorkflow` requires `_shards.failed === 0` (and no
    // `timed_out`) on every response before it reads `hits`, so every branch
    // below — including the empty fallthrough — needs both fields, not just
    // `hits`.
    const okShards = {
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    };

    const workflowId = requestedWorkflowId(body?.query);
    if (workflowId && CHAIN_WORKFLOW_ID_LIST.includes(workflowId)) {
      return {
        ...okShards,
        hits: {
          hits: [{ _id: workflowId, _source: managedWorkflowDocumentSource(workflowId) }],
          total: { value: 1 },
        },
      };
    }

    // The FP/TP analysis's own required-source read of the persisted attack:
    // `elasticsearch.search` against `.alerts-security.attack.discovery.alerts-*`.
    if (typeof path === 'string' && path.includes('attack.discovery.alerts')) {
      const id = body?.query?.ids?.values?.[0];
      const doc = id ? attackDiscoveryDocuments.get(id) : undefined;
      return {
        ...okShards,
        hits: {
          hits: doc ? [{ _id: id, _source: doc }] : [],
          total: { value: doc ? 1 : 0 },
        },
      };
    }

    // The review's `verify_alerts_retired` read-back: `elasticsearch.search`
    // with filter aggregations over the correlated alert ids. Matched on the
    // `tagged` aggregation — the analysis child's `load_alerts` search also
    // carries aggregations (min/max time bounds), so aggregations alone do not
    // identify this step. Answered from the writes this harness actually
    // recorded — `security.setAlertTags` (via the fake backend) and
    // `kibana.SetAlertsStatus` (via the fetch fake's `onSetAlertsStatus`) — so
    // the journal note reports what the fakes wrote, not a canned count. No
    // fake ever closes an alert, so `closed` is empty.
    if (
      typeof path === 'string' &&
      path.includes('alerts-security.alerts-') &&
      !path.includes('attack.discovery') &&
      body?.aggregations?.tagged
    ) {
      const requested: string[] = body?.query?.ids?.values ?? [];
      const requestedSet = new Set(requested);
      const tagged = new Set(
        backend.alertTagCalls
          .filter(({ tagsToAdd }) => tagsToAdd.length > 0)
          .flatMap(({ alertIds }) => alertIds)
          .filter((id) => requestedSet.has(id))
      );
      const acknowledged = new Set(
        alertStatusWrites
          .filter(({ status }) => status === 'acknowledged')
          .flatMap(({ alertIds }) => alertIds)
          .filter((id) => requestedSet.has(id))
      );
      const open = requested.filter((id) => !acknowledged.has(id));
      const docCount = (count: number) => ({ doc_count: count });
      return {
        ...okShards,
        hits: { hits: [], total: { value: requested.length } },
        aggregations: {
          tagged: docCount(tagged.size),
          open: docCount(open.length),
          acknowledged: docCount(acknowledged.size),
          closed: docCount(0),
        },
      };
    }

    // The FP/TP analysis's `load_alerts` step: `elasticsearch.search` against
    // `.alerts-security.alerts-*` for the cited alert ids. `require_cited_alerts`
    // fails the run unless every cited id comes back, so the fake echoes each
    // requested id as a minimal alert doc rather than falling through to empty.
    if (
      typeof path === 'string' &&
      path.includes('alerts-security.alerts-') &&
      !path.includes('attack.discovery')
    ) {
      const ids: string[] = body?.query?.ids?.values ?? [];
      return {
        ...okShards,
        hits: {
          hits: ids.map((alertId) => ({ _id: alertId, _source: {} })),
          total: { value: ids.length },
        },
      };
    }

    return { ...okShards, hits: { hits: [], total: { value: 0 } } };
  });
  // `WorkflowRepository.getWorkflow` (a `workflow.execute` step's target lookup)
  // reads `coreStart.elasticsearch.client.asInternalUser.search()` directly; the
  // built-in `elasticsearch.search` step type instead calls
  // `getEsClientAsUser().transport.request(...)` — `getEsClientAsUser()` is
  // `setupDependencies`' `asScoped(fakeRequest).asCurrentUser`, a DIFFERENT
  // mocked client, and it never calls `.search()` at all. Both need faking so
  // the fp/tp analysis's `load_attack_discovery` step sees the seeded document
  // through the transport path it actually goes through.
  (
    engine.dependencies.coreStart.elasticsearch.client.asInternalUser.search as jest.Mock
  ).mockImplementation(async (params: any) => fakeEsRequest({ body: params, path: '' }));
  (engine.dependencies.coreStart.elasticsearch.client.asScoped as jest.Mock).mockReturnValue({
    asCurrentUser: { transport: { request: fakeEsRequest } },
    asInternalUser: engine.dependencies.coreStart.elasticsearch.client.asInternalUser,
  });

  installKibanaRequestFake({
    coreStart: engine.dependencies.coreStart,
    fakeRequest: engine.fakeKibanaRequest,
    getProposal: (id, spaceId) => proposalsService.get(id, spaceId, engine.fakeKibanaRequest),
    findAttackDiscoveries: (ids) =>
      ids.flatMap((id) => {
        const doc = attackDiscoveryDocuments.get(id);
        return doc
          ? [
              {
                id,
                title: doc['kibana.alert.attack_discovery.title'],
                summary_markdown: doc['kibana.alert.attack_discovery.summary_markdown'],
              },
            ]
          : [];
      }),
    onSetAlertsStatus: (update) => alertStatusWrites.push(update),
  });
  // The chain seam: `workflow.execute`'s sync strategy calls
  // `workflowsExecutionEngine.executeWorkflow(...)` and then polls the
  // execution repository for the child's terminal status. The shared
  // `WorkflowRunFixture` supplies that method as a bare `jest.fn()`, so this is
  // what actually inserts the child's PENDING row into the SAME repository the
  // parent reads from — one engine, one repository, every execution in the
  // chain visible to every other.
  let childSequence = 0;
  const childToParent = new Map<string, string>();
  (engine.workflowsExecutionEngineMock.executeWorkflow as jest.Mock).mockImplementation(
    async (workflow: { id: string; yaml: string }, context: Record<string, unknown>) => {
      childSequence += 1;
      const childExecutionId = `${workflow.id}-child-${childSequence}`;
      const workflowDefinition = YAML.parseDocument(workflow.yaml).toJSON();
      if (typeof context.parentWorkflowExecutionId === 'string') {
        childToParent.set(childExecutionId, context.parentWorkflowExecutionId);
      }
      // Mirrors the engine's `resolveInheritedWorkflowIdentity`: a child whose
      // step sets `inheritParentIdentity` takes the parent's service account
      // (the same request, space and managed flag), and any other child runs
      // with none of its own.
      const parent =
        typeof context.parentWorkflowExecutionId === 'string'
          ? engine.workflowExecutionRepositoryMock.workflowExecutions.get(
              context.parentWorkflowExecutionId
            )
          : undefined;
      const effectiveIdentity =
        context.inheritParentIdentity === true ? parent?.effectiveIdentity : undefined;
      engine.workflowExecutionRepositoryMock.workflowExecutions.set(childExecutionId, {
        id: childExecutionId,
        spaceId: context.spaceId as string,
        workflowId: workflow.id,
        isTestRun: false,
        managed: true,
        workflowDefinition,
        ...(effectiveIdentity ? { effectiveIdentity } : {}),
        context: {
          inputs: context.inputs,
          parentWorkflowId: context.parentWorkflowId,
          parentWorkflowExecutionId: context.parentWorkflowExecutionId,
          parentStepId: context.parentStepId,
          parentWorkflowInvocation: context.parentWorkflowInvocation,
        },
        status: ExecutionStatus.PENDING,
        createdAt: new Date().toISOString(),
        createdBy: 'system',
        triggeredBy: 'workflow-step',
      } as any);
      return { workflowExecutionId: childExecutionId };
    }
  );

  const proposals = () =>
    [...proposalDocuments.entries()].map(
      ([id, { document }]) => ({ id, ...document }) as Proposal & { id: string }
    );

  const reviewExecution = () =>
    engine.workflowExecutionRepositoryMock.workflowExecutions.get(FAKE_REVIEW_EXECUTION_ID);

  const drive = () =>
    driveChain({
      repository: engine.workflowExecutionRepositoryMock,
      run: (id) => chain.runExistingExecution(id),
      resume: (id) => chain.resumeExecution(id),
      childToParent,
    });

  return {
    engine,
    chain,
    backend,
    proposals,
    onlyProposal: () => {
      const all = proposals();
      if (all.length !== 1) {
        throw new Error(`Expected exactly one proposal, found ${all.length}`);
      }
      return all[0];
    },
    seedAttackDiscoveryDocument: (overrides = {}) => {
      attackDiscoveryDocuments.set(FAKE_ATTACK_DISCOVERY_ID, {
        'kibana.alert.uuid': FAKE_ATTACK_DISCOVERY_ID,
        'kibana.alert.attack_discovery.title': FAKE_DISCOVERY_DISPLAY_TITLE,
        'kibana.alert.attack_discovery.summary_markdown': FAKE_DISCOVERY_DISPLAY_SUMMARY,
        'kibana.alert.attack_discovery.entity_summary_markdown': 'host-a, host-b',
        'kibana.alert.attack_discovery.alert_ids': ['alert-1', 'alert-2'],
        ...overrides,
      });
    },
    runReview: async (inputs = {}) => {
      await engine.runWorkflow({
        workflowYaml: managedWorkflowYaml(CHAIN_WORKFLOW_IDS.review),
        effectiveIdentity: CHAIN_WORKER_IDENTITY,
        inputs: {
          attack_discovery_id: FAKE_ATTACK_DISCOVERY_ID,
          title: FAKE_REVIEW_INPUT_TITLE,
          alert_ids: ['alert-1', 'alert-2'],
          summary_markdown: FAKE_REVIEW_INPUT_SUMMARY,
          autonomy: 'manual',
          ...inputs,
        },
      });
      await drive();
    },
    resumeEscalationGate: async ({ approved, respondedBy = 'analyst' }) => {
      const gateExecution = [
        ...engine.workflowExecutionRepositoryMock.workflowExecutions.values(),
      ].find(
        (e) =>
          e.workflowId === CHAIN_WORKFLOW_IDS.gate && e.status === ExecutionStatus.WAITING_FOR_INPUT
      );
      if (!gateExecution) {
        throw new Error('resumeEscalationGate: no parked gate execution found');
      }
      gateExecution.context = {
        ...gateExecution.context,
        resumeInput: { approved },
        resumedBy: respondedBy,
      };
      engine.workflowExecutionRepositoryMock.workflowExecutions.set(
        gateExecution.id,
        gateExecution
      );
      await chain.resumeExecution(gateExecution.id);
      await drive();
    },
    timeOutEscalationGate: async () => {
      const gateExecution = [
        ...engine.workflowExecutionRepositoryMock.workflowExecutions.values(),
      ].find(
        (e) =>
          e.workflowId === CHAIN_WORKFLOW_IDS.gate && e.status === ExecutionStatus.WAITING_FOR_INPUT
      );
      if (!gateExecution) {
        throw new Error('timeOutEscalationGate: no parked gate execution found');
      }
      // No `resumeInput`, exactly like `proposal_gate_fixture.timeOutGate()`: the
      // gate's `waitForApproval` step reads the wait as expired past its 72h
      // deadline and fails itself with a `TimeoutError`, which the shared gate
      // workflow's own step-level `on-failure` settles as `status: expired`.
      jest.useFakeTimers({ now: new Date(Date.now() + GATE_TIMEOUT_MS + 60_000) });
      try {
        await chain.resumeExecution(gateExecution.id);
      } finally {
        jest.useRealTimers();
      }
      await drive();
    },
    reviewExecution,
    reviewOutput: () => {
      const steps = [...engine.stepExecutionRepositoryMock.stepExecutions.values()].filter(
        (step) => step.workflowRunId === FAKE_REVIEW_EXECUTION_ID && step.stepId === 'emit_result'
      );
      return steps[steps.length - 1]?.output as Record<string, unknown> | undefined;
    },
    setCanDecide: (value) => {
      canDecide = value;
    },
  };
};
