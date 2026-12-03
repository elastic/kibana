/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DecisionTreeValidationError,
  extractMermaid,
  parseMermaidDecisionTree,
  resolveEdgeRefs,
  symptomSlugFromTreeId,
} from '@kbn/nightshift-decision-trees';
import type { DecisionEdgeRef, DecisionTreeView } from '@kbn/nightshift-decision-trees';
import type { PathStep, SubmitArguments, TraversalSubmission } from './types';

const SUBMIT_TOOL = 'nightshift_submit_optimizer_result';

/**
 * A hypothesis the investigator marked `confirmed`, in a JSON or YAML-like status field. A confirmed
 * hypothesis is what makes a path causal.
 */
const CONFIRMED_CAUSE_RE = /"status"\s*:\s*"confirmed"|\bstatus:\s*['"]?confirmed\b/i;

/** True when the investigator response confirms a cause, so the submit must carry a causal path. */
export const confirmsCause = (response: string): boolean => CONFIRMED_CAUSE_RE.test(response);

/** The submit tool accepts a bare slug for the `symptom:<slug>` tree, so compare by slug. */
const namesTree = (named: string | undefined, treeId: string): boolean =>
  !named || symptomSlugFromTreeId(named) === symptomSlugFromTreeId(treeId);

/** True when `treeId` is the round's seeded tree. A live run seeds none. */
export const isSeededTree = (seededId: string | undefined, treeId: string): boolean =>
  Boolean(seededId) && namesTree(seededId, treeId);

/**
 * A submit naming no tree applies to every tree. One that names only other trees, like a retry of
 * a tree rejected earlier, says nothing about `treeId`.
 */
const addressesTree = (submission: SubmitArguments, treeId: string): boolean => {
  const entries = [...(submission.symptom_trees ?? []), ...(submission.traversals ?? [])];
  return entries.length === 0 || entries.some((entry) => namesTree(entry.tree_id, treeId));
};

/**
 * Keeps the submits that address `treeId`, narrowed to its merges and traversals, so the last
 * submit graded for a tree is the last one that named it.
 */
export const submissionsForTree = (
  submissions: SubmitArguments[],
  treeId: string
): SubmitArguments[] =>
  submissions
    .filter((submission) => addressesTree(submission, treeId))
    .map((submission) => ({
      ...submission,
      symptom_trees: (submission.symptom_trees ?? []).filter((tree) =>
        namesTree(tree.tree_id, treeId)
      ),
      traversals: (submission.traversals ?? []).filter((traversal) =>
        namesTree(traversal.tree_id, treeId)
      ),
    }));

/**
 * The submits for the graded trees: one tree's list, or each tree's list keyed by tree id when the
 * run touched several, so a reader sees every tree's arguments next to its markdown.
 */
export const submissionsForTrees = (
  submissions: SubmitArguments[],
  treeIds: string[]
): SubmitArguments[] | Record<string, SubmitArguments[]> => {
  if (treeIds.length === 0) return submissions;
  if (treeIds.length === 1) return submissionsForTree(submissions, treeIds[0]);
  return Object.fromEntries(
    treeIds.map((treeId) => [treeId, submissionsForTree(submissions, treeId)])
  );
};

const carriesCausalPath = (submission: SubmitArguments, treeId: string): boolean =>
  traversalsForTree(submission, treeId).some(
    (traversal) => (traversal.causal_path ?? []).length > 0
  );

/**
 * Whether the run reinforced `treeId`: the stored counts when the task read them, otherwise
 * whether any submit set a causal path on it. A later submit without one does not undo it.
 */
export const reinforcesTree = (
  submissions: SubmitArguments[],
  treeId: string,
  reinforced?: boolean
): boolean => reinforced ?? submissions.some((submission) => carriesCausalPath(submission, treeId));

/**
 * The submit the code check grades for `treeId`: the last one with a traversal for it, so a
 * redundant submit without a traversal does not hide the one that walked the tree.
 */
export const gradedSubmission = (
  submissions: SubmitArguments[],
  treeId: string
): SubmitArguments | undefined =>
  submissions.filter((submission) => traversalsForTree(submission, treeId).length > 0).at(-1) ??
  submissions.at(-1);

/** Tree ids named on one submit call, in first-seen order. */
export const treeIdsInSubmission = (submission: SubmitArguments | undefined): string[] => {
  const ids = [
    ...(submission?.traversals ?? []).map((traversal) => traversal.tree_id),
    ...(submission?.symptom_trees ?? []).map((tree) => tree.tree_id),
  ].filter((id): id is string => Boolean(id));
  return [...new Set(ids)];
};

/** Parses the reinforce step's `submissions_json`. A bad payload is no submissions. */
export const parseSubmissions = (json: string | undefined): SubmitArguments[] => {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as SubmitArguments[]) : [];
  } catch {
    return [];
  }
};

