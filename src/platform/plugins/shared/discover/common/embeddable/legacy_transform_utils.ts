/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { SavedObjectReference } from '@kbn/core/server';
import { injectReferences, parseSearchSourceJSON } from '@kbn/data-plugin/common';
import type { SerializedTitles } from '@kbn/presentation-publishing';
import { extractTabs } from '@kbn/saved-search-plugin/common';
import { EDITABLE_SAVED_SEARCH_KEYS } from './constants';
import { fromStoredEmbeddableTab, fromStoredTableSettings } from './tab_mapping';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  StoredSearchEmbeddableByReferenceState,
  StoredSearchEmbeddableByValueState,
} from './types';

/**
 * When Dashboard merges a tab returned by Discover into a legacy draft, use the draft's
 * attributes only for a missing title or description so explicitly cleared values stay empty.
 */
export function getLegacyDraftTitles(state: StoredSearchEmbeddableByValueState): SerializedTitles {
  return {
    title: state.title ?? state.attributes?.title,
    description: state.description ?? state.attributes?.description,
  };
}

/** Links the panel to its selected session tab and converts table settings to overrides. */
export function fromLegacyByReferencePanel(
  state: StoredSearchEmbeddableByReferenceState,
  savedObjectId: string
): DiscoverSessionEmbeddableByReferenceState {
  const { selectedTabId, ...panel } = omit(state, EDITABLE_SAVED_SEARCH_KEYS);

  return {
    ...panel,
    ref_id: savedObjectId,
    selected_tab_id: selectedTabId,
    overrides: fromStoredTableSettings(state),
  };
}

/** Builds an inline panel from the first tab, resolving references and applying table overrides. */
export function fromLegacyByValuePanel(
  state: StoredSearchEmbeddableByValueState,
  references: SavedObjectReference[] = []
): DiscoverSessionEmbeddableByValueState {
  const { attributes, title, description, ...panel } = omit(state, EDITABLE_SAVED_SEARCH_KEYS);
  const [tab] = attributes.tabs ?? extractTabs(attributes).tabs;
  const { searchSourceJSON } = tab.attributes.kibanaSavedObjectMeta;
  const searchSource = injectReferences(parseSearchSourceJSON(searchSourceJSON), [
    ...references,
    ...(attributes.references ?? []),
  ]);
  const panelTab = fromStoredEmbeddableTab(tab.attributes, searchSource);

  return {
    ...panel,
    title: title || attributes.title,
    description: description || attributes.description,
    tabs: [{ ...panelTab, ...fromStoredTableSettings(state) }],
  };
}
