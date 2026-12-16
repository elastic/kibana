/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverSessionTabAttributes } from '@kbn/saved-search-plugin/server';
import type { DiscoverSessionTab, SavedSearchAttributes } from '@kbn/saved-search-plugin/common';
import { extractTabs, SavedSearchType } from '@kbn/saved-search-plugin/common';
import {
  injectReferences,
  parseSearchSourceJSON,
  type SerializedSearchSourceFields,
} from '@kbn/data-plugin/common';
import type { SavedObjectReference } from '@kbn/core/server';
import { injectDataViewReference } from '@kbn/as-code-data-views-transforms';
import { injectFilterReferences } from '@kbn/as-code-filters-transforms';
import { DiscoverTabType } from '@kbn/discover-session-constants';
import type {
  DiscoverSessionApiEmbeddableTab,
  DiscoverSessionApiEmbeddableOverrides,
  DiscoverSessionApiTabBase,
} from '@kbn/as-code-discover-schema';
import {
  hasStoredTabReferences,
  isDiscoverSessionEmbeddableByReferenceState,
  isSearchEmbeddableByValueState,
} from './type_guards';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  DiscoverSessionEmbeddableState,
  SearchEmbeddableByReferenceState,
  StoredDeclarativeByReferencePanel,
  StoredSearchEmbeddableByReferenceState,
  StoredSearchEmbeddableByValueState,
  StoredSearchEmbeddableState,
  TransformOutInput,
} from './types';
import {
  DISCOVER_SESSION_EMBEDDABLE_SYNTHETIC_TAB_ID,
  DISCOVER_SESSION_EMBEDDABLE_SYNTHETIC_TAB_LABEL,
  SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
} from './constants';
import {
  toStoredSearchAndTableAttributes,
  toStoredTableSettings,
  fromStoredSearchAndTable,
  fromStoredCommonTableSettings,
} from '../session/search_and_table_mapping';
import { getInlineDataView } from '../session/inline_data_view';
import { omitInlineDataViewIdFromFilters } from '../session/session_tab_mapping';
import { toStoredTabTypeState, fromStoredTabTypeState } from '../session/tab_type_state';
import { isDiscoverSessionEsqlTab } from '../session/type_guards';

export function fromStoredSearchEmbeddable(
  storedState: TransformOutInput,
  references: SavedObjectReference[] = []
): DiscoverSessionEmbeddableState {
  if ('tabs' in storedState) {
    return {
      ...storedState,
      tabs: storedState.tabs.map((tab) => {
        if (!hasStoredTabReferences(tab)) return tab;
        return {
          ...tab,
          data_source: injectDataViewReference(tab.data_source, references),
          filters: injectFilterReferences(tab.filters, references) ?? [],
        };
      }),
    };
  }

  if ('ref_id' in storedState) {
    return storedState;
  }

  return isSearchEmbeddableByValueState(storedState)
    ? fromStoredSearchEmbeddableByValue(storedState, [
        ...references,
        ...(storedState.attributes.references ?? []),
      ])
    : fromStoredSearchEmbeddableByRef(storedState, references);
}

export function toStoredSearchEmbeddable(
  apiState: DiscoverSessionEmbeddableState,
  references: SavedObjectReference[] = []
): { state: StoredSearchEmbeddableState; references: SavedObjectReference[] } {
  return isDiscoverSessionEmbeddableByReferenceState(apiState)
    ? toStoredSearchEmbeddableByRef(apiState, references)
    : toStoredSearchEmbeddableByValue(apiState, references);
}

export function fromStoredSearchEmbeddableByRef(
  storedState:
    | StoredDeclarativeByReferencePanel
    | SearchEmbeddableByReferenceState
    | StoredSearchEmbeddableByReferenceState,
  references: SavedObjectReference[] = []
): DiscoverSessionEmbeddableByReferenceState {
  const { savedObjectId, ...panel } = {
    ...storedState,
    savedObjectId:
      references.find(
        (ref) => SavedSearchType === ref.type && ref.name === SAVED_SEARCH_SAVED_OBJECT_REF_NAME
      )?.id ??
      ('savedObjectId' in storedState && storedState.savedObjectId),
  };
  if (!savedObjectId) throw new Error(`Missing reference of type "${SavedSearchType}"`);
  if ('selected_tab_id' in panel || 'overrides' in panel) {
    return { ...panel, ref_id: savedObjectId, overrides: panel.overrides ?? {} };
  }

  const {
    sort,
    columns,
    rowHeight,
    sampleSize,
    rowsPerPage,
    headerRowHeight,
    density,
    documentsDisplayMode,
    jsonModeSettings,
    grid,
    selectedTabId,
    ...otherAttrs
  } = panel;
  return {
    ...otherAttrs,
    ref_id: savedObjectId,
    selected_tab_id: selectedTabId,
    overrides: fromStoredTableSettings(panel),
  };
}