/** The tree as stored, or undefined when the markdown has no Mermaid diagram. */
export const parseTreeMarkdown = (
  markdown: string | undefined,
  treeId: string
): DecisionTreeView | undefined => {
  if (!markdown) return undefined;
  try {
    return parseMermaidDecisionTree(extractMermaid(markdown), treeId);
  } catch {
    return undefined;
  }
};

const stepId = (step: PathStep): string | undefined => {
  if (typeof step === 'string' && step.length > 0) return step;
  if (step && typeof step === 'object' && step.id) return step.id;
  return undefined;
};

/**
 * A path is node ids in order. Consecutive ids are one edge. A step with no id, or a single id,
 * does not name an edge.
 */
const walkEdges = (
  steps: PathStep[] | undefined,
  label: string,
  treeId: string
): { refs: DecisionEdgeRef[]; problems: string[] } => {
  if (!steps || steps.length === 0) return { refs: [], problems: [] };
  const problems: string[] = [];
  const ids: Array<string | undefined> = steps.map((step, index) => {
    const id = stepId(step);
    if (!id) problems.push(`${label} for ${treeId} step ${index + 1} is missing a node id.`);
    return id;
  });
  if (problems.length > 0) return { refs: [], problems };
  if (ids.length === 1) {
    return {
      refs: [],
      problems: [`${label} for ${treeId} names no edge. List at least two node ids.`],
    };
  }
  const refs: DecisionEdgeRef[] = [];
  for (let index = 1; index < ids.length; index++) {
    const source = ids[index - 1];
    const target = ids[index];
    if (!source || !target) continue;
    const step = steps[index];
    const condition = typeof step === 'string' ? undefined : step.condition;
    refs.push({
      source_node_id: source,
      target_node_id: target,
      ...(condition ? { condition } : {}),
    });
  }
  return { refs, problems };
};

const formatArguments = (submission: SubmitArguments): string =>
  JSON.stringify(
    {
      summary: submission.summary ?? '',
      symptom_trees: submission.symptom_trees ?? [],
      traversals: submission.traversals ?? [],
    },
    null,
    2
  );

/**
 * Structural check of the submits for this tree against the investigation response, the tree
 * before the run, and the tree after it. The paths are read from `gradedSubmission`. A score of 1
 * means the agent passed a traversal for this tree, the visit path is non-empty, the tree was
 * reinforced only when the response confirms a cause, and declared merges agree with the two
 * trees. With `requireMerge` a submit must declare a merge, and with `requireCausalPath` a
 * confirmed response must reinforce the tree; both are round-level rules the caller sets for the
 * seeded tree only. `written` and `reinforced` are what the run's stored writes show: a tree the
 * run never wrote fails, and without `reinforced` a causal path on any submit counts. A merge or
 * causal path from an earlier submit than the graded one counts only when it holds on the
 * submitted tree. Whether those merges and paths are the right ones for the investigation is the
 * LLM judge's job.
 */
