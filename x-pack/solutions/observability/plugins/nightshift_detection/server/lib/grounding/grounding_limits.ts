/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MAX_SAMPLE_ROWS = 20;

/** The model pays for each tool result on every later turn. */
export const GROUNDING_BOUNDS = {
  /** Characters of one serialized result. */
  max_result_chars: 3_000,
  max_groups: 10,
  max_patterns: 10,
  /** Prefer these patterns over column names when the summary is too large. */
  min_patterns_before_trimming_columns: 3,
  min_cell_chars: 40,
  max_cell_chars: 500,
  max_example_chars: 300,
  max_pattern_chars: 300,
  /** Characters of an error message, so a long one cannot crowd out the data returned with it. */
  max_message_chars: 500,
  max_sample_rows: MAX_SAMPLE_ROWS,
  /** Discover populated columns over the same window as a newest-first sample. */
  column_discovery_rows: MAX_SAMPLE_ROWS,
  /** Keep field suggestions proportional to what the agent can request in a sample. */
  max_summary_columns: 20,
  max_sample_fields: 10,
  /** Rows asked of Elasticsearch: one more than are returned, so `truncated` is known. */
  sample_query_limit: MAX_SAMPLE_ROWS + 1,
  /** Field and value pairs a source scope filters on. */
  max_where_pairs: 3,
  max_window_minutes: 60,
  default_history_days: 3,
  /** Whole days of evidence history a tool call can request. */
  max_history_days: 7,
  /** Patterns asked of Elasticsearch; the total and span come from an ungrouped read. */
  patterns_query_limit: 200,
  /** Column names a refusal lists to help the agent recover. */
  max_listed_columns: 50,
  max_name_length: 256,
} as const;
