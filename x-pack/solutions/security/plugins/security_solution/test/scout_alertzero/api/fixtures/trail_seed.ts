/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { Client } from '@elastic/elasticsearch';
import type { ApiClientFixture, KbnClient } from '@kbn/scout-security';
import { spaceUrl } from './helpers';
import { findStepOutput, runWorkflow, waitForExecution } from './workflow_runs';

/**
 * Seeds what a trail reads, for the routes' happy path. Each store is filled the way it is in
 * production, as far as a test can:
 * - the Investigation conversation is real: the `ai.conversation.create` step the triage batch
 *   uses, which needs no model;
 * - the batch run, its `classify_alerts` output and the review and creator runs are hand-written
 *   workflow documents. A real batch run needs a model, and the managed proposal workflows are not
 *   installed in a test space. Their shape is the one the engine writes, which
 *   `trails_engine_contract.spec.ts` pins on real runs;
 * - the proposal is written straight into the proposals index, as the proposals plugin's own
 *   Scout fixture does: only a workflow step creates one.
 */

export const EXECUTIONS_INDEX = '.workflows-executions';
export const STEP_EXECUTIONS_INDEX = '.workflows-step-executions';
export const PROPOSALS_INDEX_ALIAS = '.kibana-proposals';
/**
 * The managed workflow ids are written out here on purpose, not imported from
 * `@kbn/workflows/managed`: that package reads its YAML from disk and cannot be loaded by the Scout
 * runner, and a literal makes a rename of a managed workflow fail this suite instead of passing it.
 */
export const BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch';
export const CREATE_PROPOSAL_WORKFLOW_ID = 'system-create-alertzero-proposal';
/** The workflow the batch's `classify_alerts` step runs; its steps hold the evidence. */
export const ALERT_ANALYSIS_WORKFLOW_ID = 'system-security-alert-analysis';
/** The workflow of the review run of a proposal; the platform's proposal gate. */
export const REVIEW_WORKFLOW_ID = 'system-create-proposal';
export const CLOSE_ALERTS_ACTION_WORKFLOW_ID = 'system-alertzero-action-close-alerts-fp';

export const alertsIndexOf = (spaceId: string): string => `.alerts-security.alerts-${spaceId}`;

const COMMON_WORKFLOW_HEADERS = { 'elastic-api-version': '2023-10-31' };

/**
 * The `workflowUid` the engine stamps on every execution and step document of a workflow. The
 * management client looks a workflow up by id and then reads its step documents by this uid, so a
 * seeded document without the workflow's own uid is never found. A workflow that is not installed
 * in the space has none, and such a document is read by the workflow id.
 */
export const readWorkflowUid = async ({
  apiClient,
  headers,
  spaceId,
  workflowId,
}: {
  apiClient: ApiClientFixture;
  headers: Record<string, string>;
  spaceId: string;
  workflowId: string;
}): Promise<string> => {
  const response = await apiClient.get(spaceUrl(`api/workflows/workflow/${workflowId}`, spaceId), {
    headers: { ...headers, ...COMMON_WORKFLOW_HEADERS },
    responseType: 'json',
  });
  const { workflowUid } = (response.body ?? {}) as { workflowUid?: string };
  return response.statusCode === 200 && workflowUid ? workflowUid : randomUUID();
};

export interface SeedAlert {
  id: string;
  tags: string[];
  ruleName: string;
  /**
   * Extra `_source` fields, by their dotted ECS path (the curated evidence fields, and
   * `kibana.alert.rule.uuid` for the rule an alert was raised by).
   */
  fields?: Record<string, string>;
  /** The alert's `@timestamp`: an ISO string, or `null` for an alert without one. Defaults to now. */
  timestamp?: string | null;
}

