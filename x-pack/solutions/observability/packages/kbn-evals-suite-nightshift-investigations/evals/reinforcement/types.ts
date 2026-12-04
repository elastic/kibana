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
 * `prior_tree` is the tree already stored when the round starts. Without one, the round opens no
 * tree, so the agent creates a new one.
 */
export interface ReinforcementExample {
  input: {
    question: string;
    response: string;
    /**
     * Replays the round as a follow-up whose causal check returned this verdict, so the agent gets
     * the reinforce script (`true`) or the extend script (`false`). Unset replays a first round.
     */
    follow_up?: { causal_confirmed: boolean };
    prior_tree?: {
      tree_id: string;
      /** Head version of the seeded tree. It does not pick the turn script; `follow_up` does. */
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
    /**
     * End nodes of the seeded tree that hold the confirmed cause. A confirmed causal path must end
     * at one of them, or at an end node the run added.
     */
    causal_end_node_ids?: string[];
  };
}

/** One write the reinforce step applied, from its `applied_writes` output. */
export interface AppliedWrite {
  store: string;
  item_id: string;
  /** `create`, `update`, `reinforce` (the submit tool detected a causal reinforcement), ... */
  action: string;
}

/** What the task records for the graders. */
export interface ReinforcementTaskOutput {
  case_id: string;
  /** Turn kind `prepare_turn` ran, which picks the script family the agent got. */
  turn_kind?: 'initial_investigation' | 'feedback_reinforcement';
  /** Whether the round confirmed a root cause: the follow-up verdict, else the response. */
  causal_confirmed?: boolean;
  /** Writes the reinforce step applied, in order, across every submit attempt. */
  applied_writes?: AppliedWrite[];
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
  /** The seeded tree, or undefined when the round seeded none. */
  prior_mermaid?: string;
  /** The seeded tree's id, or the first tree the run wrote when it seeded none. */
  tree_id?: string;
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
    /** Whether this run committed the tree or wrote its counts. A rejected submit writes neither. */
    written?: boolean;
    /** Whether this run's writes reinforced an edge of the tree, read from its stored counts. */
    reinforced?: boolean;
  }>;
}