export const gradeSubmissions = ({
  submissions,
  prior,
  submitted,
  response,
  requireMerge = false,
  requireCausalPath = true,
  written,
  reinforced,
}: {
  submissions: SubmitArguments[];
  prior: DecisionTreeView | undefined;
  submitted: DecisionTreeView | undefined;
  response: string;
  requireMerge?: boolean;
  requireCausalPath?: boolean;
  written?: boolean;
  reinforced?: boolean;
}): { score: 0 | 1; explanation: string } => {
  if (submissions.length === 0) {
    return {
      score: 0,
      explanation: `The reinforcement agent did not call ${SUBMIT_TOOL}.`,
    };
  }

  const treeId = submitted?.tree_id ?? prior?.tree_id;
  const primary =
    (treeId && gradedSubmission(submissions, treeId)) || submissions[submissions.length - 1];
  const problems: string[] = [];
  if (!submitted || !treeId) {
    problems.push('The submitted tree could not be parsed.');
  } else {
    if (written === false) {
      problems.push(`The run saved nothing to ${treeId}; every submit for it was rejected.`);
    }
    problems.push(...traversalProblems(primary, treeId));
    problems.push(...mergeProblems(primary, prior, submitted));
    problems.push(...pathProblems(primary, submitted));
    problems.push(
      ...causalPathProblems({
        submissions,
        primary,
        treeId,
        submitted,
        response,
        requireCausalPath,
        reinforced,
      })
    );
    // An earlier declaration that disagrees with the submitted tree was rejected or undone, so it
    // is neither credited nor reported. The graded submit's own merges are checked above.
    const creditedMerge = submissions.some(
      (submission) =>
        declaresMerge(submission, treeId) &&
        mergeProblems(submission, prior, submitted).length === 0
    );
    if (requireMerge && !creditedMerge) {
      problems.push(`This round folds duplicate nodes in ${treeId}, but merged_nodes is empty.`);
    }
  }

  const rendered = `Graded ${SUBMIT_TOOL} arguments:\n${formatArguments(primary)}`;
  if (problems.length > 0) {
    return { score: 0, explanation: `${problems.join('\n')}\n\n${rendered}` };
  }
  return {
    score: 1,
    explanation: `Submit arguments are consistent with the prior and submitted trees.\n\n${rendered}`,
  };
};

const declaresMerge = (submission: SubmitArguments, treeId: string): boolean =>
  (submission.symptom_trees ?? []).some((tree) => {
    if (!namesTree(tree.tree_id, treeId)) return false;
    return (tree.merged_nodes ?? []).some(
      (merge) => (merge.from ?? []).length > 0 && Boolean(merge.into)
    );
  });

const traversalsForTree = (submission: SubmitArguments, treeId: string): TraversalSubmission[] =>
  (submission.traversals ?? []).filter((traversal) => namesTree(traversal.tree_id, treeId));

/** The submit has to name the path this round followed. */
const traversalProblems = (submission: SubmitArguments, treeId: string): string[] => {
  const traversals = traversalsForTree(submission, treeId);
  if (traversals.length === 0) {
    return [`The submit has no traversal for ${treeId}.`];
  }
  const problems: string[] = [];
  for (const traversal of traversals) {
    if ((traversal.visited_path ?? []).length === 0) {
      problems.push(`visited_path for ${treeId} is empty.`);
    }
    problems.push(
      ...walkEdges(traversal.visited_path, 'visited_path', treeId).problems,
      ...walkEdges(traversal.causal_path, 'causal_path', treeId).problems
    );
  }
  return problems;
};

/**
 * The tree is reinforced only when the response confirmed a cause, and with `requireCausalPath` a
 * confirmed cause must reinforce it. A causal path from another submit than the graded one must
 * resolve and carry ✅ on the submitted tree.
 */
const causalPathProblems = ({
  submissions,
  primary,
  treeId,
  submitted,
  response,
  requireCausalPath,
  reinforced,
}: {
  submissions: SubmitArguments[];
  primary: SubmitArguments;
  treeId: string;
  submitted: DecisionTreeView;
  response: string;
  requireCausalPath: boolean;
  reinforced: boolean | undefined;
}): string[] => {
  const confirmed = confirmsCause(response);
  const wasReinforced = reinforcesTree(submissions, treeId, reinforced);
  if (!confirmed) {
    if (!wasReinforced) return [];
    return reinforced === undefined
      ? [`The response does not confirm a cause, but causal_path for ${treeId} is set.`]
      : [`The response does not confirm a cause, but the run reinforced ${treeId}.`];
  }
  if (!wasReinforced) {
    if (!requireCausalPath) return [];
    return reinforced === undefined
      ? [`The response confirms a cause, but causal_path for ${treeId} is empty.`]
      : [`The response confirms a cause, but the run did not reinforce ${treeId}.`];
  }
  // The graded submit's own causal path is already checked with its other paths.
  const results = submissions
    .filter((submission) => carriesCausalPath(submission, treeId))
    .map((source) => (source === primary ? [] : causalPathOnSubmitted(source, treeId, submitted)));
  // A reinforced tree passes when any submitted causal path holds, since a rejected retry's path
  // never took effect. Without the counts, only the last causal path is trusted.
  if (reinforced === true && results.some((problems) => problems.length === 0)) return [];
  return results[results.length - 1] ?? [];
};