/** Alerts as the trail reads them: id, tags, rule name, severity and timestamp. */
export const seedAlerts = async (
  esClient: Client,
  spaceId: string,
  alerts: SeedAlert[]
): Promise<void> => {
  const index = alertsIndexOf(spaceId);
  const timestamp = new Date().toISOString();
  // The fields the trail routes read, mapped as the alerts index maps them: the summary route
  // aggregates on the tags, which a dynamically mapped (text) field cannot do.
  await esClient.indices.create({
    index,
    mappings: {
      properties: {
        '@timestamp': { type: 'date' },
        'kibana.alert.workflow_tags': { type: 'keyword' },
        'kibana.alert.workflow_status': { type: 'keyword' },
        'kibana.alert.rule.name': { type: 'keyword' },
        'kibana.alert.rule.uuid': { type: 'keyword' },
        'kibana.alert.severity': { type: 'keyword' },
      },
    },
  });
  await esClient.bulk({
    refresh: 'wait_for',
    operations: alerts.flatMap(({ id, tags, ruleName, fields, timestamp: alertTimestamp }) => [
      { index: { _index: index, _id: id } },
      {
        ...fields,
        ...(alertTimestamp === null ? {} : { '@timestamp': alertTimestamp ?? timestamp }),
        'kibana.alert.workflow_tags': tags,
        'kibana.alert.workflow_status': 'open',
        'kibana.alert.rule.name': ruleName,
        'kibana.alert.severity': 'high',
      },
    ]),
  });
};

export const deleteAlertsIndex = async (esClient: Client, spaceId: string): Promise<void> => {
  await esClient.indices.delete({ index: alertsIndexOf(spaceId), ignore_unavailable: true });
};

interface ExecutionDocInput {
  id: string;
  spaceId: string;
  workflowId: string;
  workflowUid: string;
  status: string;
  startedAt: string;
  durationMs: number;
  managed: boolean;
  context: Record<string, unknown>;
}

/** A workflow execution document, with the fields the engine writes that a trail reads. */
const executionDoc = ({
  id,
  spaceId,
  workflowId,
  workflowUid,
  status,
  startedAt,
  durationMs,
  managed,
  context,
}: ExecutionDocInput): Record<string, unknown> => ({
  id,
  spaceId,
  workflowId,
  workflowUid,
  isTestRun: false,
  isEphemeral: false,
  workflowDefinition: {
    version: '1',
    name: workflowId,
    enabled: true,
    triggers: [{ type: 'manual' }],
    steps: [],
  },
  yaml: '',
  context: { spaceId, ...context },
  status,
  createdAt: startedAt,
  startedAt,
  duration: durationMs,
  triggeredBy: 'manual',
  version: 1,
  scopeStack: [],
  stepExecutionIds: [],
  ...(managed ? { managed: true, managedBy: 'alertzero' } : {}),
});

export interface ClassifyVerdictSeed {
  alertId: string;
  classification: 'true_positive' | 'false_positive' | 'inconclusive';
  confidenceScore: number;
  rationale: string;
  contributingFactors: string[];
}

export interface SeedBatchInput {
  spaceId: string;
  executionId: string;
  workflowUid: string;
  ruleId: string;
  ruleName: string;
  autonomy: string;
  confidenceFloor: number;
  verdicts: ClassifyVerdictSeed[];
  /**
   * The id of the classify run the `classify_alerts` step started (`seedClassifyRun` writes its
   * steps). Without it the step records no child run, as a run that predates the field.
   */
  classifyExecutionId?: string;
  /** The run's start, an ISO string; defaults to now. */
  startedAt?: string;
  /** The run's status; defaults to `completed`. */
  status?: string;
  /**
   * Writes the run without its `classify_alerts` step document, as a run that failed or is still
   * going is stored: its alert numbers are unknown. `verdicts` then only fills the run's inputs.
   */
  withoutClassifyOutput?: boolean;
}

