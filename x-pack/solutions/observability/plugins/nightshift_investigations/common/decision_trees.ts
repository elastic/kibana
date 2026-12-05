/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DecisionEdgeView,
  DecisionTreeCounts,
  DecisionTreeDiff,
  LearningRecord,
} from '@kbn/nightshift-decision-trees';
import type { WikiEntityType, WikiPageStatus } from './wiki';

/**
 * Decision trees live alongside the rest of the Wiki as runbook pages, so they are
 * searchable and browsable with everything else the investigator already reads.
 */
export const DECISION_TREE_ENTITY_TYPE: WikiEntityType = 'runbook';

/**
 * Marks a runbook page as a decision tree.
 *
 * Two independent writers share the Wiki index: the Wiki optimizer, which proposes free-form
 * wiki edits, and the reinforcement agent, which owns decision trees. The prefix is what lets the
 * optimizer leave these pages alone instead of rewriting a Mermaid tree it does not understand.
 */
export const DECISION_TREE_SLUG_PREFIX = 'decision-tree-';

/** Marks a page as one of the reinforcement agent's single-slot learning records. */
export const LEARNING_SLUG_PREFIX = 'learning-';

export const isDecisionTreeSlug = (slug: string): boolean =>
  slug.startsWith(DECISION_TREE_SLUG_PREFIX) && slug.length > DECISION_TREE_SLUG_PREFIX.length;

export const isLearningSlug = (slug: string): boolean =>
  slug.startsWith(LEARNING_SLUG_PREFIX) && slug.length > LEARNING_SLUG_PREFIX.length;

/**
 * True for pages the reinforcement agent owns end to end.
 *
 * These carry validated structure (a Mermaid tree, or a one-slot learning capped at four lines),
 * so the Wiki optimizer must not rewrite them through its free-form edit path.
 */
export const isReinforcementOwnedSlug = (slug: string): boolean =>
  isDecisionTreeSlug(slug) || isLearningSlug(slug);

/**
 * Dedicated Context Engine AI index for decision trees and their learnings.
 *
 * Trees used to live in the Wiki index as runbook pages; they now own this index so the UI can
 * browse version history and per-version diffs without those documents polluting the Wiki.
 */
export const DECISION_TREE_AI_INDEX_ID = 'nightshift-decision-trees';

/** Backing index for {@link DECISION_TREE_AI_INDEX_ID}. Must use the `ai-index-idx-` prefix. */
export const DECISION_TREE_AI_INDEX_DEST = 'ai-index-idx-nightshift-decision-trees';

/** Tag every document in the index carries, so a single term query lists the whole index. */
export const DECISION_TREE_TAG = 'decision-tree';

/**
 * The three document types the index holds, discriminated by `type`:
 * - `decision_tree`      one head document per tree, holding the current markdown
 * - `decision_tree_version` an append-only commit, one per reinforcement turn
 * - `decision_tree_learning` a single-slot learning record
 */
export const DECISION_TREE_DOC_TYPES = [
  'decision_tree',
  'decision_tree_version',
  'decision_tree_learning',
] as const;

export type DecisionTreeDocType = (typeof DECISION_TREE_DOC_TYPES)[number];

/** Reused from Wiki so tentative/established/archived keep one meaning across Nightshift. */
export type DecisionTreeStatus = WikiPageStatus;

export interface DecisionTreeSummary {
  tree_id: string;
  symptom: string;
  title: string;
  status: DecisionTreeStatus;
  version: number;
  node_count: number;
  edge_count: number;
  learning_count: number;
  updated_at: string;
  conversation_id?: string;
  round_id?: string;
  workflow_execution_id?: string;
}

export interface DecisionTreeDetail extends DecisionTreeSummary {
  /** The full markdown file as the agent last wrote it. */
  markdown: string;
  /** The Mermaid block pulled out of {@link markdown}, fences included. */
  mermaid: string;
  /** `<node_id>: <description>` entries for evidence nodes, persisted with the tree. */
  evidence_gatherer_metadata: string[];
  learnings: LearningRecord[];
  /** Visit and reinforcement counts for every node and edge of the current tree. */
  counts: DecisionTreeCounts;
}

export interface DecisionTreeVersionSummary {
  version: number;
  author: string;
  summary: string;
  reinforced: boolean;
  node_count: number;
  edge_count: number;
  learning_count: number;
  created_at: string;
  conversation_id?: string;
  round_id?: string;
  workflow_execution_id?: string;
}

export interface DecisionTreeVersionDetail extends DecisionTreeVersionSummary {
  tree_id: string;
  markdown: string;
  mermaid: string;
  evidence_gatherer_metadata: string[];
  learnings: LearningRecord[];
  /** Counts as they stood when this version was committed. */
  counts: DecisionTreeCounts;
  /** Edges this version's reinforcement confirmed as causal: their reinforced count grew. */
  edges_reinforced: DecisionEdgeView[];
  /** Against the previous version. Absent for v1, which has no predecessor. */
  diff?: DecisionTreeDiff;
}

export interface DecisionTreeStats {
  total: number;
  established: number;
  total_versions: number;
  last_updated?: string;
}

export interface ListDecisionTreesResponse {
  trees: DecisionTreeSummary[];
  stats: DecisionTreeStats;
}

export interface GetDecisionTreeResponse {
  tree: DecisionTreeDetail;
}

export interface ListDecisionTreeVersionsResponse {
  tree_id: string;
  versions: DecisionTreeVersionSummary[];
}

export interface GetDecisionTreeVersionResponse {
  version: DecisionTreeVersionDetail;
}

export interface GetDecisionTreesAvailabilityResponse {
  enabled: boolean;
}
