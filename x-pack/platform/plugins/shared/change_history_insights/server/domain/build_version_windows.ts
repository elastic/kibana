/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeHistoryDocument } from '@kbn/change-history';
import type { VersionWindow, VersionWindowState } from '../../common';

export interface VersionEntry {
  readonly document: ChangeHistoryDocument;
  readonly previousDocument?: ChangeHistoryDocument;
  readonly window: VersionWindow;
}

export interface VersionWindows {
  readonly entries: readonly VersionEntry[];
  /** Every window that was live, active or inactive, so providers can report counts for both. */
  readonly queryableWindows: readonly VersionWindow[];
  readonly hasMore: boolean;
}

interface BuildVersionWindowsOptions {
  readonly limit: number;
  readonly nowMs: number;
  readonly isInactiveVersion?: (document: ChangeHistoryDocument) => boolean;
}

const getVersionState = (
  document: ChangeHistoryDocument,
  isInactiveVersion: BuildVersionWindowsOptions['isInactiveVersion']
): VersionWindowState => {
  if (document.event.type === 'deletion') {
    return 'deleted';
  }
  return isInactiveVersion?.(document) === true ? 'inactive' : 'active';
};

export const buildVersionWindows = (
  newestFirstDocuments: readonly ChangeHistoryDocument[],
  { limit, nowMs, isInactiveVersion }: BuildVersionWindowsOptions
): VersionWindows => {
  const visible = newestFirstDocuments.slice(0, limit);
  const entries = visible.map((document, index): VersionEntry => {
    const fromMs = Date.parse(document['@timestamp']);
    const state = getVersionState(document, isInactiveVersion);
    const isDeleted = state === 'deleted';
    const nextVersionMs = index === 0 ? nowMs : Date.parse(visible[index - 1]['@timestamp']);
    // History is ordered by sequence, so clock skew can put a newer version's timestamp before this one's
    const toMs = isDeleted ? fromMs : Math.max(fromMs, nextVersionMs);
    return {
      document,
      previousDocument: newestFirstDocuments[index + 1],
      window: {
        versionId: document.event.id,
        sequence: document.object.sequence,
        from: new Date(fromMs).toISOString(),
        to: new Date(toMs).toISOString(),
        durationMs: toMs - fromMs,
        isCurrent: index === 0 && !isDeleted,
        state,
      },
    };
  });

  return {
    entries,
    queryableWindows: entries.flatMap(({ window }) => (window.state === 'deleted' ? [] : [window])),
    hasMore: newestFirstDocuments.length > limit,
  };
};
