/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverSessionApiEmbeddableTab } from '@kbn/as-code-discover-schema';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableState,
  SearchEmbeddableByValueState,
  SearchEmbeddablePanelApiState,
  SearchEmbeddableState,
  StoredClassicTab,
  StoredSearchEmbeddableByValueState,
  StoredSearchEmbeddableState,
} from './types';

export function hasStoredTabReferences(
  tab: DiscoverSessionApiEmbeddableTab | StoredClassicTab
): tab is StoredClassicTab {
  return (
    'ref_name' in tab.data_source ||
    ('filters' in tab && tab.filters.some((filter) => 'data_view_ref_name' in filter))
  );
}

export function isDiscoverSessionEmbeddableByReferenceState(
  state: DiscoverSessionEmbeddableState
): state is DiscoverSessionEmbeddableByReferenceState {
  return 'ref_id' in state;
}

export function isSearchEmbeddableByValueState(
  state: SearchEmbeddableState | StoredSearchEmbeddableState
): state is SearchEmbeddableByValueState | StoredSearchEmbeddableByValueState {
  return 'attributes' in state && typeof state.attributes === 'object' && state.attributes !== null;
}

export function isSearchEmbeddableLegacyPanelState(
  state: SearchEmbeddablePanelApiState
): state is SearchEmbeddableState {
  // Declarative keys win: Dashboard can merge a package from Discover over a restored legacy state
  if ('tabs' in state || 'ref_id' in state) {
    return false;
  }
  return 'savedObjectId' in state || isSearchEmbeddableByValueState(state);
}
