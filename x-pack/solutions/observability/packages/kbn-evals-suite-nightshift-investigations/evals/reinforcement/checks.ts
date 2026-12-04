/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DECISION_NODE_TYPES,
  DecisionTreeValidationError,
  decisionEdgeKey,
  resolveEdgeRefs,
} from '@kbn/nightshift-decision-trees';
import type { DecisionEdgeView, DecisionTreeView } from '@kbn/nightshift-decision-trees';
import {
  declaresMerge,
  isSeededTree,
  parseTreeMarkdown,
  submissionsForTree,
  walkEdges,
} from './arguments';
import type { PathStep, ReinforcementTaskOutput, SubmitArguments } from './types';

export interface CheckResult {
  score: 0 | 1;
  explanation: string;
}

export interface CheckContext {
  output: ReinforcementTaskOutput;
  /** The round's seeded tree, or undefined when the round created a new one. */
  seededTreeId: string | undefined;
  /** Whether the round confirmed a root cause. */
  causalConfirmed: boolean;
  /** End nodes of the seeded tree that hold the confirmed cause (`metadata.causal_end_node_ids`). */
  causalEndNodeIds?: readonly string[];
}

type GradedTree = NonNullable<ReinforcementTaskOutput['trees']>[number];

/** One graded tree with its parsed versions and the submits that address it. */
interface TreeState {
  treeId: string;
  priorMermaid: string | undefined;
  prior: DecisionTreeView | undefined;
  submitted: DecisionTreeView | undefined;
  submissions: SubmitArguments[];
  /** Non-empty causal paths on the last submit that names this tree. */
  causalPaths: PathStep[][];
  /** The round created this tree or changed its content. */
  edited: boolean;
}

const pass = (explanation: string): CheckResult => ({ score: 1, explanation });

const fail = (...problems: string[]): CheckResult => ({
  score: 0,
  explanation: problems.join('\n'),
});

const result = (problems: string[], passed: string): CheckResult =>
  problems.length > 0 ? fail(...problems) : pass(passed);

/** Trees the task graded, seeded tree first; falls back to the single tree on older outputs. */
export const gradedTrees = (output: ReinforcementTaskOutput): GradedTree[] => {
  if (output.trees?.length) return output.trees;
  if (!output.tree_id) return [];
  return [
    {
      tree_id: output.tree_id,
      prior_mermaid: output.prior_mermaid,
      submitted_mermaid: output.submitted_mermaid,
    },
  ];
};

const treeState = (output: ReinforcementTaskOutput, tree: GradedTree): TreeState => {
  const submissions = submissionsForTree(output.submissions, tree.tree_id);
  return {
    treeId: tree.tree_id,
    priorMermaid: tree.prior_mermaid || undefined,
    prior: parseTreeMarkdown(tree.prior_mermaid, tree.tree_id),
    submitted: parseTreeMarkdown(tree.submitted_mermaid, tree.tree_id),
    submissions,
    causalPaths: (submissions.at(-1)?.traversals ?? [])
      .map((traversal) => traversal.causal_path ?? [])
      .filter((path) => path.length > 0),
    edited: !tree.prior_mermaid || tree.submitted_mermaid !== tree.prior_mermaid,
  };
};

const formatEdge = ({
  source_node_id: source,
  target_node_id: target,
  condition,
}: DecisionEdgeView) =>
  condition ? `${source} -->|${condition}| ${target}` : `${source} --> ${target}`;

const NODE_PAIR_SEPARATOR = '\u0000';

/** The ordered node pair an edge joins, whatever its condition. */
const nodePair = (source: string, target: string): string =>
  [source, target].join(NODE_PAIR_SEPARATOR);

/**
 * Each node a submit for this tree folded away, mapped to the node that finally absorbed it. Folds
 * chain across attempts (E2 into E3, then E3 into E4, maps E2 to E4). Only folds the submitted tree
 * shows count: the removed node is gone and its final absorbing node is there. A merge a rejected
 * attempt proposed but the final tree does not carry out is ignored.
 */
