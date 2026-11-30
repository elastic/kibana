/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeHistoryDocument } from '@kbn/change-history';
import type { VersionWindow } from '../../common';

export interface VersionEntry {
  readonly document: ChangeHistoryDocument;
  readonly previousDocument?: ChangeHistoryDocument;
  readonly window: VersionWindow;
}

export interface VersionWindows {
  readonly entries: readonly VersionEntry[];
  readonly activeWindows: readonly VersionWindow[];
  readonly hasMore: boolean;
}

export const buildVersionWindows = (
  newestFirstDocuments: readonly ChangeHistoryDocument[],
  { limit, nowMs }: { readonly limit: number; readonly nowMs: number }
): VersionWindows => {
  const visible = newestFirstDocuments.slice(0, limit);
  const entries = visible.map((document, index): VersionEntry => {
    const fromMs = Date.parse(document['@timestamp']);
    const isDeleted = document.event.type === 'deletion';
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
        isDeleted,
      },
    };
  });

  return {
    entries,
    activeWindows: entries.flatMap(({ window }) => (window.isDeleted ? [] : [window])),
    hasMore: newestFirstDocuments.length > limit,
  };
};