/** The batch run and its `classify_alerts` step document, written as the engine writes them. */
export const seedBatchRun = async (
  esClient: Client,
  {
    spaceId,
    executionId,
    workflowUid,
    ruleId,
    ruleName,
    autonomy,
    confidenceFloor,
    verdicts,
    classifyExecutionId,
    startedAt = new Date().toISOString(),
    status = 'completed',
    withoutClassifyOutput = false,
  }: SeedBatchInput
): Promise<void> => {
  const count = (classification: ClassifyVerdictSeed['classification']): number =>
    verdicts.filter((verdict) => verdict.classification === classification).length;

  await esClient.index({
    index: EXECUTIONS_INDEX,
    id: executionId,
    refresh: 'wait_for',
    document: executionDoc({
      id: executionId,
      spaceId,
      workflowId: BATCH_WORKFLOW_ID,
      workflowUid,
      status,
      startedAt,
      durationMs: 30000,
      managed: true,
      context: {
        inputs: {
          rule_id: ruleId,
          rule_name: ruleName,
          alert_ids: verdicts.map(({ alertId }) => alertId),
          autonomy,
          confidence_floor: confidenceFloor,
        },
      },
    }),
  });

  if (withoutClassifyOutput) return;

  const stepId = `${executionId}-classify`;
  await esClient.index({
    index: STEP_EXECUTIONS_INDEX,
    id: stepId,
    refresh: 'wait_for',
    document: {
      id: stepId,
      stepId: 'classify_alerts',
      stepType: 'workflow.execute',
      status: 'completed',
      startedAt,
      finishedAt: startedAt,
      workflowRunId: executionId,
      workflowId: BATCH_WORKFLOW_ID,
      workflowUid,
      spaceId,
      isTestRun: false,
      managed: true,
      ...(classifyExecutionId === undefined
        ? {}
        : { state: { workflowId: ALERT_ANALYSIS_WORKFLOW_ID, executionId: classifyExecutionId } }),
      output: {
        verdicts: verdicts.map(
          ({ alertId, classification, confidenceScore, rationale, contributingFactors }) => ({
            alert_id: alertId,
            classification,
            confidence_score: confidenceScore,
            rationale,
            contributing_factors: contributingFactors,
          })
        ),
        missing_alert_ids: [],
        true_positive_count: count('true_positive'),
        false_positive_count: count('false_positive'),
        inconclusive_count: count('inconclusive'),
      },
    },
  });
};

export interface SeedClassifyRunInput {
  spaceId: string;
  /** The classify run's id: the `executionId` the batch's `classify_alerts` step records. */
  executionId: string;
  /** The uid of the alert analysis workflow; see `readWorkflowUid`. */
  workflowUid: string;
  ruleId: string;
  ruleName: string;
  /** The alerts of the run: one related summary step record is written for each. */
  alertIds: string[];
}

/**
 * The `data.set` step records of an alert analysis (classify) run that hold the evidence, in the
 * shapes of a real run (`docs/superpowers/fixtures/classify_run_evidence_steps.json`): the rule,
 * prevalence, noise and close history of the rule's alerts, one related summary per alert, and a
 * host and a user entity. Written as step documents only, with the workflow's own uid, as the
 * engine writes them.
 */
export const seedClassifyRun = async (
  esClient: Client,
  { spaceId, executionId, workflowUid, ruleId, ruleName, alertIds }: SeedClassifyRunInput
): Promise<void> => {
  const startedAt = Date.now();
  const steps: Array<{ stepId: string; output: Record<string, unknown> }> = [
    {
      stepId: 'get_close_history',
      output: {
        total_closed_alerts: '0',
        false_positive_count: '0',
        close_reasons_summary: [],
        message: 'Found 0 closed alerts for same rule in the last 30d. ',
      },
    },
    {
      stepId: 'get_global_prevalence',
      output: {
        total_alerts: 4,
        unique_sources: 1,
        unique_actors: 1,
        top_sources: [{ key: 'gke-prod-cluster-billing-api-7f3a', doc_count: 4 }],
        message: 'Low prevalence: Rule is triggering across 1 unique source(s) during +- 24h. ',
      },
    },
    {
      stepId: 'set_noise_signal_values',
      output: {
        noise_signal_total_alerts: 4,
        noise_signal_unique_sources: 1,
        noise_signal_unique_actors: 1,
      },
    },
    {
      stepId: 'get_rule_metadata',
      output: {
        rule_id: ruleId,
        metadata: {
          rule_id: ruleId,
          rule_name: ruleName,
          rule_uuid: ruleId,
          rule_description: ruleName,
          rule_category: 'Custom Query Rule',
          rule_type: 'query',
          severity: 'high',
          references: [],
          threat_framework: '',
          threats: [],
        },
        message: 'Fetched latest rule metadata from recent alerts.',
      },
    },
    ...alertIds.map((alertId) => ({
      stepId: 'build_related_summary',
      output: {
        related_summary: {
          id: alertId,
          count: 3,
          summary: `${ruleName} [high] at 2026-11-30T15:24:25.921Z`,
        },
      },
    })),
    {
      stepId: 'build_host_entity',
      output: {
        current_entity: {
          id: 'host:gke-prod-cluster-billing-api-7f3a',
          name: 'gke-prod-cluster-billing-api-7f3a',
          type: 'host',
        },
      },
    },
    {
      stepId: 'build_user_entity',
      output: {
        current_entity: {
          id: 'user:liveness-probe@prod-billing-project.iam.gserviceaccount.com',
          name: 'liveness-probe@prod-billing-project.iam.gserviceaccount.com',
          type: 'user',
        },
      },
    },
  ];

  await esClient.bulk({
    refresh: 'wait_for',
    operations: steps.flatMap(({ stepId, output }, index) => {
      const id = `${executionId}-${index}-${stepId}`;
      const stepStartedAt = new Date(startedAt + index).toISOString();
      return [
        { index: { _index: STEP_EXECUTIONS_INDEX, _id: id } },
        {
          id,
          stepId,
          stepType: 'data.set',
          status: 'completed',
          startedAt: stepStartedAt,
          finishedAt: stepStartedAt,
          workflowRunId: executionId,
          workflowId: ALERT_ANALYSIS_WORKFLOW_ID,
          workflowUid,
          spaceId,
          isTestRun: false,
          managed: true,
          output,
        },
      ];
    }),
  });
};

