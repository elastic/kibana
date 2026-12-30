/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObjectReference } from '@kbn/core/server';
import type { DrilldownTransforms } from '@kbn/embeddable-plugin/common';
import { isSearchEmbeddableLegacyPanelState } from './type_guards';
import { fromStoredSearchEmbeddable, toStoredSearchEmbeddable } from './transform_utils';
import type { SearchEmbeddablePanelApiState, StoredSearchEmbeddableState } from './types';

export function getTransformIn(transformDrilldownsIn: DrilldownTransforms['transformIn']) {
  return function transformIn(apiState: SearchEmbeddablePanelApiState): {
    state: StoredSearchEmbeddableState;
    references: SavedObjectReference[];
  } {
    const { state, references } = transformDrilldownsIn(apiState);
    // Old Canvas workpads can still send a legacy panel, which is saved in the new format too
    const declarativeState = isSearchEmbeddableLegacyPanelState(state)
      ? fromStoredSearchEmbeddable(state, references)
      : state;

    return toStoredSearchEmbeddable(declarativeState, references);
  };
}