export function toStoredSearchEmbeddableByRef(
  apiState: DiscoverSessionEmbeddableByReferenceState,
  references: SavedObjectReference[] = []
): { state: StoredSearchEmbeddableByReferenceState; references: SavedObjectReference[] } {
  const discoverSessionReference: SavedObjectReference = {
    name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
    type: SavedSearchType,
    id: apiState.ref_id,
  };
  const { ref_id, selected_tab_id, overrides, ...otherAttrs } = apiState;
  const state: StoredSearchEmbeddableByReferenceState = {
    ...otherAttrs,
    ...toStoredTableSettings(overrides ?? {}),
    ...(selected_tab_id != null && { selectedTabId: selected_tab_id }),
  };
  return {
    state,
    references: [...references, discoverSessionReference],
  };
}

export function fromStoredSearchEmbeddableByValue(
  storedState: StoredSearchEmbeddableByValueState,
  references: SavedObjectReference[] = []
): DiscoverSessionEmbeddableByValueState {
  const {
    sort,
    columns,
    rowHeight,
    sampleSize,
    rowsPerPage,
    headerRowHeight,
    density,
    documentsDisplayMode,
    jsonModeSettings,
    grid,
    attributes,
    title,
    description,
    ...otherAttrs
  } = storedState;
  const [tab] = attributes.tabs ?? extractTabs(attributes).tabs;
  const { searchSourceJSON } = tab.attributes.kibanaSavedObjectMeta;
  const searchSource = injectReferences(parseSearchSourceJSON(searchSourceJSON), references);
  const typedTab = fromStoredEmbeddableTab(tab.attributes, searchSource);
  const embeddableOverrides = fromStoredTableSettings(storedState);
  const { hide_title, hide_border } = storedState;

  return {
    ...otherAttrs,
    title: title || attributes.title,
    description: description || attributes.description,
    ...(hide_title && { hide_title }),
    ...(hide_border && { hide_border }),
    tabs: [{ ...typedTab, ...embeddableOverrides }],
  };
}

export function toStoredSearchEmbeddableByValue(
  apiState: DiscoverSessionEmbeddableByValueState,
  references: SavedObjectReference[] = []
): { state: StoredSearchEmbeddableByValueState; references: SavedObjectReference[] } {
  const {
    tabs: [apiTab],
    ...otherAttrs
  } = apiState;
  const { state: tabAttributes, references: tabReferences } = toStoredTab(apiTab);
  const tabTypeState = toStoredTabTypeState(apiTab);
  const state: StoredSearchEmbeddableByValueState = {
    ...otherAttrs,
    ...toStoredTableSettings(apiTab),
    attributes: {
      ...tabAttributes,
      sort: tabAttributes.sort as SavedSearchAttributes['sort'],
      title: apiState.title ?? '',
      description: apiState.description ?? '',
      tabs: [
        {
          id: DISCOVER_SESSION_EMBEDDABLE_SYNTHETIC_TAB_ID,
          label: DISCOVER_SESSION_EMBEDDABLE_SYNTHETIC_TAB_LABEL,
          attributes: {
            ...tabAttributes,
            ...(tabTypeState !== undefined && { tabTypeState }),
          },
        },
      ],
    },
  };
  return {
    state,
    references: [...references, ...tabReferences],
  };
}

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

export function toStoredTab(apiTab: DiscoverSessionApiTabBase): {
  state: DiscoverSessionTabAttributes;
  references: SavedObjectReference[];
} {
  const { attributes, references } = toStoredSearchAndTableAttributes(apiTab);
  const state: DiscoverSessionTabAttributes = { ...attributes, hideChart: false, hideTable: false };
  return { state, references };
}
