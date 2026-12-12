/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Reasons why a query might not yield cascade metadata. Provides a structured way to report the reason to the user.
 */
export const ESQL_STATS_QUERY_META_EXCLUSION_REASON = {
  /** The query could not be parsed, or computing its metadata threw unexpectedly. */
  PARSE_FAILURE: 'parse_failure',
  /** TS_INFO/METRICS_INFO rows are synthetic metric metadata, there are no documents behind them. */
  TIMESERIES_INFO_SOURCE: 'timeseries_info_source',
  /**
   * A TS source query declaring more than one STATS command,
   * see {@link isUnsupportedTimeseriesCascadeQuery} for why this cannot be resolved.
   */
  TIMESERIES_MULTIPLE_STATS: 'timeseries_multiple_stats',
  /** The source command wraps a subquery, whose documents we cannot resolve back to. */
  SUBQUERY_SOURCE: 'subquery_source',
  /**
   * The query declares a FORK command, whose branches interleave into one result without the rows
   * saying which branch produced them, so a row cannot be resolved back to its documents.
   */
  FORK_COMMAND: 'fork_command',
  /** The query declares no STATS command to drive the cascade from. */
  NO_STATS_COMMAND: 'no_stats_command',
  /** The STATS command driving the cascade declares no grouping options. */
  NO_GROUPING_OPTIONS: 'no_grouping_options',
  /**
   * A grouping option is missing its definition, so the query is malformed,
   * ideally this would should already be caught by input validation in the editor
   */
  MALFORMED_GROUPING: 'malformed_grouping',
  /** A grouping option applies a function the cascade experience does not support. */
  UNSUPPORTED_GROUPING_FUNCTION: 'unsupported_grouping_function',
  /** A KEEP or DROP command strips the grouping option from the resulting records. */
  GROUP_FIELD_STRIPPED: 'group_field_stripped',
} as const;
