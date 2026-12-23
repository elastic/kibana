/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The `initials` and `color` fields to spread into an account or a request. Each key is present
 * only for a non-empty string, so a missing, empty or non-string value is left out either way.
 */
export const toAvatarFields = ({
  initials,
  color,
}: {
  initials?: unknown;
  color?: unknown;
}): { initials?: string; color?: string } => ({
  ...(typeof initials === 'string' && initials !== '' ? { initials } : {}),
  ...(typeof color === 'string' && color !== '' ? { color } : {}),
});