const mergeTargets = (
  submissions: SubmitArguments[],
  submitted: DecisionTreeView | undefined
): Map<string, string> => {
  const present = new Set((submitted?.nodes ?? []).map(({ node_id: nodeId }) => nodeId));
  const declared = new Map<string, string>();
  for (const submission of submissions) {
    for (const tree of submission.symptom_trees ?? []) {
      for (const { from, into } of tree.merged_nodes ?? []) {
        if (!into) continue;
        for (const id of from ?? []) if (id !== into) declared.set(id, into);
      }
    }
  }
  const finalTarget = (id: string): string => {
    const seen = new Set([id]);
    let target = declared.get(id) ?? id;
    // A node still in the tree absorbed the fold; a later link from it was never carried out.
    while (!present.has(target) && declared.has(target) && !seen.has(target)) {
      seen.add(target);
      target = declared.get(target) ?? target;
    }
    return target;
  };
  const targets = new Map<string, string>();
  for (const id of declared.keys()) {
    const target = finalTarget(id);
    if (target !== id && !present.has(id) && present.has(target)) targets.set(id, target);
  }
  return targets;
};

/** The edge with each endpoint moved through the merges. */
const remapEdge = (
  edge: DecisionEdgeView,
  merges: ReadonlyMap<string, string>
): DecisionEdgeView => ({
  ...edge,
  source_node_id: merges.get(edge.source_node_id) ?? edge.source_node_id,
  target_node_id: merges.get(edge.target_node_id) ?? edge.target_node_id,
});

const edgePair = ({ source_node_id: source, target_node_id: target }: DecisionEdgeView): string =>
  nodePair(source, target);

/**
 * How many distinct edges join each node pair. Repeated edge lines, and prior edges a merge folded
 * onto one edge, count once.
 */
const edgesPerPair = (edges: DecisionEdgeView[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const edge of new Map(edges.map((item) => [decisionEdgeKey(item), item])).values()) {
    counts.set(edgePair(edge), (counts.get(edgePair(edge)) ?? 0) + 1);
  }
  return counts;
};

interface ResolvedPath {
  firstNodeId?: string;
  lastNodeId?: string;
  problems: string[];
}

const resolvePath = (tree: DecisionTreeView, steps: PathStep[]): ResolvedPath => {
  const { refs, problems } = walkEdges(steps, 'causal_path', tree.tree_id);
  if (problems.length > 0) return { problems };
  try {
    resolveEdgeRefs(tree, refs);
  } catch (error) {
    const message = error instanceof DecisionTreeValidationError ? error.message : String(error);
    return { problems: [`causal_path does not match the submitted tree: ${message}`] };
  }
  return {
    firstNodeId: refs[0]?.source_node_id,
    lastNodeId: refs.at(-1)?.target_node_id,
    problems: [],
  };
};

const unparsed = (treeId: string): string => `${treeId}: the submitted tree could not be parsed.`;

const NO_TREE_CREATED = 'No tree was seeded, and the round created no tree.';

/** Every graded tree parses, and every tree the round created or edited has a node of each type. */
export const checkWellFormedTrees = ({ output, seededTreeId }: CheckContext): CheckResult => {
  const states = gradedTrees(output).map((tree) => treeState(output, tree));
  if (states.length === 0) {
    return seededTreeId ? pass('The round graded no tree.') : fail(NO_TREE_CREATED);
  }
  const problems = states.flatMap((state) => {
    const { treeId, submitted, edited } = state;
    if (!submitted) return [unparsed(treeId)];
    const missing = edited
      ? DECISION_NODE_TYPES.filter(
          (type) => !submitted.nodes.some((node) => node.node_type === type)
        )
      : [];
    return missing.length > 0 ? [`${treeId} has no ${missing.join(', ')} node.`] : [];
  });
  return result(
    problems,
    `Every graded tree parses and has the node types it needs (${states
      .map(({ treeId }) => treeId)
      .join(', ')}).`
  );
};

/** A confirmed round declares a walk from a symptom to an end node along the tree's edges. */
/**
 * The expected end nodes, plus any node one of them was merged into. A merge counts only when the
 * submitted tree reflects it: the merged node is gone and its target is there.
 */