const PROPOSALS_WRITE_INDEX = `${PROPOSALS_INDEX_ALIAS}-000001`;
const PERSON_MAPPING = {
  type: 'object',
  properties: {
    username: { type: 'keyword' },
    fullName: { type: 'keyword' },
    email: { type: 'keyword' },
    profileUid: { type: 'keyword' },
  },
} as const;

/**
 * Installs the index template and write index the proposals plugin's storage adapter creates on its
 * first write (mapping mirrors `proposals_storage.ts`), when there are none. Seeding into a missing
 * alias would auto-create a plain index of that name, which the adapter's alias then collides
 * with. As in the proposals plugin's own Scout fixture, an existing template is never replaced and
 * the index and template are left in place afterwards: they are the application's, and another
 * suite on a shared server may be using them.
 */
export const ensureProposalsIndex = async (esClient: Client): Promise<void> => {
  const exists = await esClient.indices.existsIndexTemplate({ name: PROPOSALS_INDEX_ALIAS });
  if (!exists) {
    await esClient.indices.putIndexTemplate({
      name: PROPOSALS_INDEX_ALIAS,
      create: true,
      allow_auto_create: false,
      index_patterns: [`${PROPOSALS_INDEX_ALIAS}-*`],
      template: {
        mappings: {
          dynamic: 'strict',
          properties: {
            spaceId: { type: 'keyword' },
            conversationId: { type: 'keyword' },
            title: { type: 'text' },
            comment: { type: 'text' },
            actionWorkflowId: { type: 'keyword' },
            actionInput: { type: 'flattened' },
            actionExecutionId: { type: 'keyword', index: false },
            status: { type: 'keyword' },
            decision: { type: 'keyword' },
            supersededBy: { type: 'keyword' },
            rootProposalId: { type: 'keyword' },
            supersedes: { type: 'keyword' },
            revision: { type: 'long' },
            impact: { type: 'keyword' },
            confidence: { type: 'keyword' },
            category: { type: 'keyword' },
            skipDiscardReason: { type: 'boolean' },
            origin: { type: 'keyword' },
            expiresAt: { type: 'date', format: 'strict_date_optional_time' },
            ranks: {
              type: 'object',
              properties: { impact: { type: 'byte' }, confidence: { type: 'byte' } },
            },
            decidedBy: PERSON_MAPPING,
            decidedAt: { type: 'date', format: 'strict_date_optional_time' },
            decisionMode: { type: 'keyword' },
            dismissReason: { type: 'keyword' },
            rationale: { type: 'text' },
            executionError: { type: 'text' },
            previousExecutionError: { type: 'text' },
            gate: { type: 'keyword' },
            workflowExecutionId: { type: 'keyword' },
            gateReleasedAt: { type: 'date', format: 'strict_date_optional_time' },
            createdAt: { type: 'date', format: 'strict_date_optional_time' },
            createdBy: PERSON_MAPPING,
          },
        },
        aliases: { [PROPOSALS_INDEX_ALIAS]: { is_write_index: true } },
      },
    });
  }
  await esClient.indices.create({ index: PROPOSALS_WRITE_INDEX }).catch((error: unknown) => {
    const { statusCode } = error as { statusCode?: number };
    // Only "already exists" is benign; any other 400 means the write target is not the alias.
    if (statusCode !== 400 || !/already[ _]exists/i.test(String(error))) throw error;
  });
};

