/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Elasticsearch expands comma-separated names and wildcards in these paths.
const MULTI_TARGET_NAME_PATTERN = /[,*]/;

/** Creates a path param validator that rejects names Elasticsearch would expand to several targets. */
export const createSingleTargetNameValidator =
  (resourceLabel: string) =>
  (value: string): string | undefined =>
    MULTI_TARGET_NAME_PATTERN.test(value) ? `must name a single ${resourceLabel}` : undefined;
