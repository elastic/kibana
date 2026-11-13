/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  mapChangeHistoryHttpError,
  type ChangeHistoryAdapter,
  type ChangeHistoryDetail,
  type ChangeHistoryListItem,
  type ListChangeHistoryResult,
} from '@kbn/change-history-ui';
import type { RuleChangeHistoryListItem, RuleResponse } from '@kbn/alerting-v2-schemas';
import type { RuleChangeHistoryApi } from '../../../../services/rule_change_history_api';
import { waitForRestoredHistoryEntry } from './wait_for_restored_history_entry';

const toChangeHistoryItem = (item: RuleChangeHistoryListItem): ChangeHistoryListItem => ({
  id: item.id,
  timestamp: item.created_at,
  actor: { name: item.actor.name, profileId: item.actor.profile_id },
  action: item.action,
  changes: item.changes,
  comment: item.comment,
  tags: item.tags,
  // `metadata.version` is the convention the change-history UI package reads for
  // the restore label and its version-distance telemetry.
  metadata: item.version !== undefined ? { version: item.version } : undefined,
  isCurrent: item.is_current,
});

export interface RuleChangeHistoryAdapterOptions {
  /** Called with the restored rule once its history entry is listed or the wait ends. */
  onRestored?: (rule: RuleResponse) => void;
}

/**
 * Builds the {@link ChangeHistoryAdapter} for alerting v2 rules from
 * the HTTP API. Maps the API DTOs to the change-history UI
 * row/detail types, and adapts 1-based pagination (the package uses a
 * 0-based `page.index`; the API is 1-based).
 */
export const createRuleChangeHistoryAdapter = (
  api: RuleChangeHistoryApi,
  { onRestored }: RuleChangeHistoryAdapterOptions = {}
): ChangeHistoryAdapter => ({
  listChanges: async ({ objectId, page, signal }): Promise<ListChangeHistoryResult> => {
    const { items, total } = await api.listRuleChanges({
      id: objectId,
      page: page.index + 1,
      perPage: page.size,
      signal,
    });

    return { items: items.map(toChangeHistoryItem), total };
  },
  getChange: async ({ changeId, signal }): Promise<ChangeHistoryDetail> => {
    const { snapshot, reason, ...item } = await api.getRuleChangeEvent({
      eventId: changeId,
      signal,
    });
    return {
      ...toChangeHistoryItem(item),
      snapshot,
      reason,
    };
  },
  /*
   * Resolves once the restore's history entry is listed, so the package's
   * post-restore refetch shows and selects it. A failed or timed-out wait still
   * resolves, since the rule is already restored.
   */
  restoreChange: async ({ changeId, signal }): Promise<void> => {
    const rule = await api
      .restoreRuleChange({ eventId: changeId, signal })
      .catch((error: unknown) => {
        throw mapChangeHistoryHttpError(error);
      });
    try {
      await waitForRestoredHistoryEntry({
        api,
        ruleId: rule.id,
        version: rule.version,
        signal,
      });
    } catch {
      // The rule is already restored; only the list refresh may miss the new entry.
    }
    onRestored?.(rule);
  },
});
