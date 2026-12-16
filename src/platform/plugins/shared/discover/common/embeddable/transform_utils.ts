/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import type { SavedObjectReference } from '@kbn/core/server';
import { SavedSearchType } from '@kbn/saved-search-plugin/common';
import {
  extractDataViewReference,
  injectDataViewReference,
} from '@kbn/as-code-data-views-transforms';
import { extractFilterReferences, injectFilterReferences } from '@kbn/as-code-filters-transforms';
import { isDiscoverSessionEsqlTab } from '../session/type_guards';
import { SAVED_SEARCH_SAVED_OBJECT_REF_NAME } from './constants';
import {
  fromLegacyByReferencePanel,
  fromLegacyByValuePanel,
  getLegacyDraftTitles,
} from './legacy_transform_utils';
import {
  hasStoredTabReferences,
  isDiscoverSessionEmbeddableByReferenceState,
  isSearchEmbeddableByValueState,
} from './type_guards';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  DiscoverSessionEmbeddablePanelState,
  DiscoverSessionEmbeddableState,
  SearchEmbeddableByReferenceState,
  SearchEmbeddablePanelApiState,
  StoredDeclarativeByReferencePanel,
  StoredDeclarativeByValuePanel,
  StoredSearchEmbeddableByReferenceState,
  TransformOutInput,
} from './types';

const EDITABLE_PANEL_KEYS = [
  'title',
  'description',
  'time_range',
  'hide_title',
  'hide_border',
  'drilldowns',
] as const satisfies ReadonlyArray<keyof DiscoverSessionEmbeddablePanelState>;

/** Keeps the settings shared by linked and inline panels. */
export function getCommonPanelState(
  state: SearchEmbeddablePanelApiState
): DiscoverSessionEmbeddablePanelState {
  const panel = pick(state, EDITABLE_PANEL_KEYS);
  return 'attributes' in state ? { ...panel, ...getLegacyDraftTitles(state) } : panel;
}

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
    ? fromLegacyByValuePanel(storedState, references)
    : fromStoredSearchEmbeddableByRef(storedState, references);
}

export function toStoredSearchEmbeddable(
  apiState: DiscoverSessionEmbeddableState,
  references: SavedObjectReference[] = []
): {
  state: StoredDeclarativeByReferencePanel | StoredDeclarativeByValuePanel;
  references: SavedObjectReference[];
} {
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

  return 'selected_tab_id' in panel || 'overrides' in panel
    ? { ...panel, ref_id: savedObjectId, overrides: panel.overrides ?? {} }
    : fromLegacyByReferencePanel(panel, savedObjectId);
}

export function toStoredSearchEmbeddableByRef(
  apiState: DiscoverSessionEmbeddableByReferenceState,
  references: SavedObjectReference[] = []
): { state: StoredDeclarativeByReferencePanel; references: SavedObjectReference[] } {
  const discoverSessionReference: SavedObjectReference = {
    name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
    type: SavedSearchType,
    id: apiState.ref_id,
  };
  return {
    state: {
      ...getCommonPanelState(apiState),
      ...pick(apiState, ['selected_tab_id', 'overrides']),
    },
    references: [...references, discoverSessionReference],
  };
}

export function toStoredSearchEmbeddableByValue(
  apiState: DiscoverSessionEmbeddableByValueState,
  references: SavedObjectReference[] = []
): { state: StoredDeclarativeByValuePanel; references: SavedObjectReference[] } {
  const tabReferences: SavedObjectReference[] = [];
  // TODO: move the per-tab logic to a shared helper once Discover sessions store tabs as code too
  // https://github.com/elastic/kibana/issues/260122
  const storedTabs = apiState.tabs.map((tab, index) => {
    // An ES|QL tab has no data view to reference
    if (isDiscoverSessionEsqlTab(tab)) return tab;

    // Reference names follow the JSON path, e.g. tabs[0].data_source.ref_id
    const refNamePrefix = `tabs[${index}]`;
    const { dataView, references: dataViewReferences } = extractDataViewReference(
      tab.data_source,
      { refNamePrefix }
    );
    const { filters = [], references: filterReferences } = extractFilterReferences(tab.filters, {
      refNamePrefix,
    });

    tabReferences.push(...dataViewReferences, ...filterReferences);
    return { ...tab, data_source: dataView, filters };
  });

  return {
    state: { ...getCommonPanelState(apiState), tabs: storedTabs },
    references: [...references, ...tabReferences],
  };
}
