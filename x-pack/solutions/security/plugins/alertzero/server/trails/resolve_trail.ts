/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { TrailResolution } from '@kbn/alertzero-common';
import type { Proposal } from '@kbn/proposals-common';
import type { WatchWorkflowsManagementClient } from '../services/watches/watch_workflows_management_client';
import type {
  InvestigationRecord,
  ProposalCreationRecord,
  ProposalRecord,
  ReviewRecord,
  TrailSource,
} from './build_trail';
import { buildTrail, isBatchCompleted } from './build_trail';
import type { TrailAlertInput } from './group_alerts';
import { parseAlertTags } from './group_alerts';
import type { AlertDocument } from './readers/alerts_reader';
import { readAlertDocuments } from './readers/alerts_reader';
import type { ClassifyOutput } from './readers/classify_output';
import { classifiedAlertIds } from './readers/classify_output';
import { readInvestigations } from './readers/conversations_reader';
import type { EvidenceRecord } from './readers/evidence_reader';
import { readEvidence } from './readers/evidence_reader';
import type { InvestigationDetails } from './readers/investigation_details_reader';
import { readInvestigationDetails } from './readers/investigation_details_reader';
import {
  BatchExecutionForbiddenError,
  readBatchRun,
  readClassifyOutputs,
  readProposalCreations,
  readReviews,
} from './readers/executions_reader';
import type { BatchRun, ExecutionReaderDeps } from './readers/executions_reader';
import { unavailableFromReadError } from './readers/error_status';
import { readProposals } from './readers/proposals_reader';

export interface TrailDeps {
  management: WatchWorkflowsManagementClient;
  /** Request-scoped: alerts are read with the caller's own privileges. */
  esClient: ElasticsearchClient;
  conversations: ConversationPublicClient;
  getLatestRevisions: (rootIds: string[], spaceId: string) => Promise<Map<string, Proposal>>;
  spaceId: string;
  request: KibanaRequest;
  logger: Logger;
}

export interface ResolveTrailInput {
  batchExecutionId: string;
  focusAlertId?: string;
  /** Earlier batch runs that also triaged the focus alert, when the caller scanned for them. */
  earlierAttempts?: number;
}

const lastOf = (values: readonly string[]): string | undefined => values[values.length - 1];

/**
 * The creator run of each proposal, keyed like `proposals`: the run its review run names as its
 * parent. All the runs are read together, once; a proposal whose review run names no creator has no
 * entry, and a trail with no creator at all costs no read.
 */
const readCreations = async (
  proposals: Map<string, ProposalRecord>,
  reviews: Map<string, ReviewRecord>,
  readerDeps: ExecutionReaderDeps
): Promise<Map<string, ProposalCreationRecord>> => {
  const creatorIdByProposal = new Map<string, string>();
  for (const [proposalId, record] of proposals) {
    const reviewId = record.status === 'ok' ? record.proposal.workflowExecutionId : undefined;
    const review = reviewId === undefined ? undefined : reviews.get(reviewId);
    if (review?.status === 'ok' && review.creationExecutionId !== undefined) {
      creatorIdByProposal.set(proposalId, review.creationExecutionId);
    }
  }

  const creatorRecords = await readProposalCreations([...creatorIdByProposal.values()], readerDeps);
  const creations = new Map<string, ProposalCreationRecord>();
  for (const [proposalId, creatorId] of creatorIdByProposal) {
    const creatorRecord = creatorRecords.get(creatorId);
    if (creatorRecord) creations.set(proposalId, creatorRecord);
  }
  return creations;
};

const readClassifyOutput = async (
  batchExecutionId: string,
  readerDeps: ExecutionReaderDeps
): Promise<ClassifyOutput | undefined> => {
  try {
    return (await readClassifyOutputs([batchExecutionId], readerDeps)).get(batchExecutionId);
  } catch (error) {
    readerDeps.logger.warn(
      `Trail: could not read the classification of execution ${batchExecutionId}: ${error}`
    );
    return undefined;
  }
};

/** `readEvidence` does not throw; if it ever does, the trail still renders with the node unavailable. */
const readEvidenceSafely = async (
  batchExecutionId: string,
  readerDeps: ExecutionReaderDeps
): Promise<EvidenceRecord> => {
  try {
    return await readEvidence(batchExecutionId, readerDeps);
  } catch (error) {
    readerDeps.logger.warn(
      `Trail: could not read the evidence of batch ${batchExecutionId}: ${error}`
    );
    return { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceUnreadable };
  }
};

/**
 * `readInvestigationDetails` does not throw; if it ever does, each Investigation keeps its status and
 * summary and only its entities and activity are absent.
 */
const readInvestigationDetailsSafely = async (
  conversations: ConversationPublicClient,
  ids: string[],
  logger: Logger
): Promise<Map<string, InvestigationDetails>> => {
  try {
    return await readInvestigationDetails(conversations, ids, logger);
  } catch (error) {
    logger.warn(`Trail: could not read the details of ${ids.length} Investigation(s): ${error}`);
    return new Map(
      ids.map((id): [string, InvestigationDetails] => [
        id,
        {
          status: 'unavailable',
          reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable,
        },
      ])
    );
  }
};

/**
 * The Investigations of a trail, each with its entities and activity: the bulk read first, then one
 * read of the conversations that could be read (none, when none could). An Investigation that could
 * not be read is passed on as it is, so its node stays unavailable.
 */
