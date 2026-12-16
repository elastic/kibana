/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  CONVERSATION_QUEUE_LABELS,
  toPlainSummary,
  type Investigation,
} from '@kbn/agentic-investigations-common';
import type {
  InvestigationSeverity,
  InvestigationSummary,
} from '@kbn/agentic-investigations-plugin/common';
import type { InvestigationRunStatus } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import type { QueueStatus } from './queue_state';

const UNTITLED = i18n.translate('xpack.alertzero.investigations.row.untitled', {
  defaultMessage: 'Untitled investigation',
});

/** The order pending proposals read in: the most urgent category first. */
const CATEGORY_ORDER: readonly string[] = ['respond', 'investigate', 'configure'];

const KNOWN_CATEGORY_LABELS: Readonly<Record<string, string>> = CONVERSATION_QUEUE_LABELS;

export interface PendingProposalCategory {
  category: string;
  label: string;
  count: number;
}

export type QueueRunStatus = 'investigating' | InvestigationRunStatus;

/** What one row of the queue shows. */
export interface InvestigationRow {
  /** The conversation id. */
  id: string;
  agentId: string;
  title: string;
  /** One line of plain text under the title. */
  description?: string;
  status: QueueStatus;
  /** The stored status, which is what a status change sets. */
  metadataStatus: 'open' | 'closed';
  severity?: InvestigationSeverity;
  pendingProposals: PendingProposalCategory[];
  /** Absent when the caller may not read proposals. */
  pendingProposalCount?: number;
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  /** The names (or ids) of the impacted entities, each once. */
  entities: string[];
  /**
   * `investigating` while a worker is still running for an open investigation; otherwise how its
   * latest run ended when it did not finish. Absent when there is nothing to say about the run.
   */
  runStatus?: QueueRunStatus;
  /** The worker has produced nothing to show yet, so there is no meaningful update time. */
  isAwaitingFirstResult: boolean;
}

/** A category's label: the queue's own for the known ones, otherwise its id made readable. */
export const getProposalCategoryLabel = (category: string): string => {
  if (Object.hasOwn(KNOWN_CATEGORY_LABELS, category)) {
    return KNOWN_CATEGORY_LABELS[category];
  }
  const words = category.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : category;
};

const categoryRank = (category: string): number => {
  const rank = CATEGORY_ORDER.indexOf(category);
  return rank === -1 ? CATEGORY_ORDER.length : rank;
};

/** Orders categories for display: the known ones by urgency, then the rest by name. */
export const compareProposalCategories = (left: string, right: string): number =>
  categoryRank(left) - categoryRank(right) || left.localeCompare(right);

export const toPendingProposals = (
  byCategory: Record<string, number> | undefined
): PendingProposalCategory[] =>
  Object.entries(byCategory ?? {})
    .filter(([, count]) => count > 0)
    .sort(([left], [right]) => compareProposalCategories(left, right))
    .map(([category, count]) => ({ category, label: getProposalCategoryLabel(category), count }));

export const toQueueStatus = ({
  metadata,
  in_progress: inProgress,
}: Pick<InvestigationSummary, 'metadata' | 'in_progress'>): QueueStatus => {
  if (metadata.status === 'closed') {
    return 'closed';
  }
  return inProgress ? 'in_progress' : 'open';
};

/**
 * "No first result yet": the worker is still running and has neither proposed an action nor
 * written a summary. Until then the row has nothing but its trigger to show.
 */
export const isAwaitingFirstResult = ({
  in_progress: inProgress,
  pending_proposal_count: pendingProposalCount,
  metadata,
}: Pick<InvestigationSummary, 'in_progress' | 'pending_proposal_count' | 'metadata'>): boolean =>
  inProgress && (pendingProposalCount ?? 0) === 0 && !metadata.summary;

const getTitle = (investigation: InvestigationSummary): string => {
  const title = investigation.title.trim();
  if (title && !investigation.title_pending) {
    return title;
  }
  // Agent Builder has not written the title yet: the first subject says what it is about.
  const subjectSummary = investigation.subjects.find(({ summary }) => summary?.trim())?.summary;
  return subjectSummary?.trim() || UNTITLED;
};

/** A running worker wins over how an earlier run ended; a closed investigation has no run status. */
export const toRunStatus = ({
  metadata,
  in_progress: inProgress,
  run_status: runStatus,
}: Pick<InvestigationSummary, 'metadata' | 'in_progress' | 'run_status'>):
  | QueueRunStatus
  | undefined => {
  if (metadata.status === 'closed') {
    return undefined;
  }
  return inProgress ? 'investigating' : runStatus;
};

/** The impacted entities as the Scope column and filter name them: by name, or id without one. */
export const toScopeEntities = (impact: InvestigationSummary['impact']): string[] =>
  Array.from(
    new Set(
      (impact?.entities ?? []).flatMap(({ id, name }) => {
        const label = name?.trim() || id.trim();
        return label ? [label] : [];
      })
    )
  );

/** Maps an investigation from the list API to what its row shows. */
export const toInvestigationRow = (investigation: InvestigationSummary): InvestigationRow => {
  const { metadata } = investigation;
  const description = metadata.summary ? toPlainSummary(metadata.summary) : '';

  return {
    id: investigation.id,
    agentId: investigation.agent_id,
    title: getTitle(investigation),
    description: description || undefined,
    status: toQueueStatus(investigation),
    metadataStatus: metadata.status === 'closed' ? 'closed' : 'open',
    severity: metadata.severity,
    pendingProposals: toPendingProposals(investigation.pending_proposals_by_category),
    pendingProposalCount: investigation.pending_proposal_count,
    createdAt: investigation.created_at,
    updatedAt: investigation.updated_at,
    assignees: metadata.assignees ?? [],
    entities: toScopeEntities(investigation.impact),
    runStatus: toRunStatus(investigation),
    isAwaitingFirstResult: isAwaitingFirstResult(investigation),
  };
};

/**
 * The row as the shared close-investigation modal takes it. The modal reads only the conversation
 * id; the rest satisfies the card model it is typed against.
 */
export const toCloseModalInvestigation = (row: InvestigationRow): Investigation => ({
  id: row.id,
  conversationId: row.id,
  template_id: 'investigation',
  title: row.title,
  createdAt: row.createdAt,
  worker_execution_ids: [],
  severity: row.severity,
  assignees: row.assignees,
  conversationStatus: row.metadataStatus,
  pendingProposalCount: row.pendingProposalCount ?? 0,
  events: [],
});