/** Problems with a submit's causal path on the submitted tree: it must resolve and carry ✅. */
const causalPathOnSubmitted = (
  source: SubmitArguments,
  treeId: string,
  submitted: DecisionTreeView
): string[] =>
  traversalsForTree(source, treeId).flatMap((traversal) => {
    const causal = walkEdges(traversal.causal_path, 'causal_path', treeId);
    return [
      ...causal.problems,
      ...unresolved(submitted, causal.refs, 'causal_path'),
      ...unmarkedCausal(submitted, causal.refs),
    ];
  });

const mergeProblems = (
  submission: SubmitArguments,
  prior: DecisionTreeView | undefined,
  submitted: DecisionTreeView
): string[] => {
  const problems: string[] = [];
  if (!prior) {
    const declared = (submission.symptom_trees ?? []).some(
      (tree) => namesTree(tree.tree_id, submitted.tree_id) && (tree.merged_nodes ?? []).length > 0
    );
    return declared
      ? ['merged_nodes were declared, but this round has no prior tree to merge.']
      : [];
  }
  const priorIds = new Set(prior.nodes.map((node) => node.node_id));
  const submittedIds = new Set(submitted.nodes.map((node) => node.node_id));
  const absorbed = new Set<string>();

  for (const tree of submission.symptom_trees ?? []) {
    if (!namesTree(tree.tree_id, prior.tree_id)) {
      problems.push(
        `symptom_trees names ${tree.tree_id}, but this round's tree is ${prior.tree_id}.`
      );
    }
    for (const merge of tree.merged_nodes ?? []) {
      const into = merge.into;
      if (!into || !submittedIds.has(into)) {
        problems.push(
          `merged_nodes.into ${into || '(missing)'} is not a node of the submitted tree.`
        );
        continue;
      }
      for (const from of merge.from ?? []) {
        if (absorbed.has(from)) problems.push(`Node ${from} is listed in more than one merge.`);
        absorbed.add(from);
        if (from === into) problems.push(`Node ${from} is merged into itself.`);
        if (!priorIds.has(from))
          problems.push(`merged_nodes.from ${from} is not in the prior tree.`);
        if (submittedIds.has(from)) {
          problems.push(`merged_nodes.from ${from} is still in the submitted tree.`);
        }
      }
    }
  }

  return problems;
};

const pathProblems = (submission: SubmitArguments, submitted: DecisionTreeView): string[] => {
  const problems: string[] = [];
  for (const traversal of submission.traversals ?? []) {
    if (!namesTree(traversal.tree_id, submitted.tree_id)) {
      problems.push(
        `traversals names ${traversal.tree_id}, but this round's tree is ${submitted.tree_id}.`
      );
    }
    const visited = walkEdges(traversal.visited_path, 'visited_path', submitted.tree_id);
    const causal = walkEdges(traversal.causal_path, 'causal_path', submitted.tree_id);
    problems.push(
      ...visited.problems,
      ...causal.problems,
      ...unresolved(submitted, visited.refs, 'visited_path'),
      ...unresolved(submitted, causal.refs, 'causal_path'),
      ...unmarkedCausal(submitted, causal.refs)
    );
  }
  return problems;
};

const unresolved = (tree: DecisionTreeView, refs: DecisionEdgeRef[], label: string): string[] => {
  if (refs.length === 0) return [];
  try {
    resolveEdgeRefs(tree, refs);
    return [];
  } catch (error) {
    const message = error instanceof DecisionTreeValidationError ? error.message : String(error);
    return [`${label} does not match the submitted tree: ${message}`];
  }
};

const unmarkedCausal = (tree: DecisionTreeView, refs: DecisionEdgeRef[]): string[] => {
  if (refs.length === 0) return [];
  let edges;
  try {
    edges = resolveEdgeRefs(tree, refs);
  } catch {
    return [];
  }
  const unmarked = edges.filter((edge) => !edge.is_taken);
  if (unmarked.length === 0) return [];
  return [
    `causal_path edges must carry ✅: ${unmarked
      .map((edge) => `${edge.source_node_id} --> ${edge.target_node_id}`)
      .join(', ')}`,
  ];
};