const expectedEnds = (
  causalEndNodeIds: readonly string[],
  submissions: SubmitArguments[],
  treeId: string,
  submitted: DecisionTreeView
): Set<string> => {
  const inTree = new Set(submitted.nodes.map((node) => node.node_id));
  const ends = new Set(causalEndNodeIds);
  const merges = submissions.flatMap((submission) =>
    (submission.symptom_trees ?? [])
      .filter((tree) => isSeededTree(tree.tree_id, treeId))
      .flatMap((tree) => tree.merged_nodes ?? [])
  );
  for (let added = true; added;) {
    added = false;
    for (const { from = [], into } of merges) {
      const merged = from.filter((nodeId) => ends.has(nodeId) && !inTree.has(nodeId));
      if (into && inTree.has(into) && !ends.has(into) && merged.length > 0) {
        ends.add(into);
        added = true;
      }
    }
  }
  return ends;
};

/**
 * A confirmed causal path must end at one of the round's expected end nodes (or a node it was
 * merged into), or at a node the run added: a prior end node outside the list is the wrong cause.
 */
const wrongEndProblems = (
  { treeId, prior, submitted, submissions }: TreeState,
  lastNodeId: string | undefined,
  causalEndNodeIds: readonly string[] | undefined
): string[] => {
  if (!causalEndNodeIds?.length || !prior || !submitted || !lastNodeId) return [];
  if (expectedEnds(causalEndNodeIds, submissions, treeId, submitted).has(lastNodeId)) return [];
  if (!prior.nodes.some((node) => node.node_id === lastNodeId)) return [];
  return [
    `${treeId}: causal_path ends at ${lastNodeId}, but this round's cause is at ${causalEndNodeIds.join(
      ' or '
    )}.`,
  ];
};

const confirmedPathProblems = (
  state: TreeState,
  causalEndNodeIds?: readonly string[]
): string[] => {
  const { treeId, submitted, causalPaths } = state;
  if (!submitted) return [unparsed(treeId)];
  if (causalPaths.length === 0) {
    return [`${treeId}: the round confirmed a cause, but causal_path is empty.`];
  }
  const nodeType = (nodeId: string | undefined) =>
    submitted.nodes.find((node) => node.node_id === nodeId)?.node_type;
  return causalPaths.flatMap((steps) => {
    const { firstNodeId, lastNodeId, problems } = resolvePath(submitted, steps);
    if (problems.length > 0) return problems.map((problem) => `${treeId}: ${problem}`);
    return [
      ...(nodeType(firstNodeId) !== 'symptom'
        ? [`${treeId}: causal_path starts at ${firstNodeId}, not at a symptom node.`]
        : []),
      ...(nodeType(lastNodeId) !== 'end'
        ? [`${treeId}: causal_path ends at ${lastNodeId}, not at an end node.`]
        : []),
      ...wrongEndProblems(state, lastNodeId, causalEndNodeIds),
    ];
  });
};

/**
 * A confirmed round declares a causal path on the seeded tree (or, with no seed, on a tree the run
 * wrote) that runs from a symptom to an end node along edges of that tree; an unconfirmed round
 * declares no causal path on any tree.
 */
export const checkCausalPathDeclared = ({
  output,
  seededTreeId,
  causalConfirmed,
  causalEndNodeIds,
}: CheckContext): CheckResult => {
  const trees = gradedTrees(output);
  const seeded = seededTreeId
    ? trees.find((tree) => isSeededTree(seededTreeId, tree.tree_id))
    : undefined;
  if (seededTreeId && !seeded) return fail(`The seeded tree ${seededTreeId} was not graded.`);
  if (trees.length === 0) return fail(NO_TREE_CREATED);

  if (!causalConfirmed) {
    const problems = trees
      .map((tree) => treeState(output, tree))
      .filter(({ causalPaths }) => causalPaths.length > 0)
      .map(({ treeId }) => `${treeId}: the round confirmed no cause, but causal_path is set.`);
    return result(problems, 'The round confirmed no cause, and no tree has a causal path.');
  }

  const passed = 'The causal path runs from a symptom to an end node along edges of the tree.';
  if (seeded) {
    return result(confirmedPathProblems(treeState(output, seeded), causalEndNodeIds), passed);
  }
  const perTree = trees.map((tree) => confirmedPathProblems(treeState(output, tree)));
  // With no seed, one tree carrying the confirmed path is enough.
  if (perTree.some((problems) => problems.length === 0)) return pass(passed);
  return result(perTree.flat(), passed);
};