export interface SeedProposalInput {
  spaceId: string;
  /** The uids of the review and creator workflows; see `readWorkflowUid`. */
  reviewWorkflowUid: string;
  creationWorkflowUid: string;
  proposalId: string;
  conversationId: string;
  alertIds: string[];
  reviewExecutionId: string;
  creationExecutionId: string;
}

/**
 * A pending proposal with its review run (parked on a person) and the run that created it, which
 * is the review run's parent, as the engine records a `workflow.execute` child.
 */
export const seedPendingProposal = async (
  esClient: Client,
  {
    spaceId,
    reviewWorkflowUid,
    creationWorkflowUid,
    proposalId,
    conversationId,
    alertIds,
    reviewExecutionId,
    creationExecutionId,
  }: SeedProposalInput
): Promise<void> => {
  const startedAt = new Date().toISOString();

  await esClient.index({
    index: EXECUTIONS_INDEX,
    id: creationExecutionId,
    refresh: 'wait_for',
    document: executionDoc({
      id: creationExecutionId,
      spaceId,
      workflowId: CREATE_PROPOSAL_WORKFLOW_ID,
      workflowUid: creationWorkflowUid,
      status: 'waiting_for_child',
      startedAt,
      durationMs: 1000,
      managed: true,
      context: { triggeredBy: 'workflow-step' },
    }),
  });
  await esClient.index({
    index: EXECUTIONS_INDEX,
    id: reviewExecutionId,
    refresh: 'wait_for',
    document: executionDoc({
      id: reviewExecutionId,
      spaceId,
      workflowId: REVIEW_WORKFLOW_ID,
      workflowUid: reviewWorkflowUid,
      status: 'waiting_for_input',
      startedAt,
      durationMs: 1000,
      managed: true,
      context: {
        triggeredBy: 'workflow-step',
        parentWorkflowId: CREATE_PROPOSAL_WORKFLOW_ID,
        parentWorkflowExecutionId: creationExecutionId,
      },
    }),
  });

  await esClient.index({
    index: PROPOSALS_INDEX_ALIAS,
    id: proposalId,
    refresh: 'wait_for',
    document: {
      spaceId,
      conversationId,
      title: 'Close 2 false positives',
      comment: 'Both alerts are the liveness probe checking the health endpoint.',
      actionWorkflowId: CLOSE_ALERTS_ACTION_WORKFLOW_ID,
      actionInput: { alertIds },
      status: 'pending',
      rootProposalId: proposalId,
      revision: 1,
      impact: 'low',
      confidence: 'high',
      ranks: { impact: 3, confidence: 0 },
      category: 'investigate',
      origin: 'alertzero',
      expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
      workflowExecutionId: reviewExecutionId,
      createdAt: startedAt,
    },
  });
};

/** What `createInvestigation` writes into the conversation, for a suite to assert on. */
export const SEEDED_INVESTIGATION_SUMMARY =
  'Both alerts come from the liveness probe checking the health endpoint.';
export const SEEDED_INVESTIGATION_NOTE = 'Checked the probe account against the health endpoint.';
export const SEEDED_INVESTIGATION_ATTACHMENT_DESCRIPTION = 'Runbook snippet for the probe';
/** The entities of the hidden `investigation_impact` attachment, in the order they are written. */
export const SEEDED_INVESTIGATION_ENTITIES = [
  {
    id: 'host:gke-prod-cluster-billing-api-7f3a',
    name: 'gke-prod-cluster-billing-api-7f3a',
    type: 'host',
  },
  { id: 'user:liveness-probe', name: 'liveness-probe', type: 'user' },
] as const;
/** The events a trail counts: the note and the visible attachment (the creation event is not one). */
export const SEEDED_INVESTIGATION_EVENT_COUNT = 2;

/**
 * A real Investigation conversation, made by the `ai.conversation.create` step the triage batch
 * uses, then given what a trail reads from it with the real `ai.conversation.add_user_message` and
 * `ai.attachment.add` steps: a note, a visible attachment, the hidden `investigation_impact`
 * attachment that lists the affected entities (its data is validated by the type, so it carries
 * the id, space, conversation and creation time the impact tool writes), and a stored `summary`.
 * Returns its id and the id of the throwaway workflow that made it, so a suite can delete it.
 */
