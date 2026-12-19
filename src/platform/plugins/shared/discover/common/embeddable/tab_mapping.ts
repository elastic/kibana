/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverSessionTabAttributes } from '@kbn/saved-search-plugin/server';
import type { DiscoverSessionTab } from '@kbn/saved-search-plugin/common';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import { DiscoverTabType } from '@kbn/discover-session-constants';
import type {
  DiscoverSessionApiEmbeddableTab,
  DiscoverSessionApiEmbeddableOverrides,
  DiscoverSessionApiTabBase,
} from '@kbn/as-code-discover-schema';
import { getInlineDataView } from '../session/inline_data_view';
import {
  fromStoredSearchAndTable,
  fromStoredCommonTableSettings,
} from '../session/search_and_table_mapping';
import { omitInlineDataViewIdFromFilters } from '../session/session_tab_mapping';
import { fromStoredTabTypeState } from '../session/tab_type_state';
import { isDiscoverSessionEsqlTab } from '../session/type_guards';

/** Converts embeddable table settings, preserving sample size for both Classic and ES|QL panels. */
export const fromStoredTableSettings = (
  storedState: Partial<DiscoverSessionTabAttributes>
): DiscoverSessionApiEmbeddableOverrides => ({
  ...fromStoredCommonTableSettings(storedState),
  ...(storedState.sampleSize && { sample_size: Math.max(10, storedState.sampleSize) }),
});

/** Converts a stored tab and its SearchSource, with references inlined, to a by-value panel tab. */
export function fromStoredEmbeddableTab(
  tab: DiscoverSessionTab | DiscoverSessionTabAttributes,
  searchSource: SerializedSearchSourceFields
): DiscoverSessionApiEmbeddableTab {
  const apiTab: DiscoverSessionApiTabBase = {
    ...fromStoredSearchAndTable(tab, searchSource),
    // The panel API preserves sample_size for ES|QL as well as Classic tabs.
    ...fromStoredTableSettings(tab),
  };

  if (isDiscoverSessionEsqlTab(apiTab)) {
    return { ...apiTab, ...fromStoredTabTypeState(tab.tabTypeState) };
  }

  return {
    ...apiTab,
    type: DiscoverTabType.Default,
    filters: omitInlineDataViewIdFromFilters(apiTab.filters, getInlineDataView(searchSource)?.id),
  };
}