/** Node ids a submit for this tree walked. */
const walkedNodes = (submissions: SubmitArguments[]): Set<string> => {
  const walked = new Set<string>();
  for (const submission of submissions) {
    for (const { visited_path: visited, causal_path: causal } of submission.traversals ?? []) {
      for (const step of [...(visited ?? []), ...(causal ?? [])]) {
        const id = typeof step === 'string' ? step : step?.id;
        if (id) walked.add(id);
      }
    }
  }
  return walked;
};

const branchKey = ({ source_node_id: source, condition }: DecisionEdgeView): string =>
  `${source}${NODE_PAIR_SEPARATOR}${condition.trim().toLowerCase()}`;

/** Submitted-tree edges the round's paths walk, one per pair of consecutive steps that resolves. */
const walkedEdges = (submitted: DecisionTreeView, submissions: SubmitArguments[]) => {
  const edges: DecisionEdgeView[] = [];
  for (const submission of submissions) {
    for (const { visited_path: visited, causal_path: causal } of submission.traversals ?? []) {
      for (const path of [visited, causal]) {
        const { refs } = walkEdges(path, 'path', submitted.tree_id);
        for (const ref of refs) {
          try {
            edges.push(...resolveEdgeRefs(submitted, [ref]));
          } catch {
            // A step that does not resolve walks no edge; the submit-arguments check reports it.
          }
        }
      }
    }
  }
  return edges;
};

