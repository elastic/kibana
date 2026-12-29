/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * `settings.run_as` values that name a mode rather than a service account. Service account IDs
 * are `kibana/<name>` on Elasticsearch and generated UIAM IDs on Serverless, so neither can
 * collide with these keywords.
 */
export const RUN_AS_MODES = ['owner', 'initiator'] as const;

export type RunAsMode = (typeof RUN_AS_MODES)[number];

/** The Run as mode a `settings.run_as` value names, ignoring case and surrounding whitespace. */
export const findRunAsMode = (value: string): RunAsMode | undefined => {
  const normalized = value.trim().toLowerCase();
  return RUN_AS_MODES.find((mode) => mode === normalized);
};

/** Returns the original account id, never a reserved Run as mode. */
export const getRunAsServiceAccountId = (
  settings?: { run_as?: string } | null
): string | undefined => {
  const value = settings?.run_as;
  return typeof value === 'string' && value && !findRunAsMode(value) ? value : undefined;
};