const readInvestigationsWithDetails = async (
  conversations: ConversationPublicClient,
  ids: string[],
  logger: Logger
): Promise<Map<string, InvestigationRecord>> => {
  const records = await readInvestigations(conversations, ids, logger);
  const okIds = [...records].flatMap(([id, record]) => (record.status === 'ok' ? [id] : []));
  if (okIds.length === 0) return records;

  const details = await readInvestigationDetailsSafely(conversations, okIds, logger);
  return new Map(
    [...records].map(([id, record]): [string, InvestigationRecord] => {
      const recordDetails = details.get(id);
      return [
        id,
        record.status === 'ok' && recordDetails !== undefined
          ? { ...record, details: recordDetails }
          : record,
      ];
    })
  );
};

/** Puts each alert's parsed verdict on it; an alert the step did not list gets none. */
const withVerdicts = (
  alerts: TrailAlertInput[],
  classified: ClassifyOutput | undefined
): TrailAlertInput[] => {
  if (!classified) return alerts;
  const verdictsById = new Map(classified.verdicts.map((verdict) => [verdict.alertId, verdict]));
  return alerts.map((alert) => {
    const verdict = verdictsById.get(alert.id);
    if (!verdict) return alert;
    const { classification, confidenceScore, rationale, contributingFactors } = verdict;
    return {
      ...alert,
      verdict: { classification, confidenceScore, rationale, contributingFactors },
    };
  });
};

/**
 * Resolves one batch run into its trail. Every hop after the batch execution is read with the
 * caller's privileges and fails soft: a missing or forbidden Investigation, proposal lookup,
 * review or creator run becomes an `unavailable` node and the trail still renders. Only a batch execution that
 * does not exist (or is forbidden) gives an unavailable resolution.
 */
export const resolveTrail = async (
  { batchExecutionId, focusAlertId, earlierAttempts }: ResolveTrailInput,
  deps: TrailDeps
): Promise<TrailResolution> => {
  const { esClient, conversations, getLatestRevisions, spaceId, logger } = deps;
  const readerDeps: ExecutionReaderDeps = {
    management: deps.management,
    spaceId,
    request: deps.request,
    logger,
  };

  let run: BatchRun | undefined;
  try {
    run = await readBatchRun(batchExecutionId, readerDeps);
  } catch (error) {
    if (error instanceof BatchExecutionForbiddenError) {
      return { kind: 'unavailable', reason: 'forbidden' };
    }
    throw error;
  }
  if (!run) return { kind: 'unavailable', reason: 'not_found' };

  // Only a completed batch has evidence: its classify run and the curated alert fields are read,
  // once, while the rest of the hops are read.
  const withEvidence = isBatchCompleted(run.batch.status);
  const evidenceRead = withEvidence ? readEvidenceSafely(batchExecutionId, readerDeps) : undefined;

  // The batch's alerts are the ones the classify step listed; when it has no output (still
  // running, failed, or listed nothing) the batch's inputs are the only record of them.
  const classified = await readClassifyOutput(batchExecutionId, readerDeps);
  const classifiedIds = classified ? classifiedAlertIds(classified) : [];
  const alertIds = classifiedIds.length > 0 ? classifiedIds : run.inputs.alertIds;
  let alertDocuments: AlertDocument[];
  try {
    // The one read of the batch's alerts; it also takes the curated evidence fields when needed.
    alertDocuments = await readAlertDocuments(esClient, spaceId, alertIds, {
      evidenceFields: withEvidence,
    });
  } catch (error) {
    // Forbidden or a missing alerts index is a typed result; anything else is rethrown unchanged
    // and the route layer maps it to a 500.
    const unavailable = unavailableFromReadError(error, 'the alerts of the batch', logger);
    if (unavailable) return unavailable;
    throw error;
  }
  const alerts = withVerdicts(
    alertDocuments.map(({ alert }) => alert),
    classified
  );
  const alertEvidenceFields = withEvidence
    ? new Map(
        alertDocuments.flatMap(({ alert, evidenceFields }) =>
          evidenceFields === undefined ? [] : [[alert.id, evidenceFields] as const]
        )
      )
    : undefined;

  // Only the latest chain of each alert is drawn, so only its latest ids are read.
  const parsedTags = alerts.map(({ tags }) => parseAlertTags(tags));
  const proposalIds = parsedTags.flatMap(({ proposalIds: ids }) => lastOf(ids) ?? []);
  const taggedInvestigationIds = parsedTags.flatMap(
    ({ investigationIds }) => lastOf(investigationIds) ?? []
  );

  const proposals = await readProposals(getLatestRevisions, proposalIds, spaceId, logger);
  const proposalSummaries = [...proposals.values()].flatMap((record) =>
    record.status === 'ok' ? [record.proposal] : []
  );
  // `buildTrail` tells a minted proposal from a joined one through the proposal's own Investigation.
  const investigationIds = [
    ...taggedInvestigationIds,
    ...proposalSummaries.flatMap(({ conversationId }) => conversationId ?? []),
  ];
  const reviewExecutionIds = proposalSummaries.flatMap(
    ({ workflowExecutionId }) => workflowExecutionId ?? []
  );

  const [investigations, reviews] = await Promise.all([
    readInvestigationsWithDetails(conversations, investigationIds, logger),
    readReviews(reviewExecutionIds, readerDeps),
  ]);

  const creations = await readCreations(proposals, reviews, readerDeps);

  const source: TrailSource = {
    batch: run.batch,
    alerts,
    investigations,
    proposals,
    reviews,
    creations,
    evidence: await evidenceRead,
    alertEvidenceFields,
    focusAlertId,
    earlierAttempts,
  };
  return { kind: 'trail', trail: buildTrail(source) };
};
