/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderConverseAttachment, Evaluator, Example } from '@kbn/evals';
import type { CustomContentTaskOutput } from './custom_content_output';

export type CustomContentDatasetExample = Example<
  {
    question: string;
    /** Second turn in the same conversation; evaluators compare the panel before and after it. */
    followUp?: string;
    /** Sent with the first turn, as the UI sends them: a panel context for "Refine with chat". */
    attachments?: AgentBuilderConverseAttachment[];
  },
  {
    /** Whether the panel ends up with live data (a query) or is static (no query). */
    data: 'static' | 'query';
    /** Exact `LIMIT`s, each matched to a different query in any position. Unmatched queries must not use the chart default of 10. */
    limit?: number | number[];
    /** How many queries the panel ends up with: an exact number, or a lower bound. */
    queryCount?: number | { min: number };
    /** Where the panel must be stored. When omitted, any place is fine. */
    storedIn?: 'visualization' | 'dashboard' | 'panel_context';
    /** Labels the executed query must return as rows, in this order (for example funnel steps). */
    rowOrder?: string[];
    /** `style` keeps the query and changes the template; `data` changes the query. */
    edit?: 'style' | 'data';
    /** The measure a data edit adds, as it is written in the query, which the template must then show. */
    addsMeasure?: string;
    /** Text the final queries must contain, ignoring case and whitespace, in any of them. */
    queryContains?: string[];
    /** Fields the final panel groups by (`STATS … BY`), each in a query that groups by none of the other listed fields, however the grouping is aliased. */
    groupsBy?: string[];
    /** Fields the panel must let the viewer filter the dashboard by, each as a button on a column that is the field in its query (the field or its `.keyword`, under its own name or renamed). */
    filtersOn?: string[];
    /** The panel must let the viewer filter by a column that its query computes, such as a size class: the click adds an ES|QL pill. */
    filtersOnComputed?: boolean;
    /** The request did not ask for click to filter, so the panel must not add it. */
    noFilter?: boolean;
    /** Positions of the queries a data edit must leave exactly as they were. */
    unchangedQueries?: number[];
    /** Queries a data edit must keep exactly as they were, at a new position (an earlier one was removed). */
    movedQueries?: Array<{ from: number; to: number }>;
  },
  {
    agentId?: string;
    [key: string]: unknown;
  }
>;

export type CustomContentEvaluator = Evaluator<
  CustomContentDatasetExample,
  CustomContentTaskOutput
>;