export const createInvestigation = async ({
  kbnClient,
  apiClient,
  headers,
  spaceId,
}: {
  kbnClient: KbnClient;
  apiClient: ApiClientFixture;
  headers: Record<string, string>;
  spaceId: string;
}): Promise<{ conversationId: string; workflowId: string }> => {
  const impactAttachmentId = `impact-${randomUUID()}`;
  const yaml = `name: trails scout investigation ${randomUUID().slice(0, 8)}
enabled: true
triggers:
  - type: manual
steps:
  - name: make_investigation
    type: ai.conversation.create
    with:
      template_id: investigation
      title: Alert Triage - gcp processes
      access_control:
        access_mode: public
      metadata:
        status: open
        description: Seeded by the trails Scout suite
        summary: "${SEEDED_INVESTIGATION_SUMMARY}"
  - name: add_note
    type: ai.conversation.add_user_message
    with:
      conversation_id: "{{ steps.make_investigation.output.conversation_id }}"
      message: "${SEEDED_INVESTIGATION_NOTE}"
  - name: add_attachment
    type: ai.attachment.add
    with:
      conversation_id: "{{ steps.make_investigation.output.conversation_id }}"
      type: text
      render_inline: false
      description: "${SEEDED_INVESTIGATION_ATTACHMENT_DESCRIPTION}"
      data:
        content: Reset the probe account before retrying.
  - name: add_impact
    type: ai.attachment.add
    with:
      conversation_id: "{{ steps.make_investigation.output.conversation_id }}"
      id: ${impactAttachmentId}
      type: investigation_impact
      hidden: true
      data:
        id: ${impactAttachmentId}
        spaceId: ${spaceId}
        conversationId: "{{ steps.make_investigation.output.conversation_id }}"
        createdAt: "${new Date().toISOString()}"
        entities:
${SEEDED_INVESTIGATION_ENTITIES.map(
  ({ id, name, type }) =>
    `          - id: "${id}"\n            name: "${name}"\n            type: ${type}`
).join('\n')}
`;
  const workflow = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: `/s/${spaceId}/api/workflows/workflow`,
    body: { yaml },
  });
  const workflowHeaders = { ...headers, ...COMMON_WORKFLOW_HEADERS };
  const executionId = await runWorkflow(apiClient, workflowHeaders, workflow.data.id, {}, spaceId);
  const execution = await waitForExecution(apiClient, workflowHeaders, executionId, 60000, spaceId);
  if (execution.status !== 'completed') {
    throw new Error(`The investigation workflow ended ${execution.status}`);
  }
  const output = findStepOutput(execution, 'make_investigation') as
    | { conversation_id?: string }
    | undefined;
  if (!output?.conversation_id) {
    throw new Error('The investigation workflow returned no conversation id');
  }
  return { conversationId: output.conversation_id, workflowId: workflow.data.id };
};

/**
 * Removes every execution and step document of a space, the seeded ones and the real runs of the
 * throwaway workflows alike. A suite's space is its own, so this cannot reach another suite's
 * documents; the indexes are shared, so deleting the space alone leaves them behind.
 */
export const deleteSpaceRuns = async (esClient: Client, spaceId: string): Promise<void> => {
  for (const index of [EXECUTIONS_INDEX, STEP_EXECUTIONS_INDEX]) {
    // The engine writes without refreshing, and a delete by query only sees refreshed documents.
    await esClient.indices.refresh({ index, ignore_unavailable: true });
    await esClient.deleteByQuery({
      index,
      refresh: true,
      ignore_unavailable: true,
      conflicts: 'proceed',
      query: { term: { spaceId } },
    });
  }
};

/** Removes the proposals a suite seeded, by id: the proposals index is shared. */
export const deleteProposals = async (esClient: Client, proposalIds: string[]): Promise<void> => {
  await esClient.deleteByQuery({
    index: PROPOSALS_INDEX_ALIAS,
    refresh: true,
    ignore_unavailable: true,
    conflicts: 'proceed',
    query: { ids: { values: proposalIds } },
  });
};