/** Whether `to` can be reached from `from` along the tree's edges. */
const reaches = (tree: DecisionTreeView, from: string, to: string): boolean => {
  const seen = new Set([from]);
  const queue = [from];
  for (let nodeId = queue.shift(); nodeId !== undefined; nodeId = queue.shift()) {
    if (nodeId === to) return true;
    for (const { source_node_id: source, target_node_id: target } of tree.edges) {
      if (source === nodeId && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return false;
};

/**
 * The seeded tree keeps every node the round did not walk or merge (same id, type and label) and
 * every edge (same source, target and condition, ✅ ignored), with edges moved through the merges
 * the submitted tree carries out. Edges a fold moved onto one node pair, and any edge already
 * there, may be combined under new conditions, but the pair must still be joined. A walked edge may be relabelled when it is the only
 * edge between its nodes, or gain verified steps when the walked branch still reaches its old
 * target.
 */
export const checkStructurePreserved = ({ output, seededTreeId }: CheckContext): CheckResult => {
  if (!seededTreeId) return pass('No prior tree: the round created a new tree.');
  const seeded = gradedTrees(output).find((tree) => isSeededTree(seededTreeId, tree.tree_id));
  if (!seeded) return fail(`The seeded tree ${seededTreeId} was not graded.`);
  const { treeId, prior, priorMermaid, submitted, submissions } = treeState(output, seeded);
  if (!prior) {
    return fail(
      `${treeId}: the prior tree ${priorMermaid ? 'could not be parsed' : 'is missing'}.`
    );
  }
  if (!submitted) return fail(unparsed(treeId));

  const walked = walkedNodes(submissions);
  const merges = mergeTargets(submissions, submitted);
  // A folded node is gone, and the node that absorbed it may take a combined label.
  const merged = new Set([...merges.keys(), ...merges.values()]);
  const after = new Map(submitted.nodes.map((node) => [node.node_id, node]));
  const afterEdges = new Set(submitted.edges.map(decisionEdgeKey));
  const afterPairs = new Set(submitted.edges.map(edgePair));
  // Node pairs a fold moved at least one prior edge onto. Folding may combine every edge on such a
  // pair, including one that was already there, into fewer edges with new conditions.
  const collapsedPairs = new Set(
    prior.edges
      .map((edge) => ({ edge, moved: remapEdge(edge, merges) }))
      .filter(({ edge, moved }) => edgePair(edge) !== edgePair(moved))
      .map(({ moved }) => edgePair(moved))
  );
  const walkedOnTree = walkedEdges(submitted, submissions);
  const priorPairCounts = edgesPerPair(prior.edges.map((edge) => remapEdge(edge, merges)));
  const rewrittenByWalk = (edge: DecisionEdgeView): boolean => {
    const { target_node_id: target } = edge;
    const relabelled =
      priorPairCounts.get(edgePair(edge)) === 1 &&
      walkedOnTree.some((walkedEdge) => edgePair(walkedEdge) === edgePair(edge));
    const extended = walkedOnTree.some(
      (walkedEdge) =>
        branchKey(walkedEdge) === branchKey(edge) &&
        (reaches(submitted, walkedEdge.target_node_id, target) ||
          (walked.has(target) && !after.has(target)))
    );
    return relabelled || extended;
  };
  const problems: string[] = [];

  for (const node of prior.nodes) {
    if (walked.has(node.node_id) || merged.has(node.node_id)) continue;
    const kept = after.get(node.node_id);
    if (!kept) {
      problems.push(`${treeId}: node ${node.node_id} "${node.label}" was removed.`);
    } else if (kept.node_type !== node.node_type || kept.label !== node.label) {
      problems.push(
        `${treeId}: node ${node.node_id} changed from ${node.node_type} "${node.label}" to ${kept.node_type} "${kept.label}".`
      );
    }
  }
  for (const priorEdge of prior.edges) {
    const edge = remapEdge(priorEdge, merges);
    const { source_node_id: source, target_node_id: target } = edge;
    // The fold joined the two ends into one node.
    if (source === target) continue;
    if (afterEdges.has(decisionEdgeKey(edge)) || rewrittenByWalk(edge)) continue;
    if (collapsedPairs.has(edgePair(edge)) && afterPairs.has(edgePair(edge))) continue;
    problems.push(`${treeId}: edge ${formatEdge(priorEdge)} was removed.`);
  }
  return result(problems, `${treeId} keeps every node and edge the round did not walk or merge.`);
};

/** The last submit naming the seeded tree folds at least one of its nodes into another. */
export const checkMergesDeclared = ({ output, seededTreeId }: CheckContext): CheckResult => {
  if (!seededTreeId) return fail('The round requires a merge, but it seeded no tree to merge.');
  const last = submissionsForTree(output.submissions, seededTreeId).at(-1);
  if (!last) return fail(`No submit named ${seededTreeId}, so it declared no merge.`);
  return declaresMerge(last, seededTreeId)
    ? pass(`The last submit for ${seededTreeId} declares a merge.`)
    : fail(
        `The round folds duplicate nodes in ${seededTreeId}, but the last submit for it declares no merged_nodes entry with from and into set.`
      );
};

/**
 * A confirmed round on a seeded tree is applied as a `reinforce` write on that tree; any other round
 * reinforces nothing (a new tree is a `create`).
 */
export const checkReinforcementDetected = ({
  output,
  seededTreeId,
  causalConfirmed,
}: CheckContext): CheckResult => {
  // A confirmed round must reinforce the seeded tree; an unconfirmed one must reinforce no tree.
  const treeWrites = (output.applied_writes ?? []).filter(
    ({ store, item_id: itemId }) =>
      store === 'decision_tree' &&
      (!causalConfirmed || !seededTreeId || isSeededTree(seededTreeId, itemId))
  );
  const listed =
    treeWrites.map(({ item_id: itemId, action }) => `${itemId}: ${action}`).join(', ') || 'none';
  const reinforced = treeWrites.some(({ action }) => action === 'reinforce');

  if (causalConfirmed && seededTreeId) {
    return reinforced
      ? pass(`${seededTreeId} was reinforced. Writes: ${listed}.`)
      : fail(
          `The round confirmed a cause on ${seededTreeId}, but no write reinforced it. Writes: ${listed}.`
        );
  }
  // Without a seed, a confirmed live round may create a tree or reinforce one already stored.
  if (causalConfirmed) {
    return pass(`The round seeded no tree, so either outcome is right. Writes: ${listed}.`);
  }
  const why = 'the round confirmed no cause';
  return reinforced
    ? fail(`A write reinforced a tree, but ${why}. Writes: ${listed}.`)
    : pass(`No write reinforced a tree, as expected: ${why}. Writes: ${listed}.`);
};
