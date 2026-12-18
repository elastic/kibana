/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Trims a string and cuts it to `maxLength`. Returns `undefined` for anything that is not a
 * string or that is blank, so callers can spread the result into optional fields.
 */
export const trimAndTruncate = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
};

/**
 * Reads the assignee uids from Agent Builder conversation metadata, where `assignees` is either
 * a list or a single uid. Blank and non-string entries are dropped and the result is deduped.
 */
export const extractChatAssigneeUids = (metadata?: Record<string, unknown>): string[] => {
  const rawAssignees = Array.isArray(metadata?.assignees)
    ? metadata.assignees
    : typeof metadata?.assignees === 'string'
      ? [metadata.assignees]
      : [];

  return [
    ...new Set(
      rawAssignees.flatMap((uid) => {
        const trimmed = typeof uid === 'string' ? uid.trim() : '';
        return trimmed ? [trimmed] : [];
      })
    ),
  ];
};
