/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** One step of a path: a node id, or an id plus the label of the edge that arrived there. */
export type PathStep = string | { id?: string; condition?: string };

/** Nodes the agent says it collapsed, so their counts move onto `into`. */
export interface NodeMerge {
  from?: string[];
  into?: string;
}

/** One edited tree inside a `nightshift_submit_optimizer_result` call. */
export interface SymptomTreeSubmission {
  tree_id?: string;
  file_path?: string;
  merged_nodes?: NodeMerge[];
}

/** One traversal inside a submit call. */
export interface TraversalSubmission {
  tree_id?: string;
  visited_path?: PathStep[];
  causal_path?: PathStep[];
}

/** Arguments of one submit call. Extra fields are ignored by the grader. */
export interface SubmitArguments {
  symptom_trees?: SymptomTreeSubmission[];
  traversals?: TraversalSubmission[];
  summary?: string;
  /**
   * Set by the reinforce step when the submit returned an error naming no trees. On a submit
   * narrowed to one tree, true when the tool did not save that tree.
   */
  rejected?: boolean;
  /** Set by the reinforce step: the trees a rejected submit did not save. It saved the others. */
  rejected_tree_ids?: string[];
}

/** A tool call from the investigator round that the reinforcement agent replays. */
export interface ReplayToolCall {
  tool_id: string;
  tool_call_id: string;
  params: Record<string, unknown>;
}

/** The matching tool result, keyed by `tool_call_id`. */
export interface ReplayToolResult {
  tool_id: string;
  tool_call_id: string;
  results: unknown[];
}

/**
 * One Customer-0 investigation round replayed through the reinforcement agent.
 * `prior_tree` is the tree already stored when the round starts.
 */
export interface ReinforcementExample {
  input: {
    question: string;
    response: string;
    prior_tree: {
      tree_id: string;
      /**
       * Head version of the seeded tree. It does not pick the reinforcement script: the turn kind
       * comes from the conversation's earlier rounds, and a replay always runs as a first round.
       */
      version: number;
      markdown: string;
    };
    tool_calls: ReplayToolCall[];
    tool_results: ReplayToolResult[];
  };
  metadata: {
    case_id: string;
    /** Where the round came from, so a reduced fixture is not mistaken for a raw export. */
    source: string;
    /** The prior tree contains nodes this round must fold. An empty `merged_nodes` for it scores 0. */
    require_merge?: boolean;
  };
}

/** What the task records for the graders. */
export interface ReinforcementTaskOutput {
  case_id: string;
  execution_id?: string;
  /** Agent Builder trace of the reinforcement run. The eval UI opens this, not the task span. */
  traceId?: string;
  workflow_status?: string;
  execution_error?: string;
  /** Set when the replay's trees could not be rolled back, which leaves them for later replays. */
  rollback_error?: string;
  /** Submit calls, in order. Empty when the agent never submitted. */
  submissions: SubmitArguments[];
  /** Mermaid of the tree after the run, or the prior tree when the run did not replace it. */
  submitted_mermaid?: string;
  prior_mermaid: string;
  tree_id: string;
  /** Investigator response the causal-path check reads. Falls back to the example input. */
  response?: string;
  /**
   * Trees graded one by one: on a replay, the seeded tree plus every tree a submit names; on a
   * Customer-0 run, every tree named on the last submit.
   */
  trees?: Array<{
    tree_id: string;
    prior_mermaid?: string;
    submitted_mermaid?: string;
  }>;
}
