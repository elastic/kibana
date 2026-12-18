/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Usage-attribution ids for Nightshift LLM spend. Safe to rename as long as Overview dashboards match. */

export const NIGHTSHIFT_USAGE_PARENT_ID = 'nightshift' as const;

export const NIGHTSHIFT_USAGE_PRODUCT_SOLUTION = 'observability' as const;

export const NIGHTSHIFT_USAGE_PRODUCT_FEATURE = 'nightshift' as const;

export const NIGHTSHIFT_KI_EXTRACTION_USAGE_ID = 'nightshift_ki_extraction' as const;

export const NIGHTSHIFT_KI_QUERY_GENERATION_USAGE_ID = 'nightshift_ki_query_generation' as const;

export const NIGHTSHIFT_KI_VISUALIZATION_GENERATION_USAGE_ID =
  'nightshift_ki_visualization_generation' as const;

export const NIGHTSHIFT_DISCOVERY_USAGE_ID = 'nightshift_discovery' as const;

export const NIGHTSHIFT_INVESTIGATION_USAGE_ID = 'nightshift_investigation' as const;

/** Semantic Memory optimize. Keeps the id it shared with Wiki and decision trees before they split off. */
export const NIGHTSHIFT_INVESTIGATION_MEMORY_USAGE_ID = 'nightshift_investigation_memory' as const;

export const NIGHTSHIFT_INVESTIGATION_WIKI_USAGE_ID = 'nightshift_investigation_wiki' as const;

export const NIGHTSHIFT_INVESTIGATION_DECISION_TREE_USAGE_ID =
  'nightshift_investigation_decision_tree' as const;

export const NIGHTSHIFT_ONLINE_EVALS_USAGE_ID = 'nightshift_online_evals' as const;

/** Extracting the identity of an alert Nightshift did not start, to track its recovery. */
export const NIGHTSHIFT_ALERT_OUTCOMES_USAGE_ID = 'nightshift_alert_outcomes' as const;
