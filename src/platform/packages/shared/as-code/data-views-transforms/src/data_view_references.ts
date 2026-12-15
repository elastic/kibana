/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  AsCodeDataView,
  AsCodeDataViewReference,
  AsCodeDataViewSpec,
} from '@kbn/as-code-data-views-schema';
import type { SavedObjectReference } from '@kbn/core-saved-objects-server';

const DATA_VIEW_SAVED_OBJECT_TYPE = 'index-pattern';

export type StoredAsCodeDataView =
  | AsCodeDataViewSpec
  | { type: AsCodeDataViewReference['type']; ref_name: string };

/** Extracts a saved data view ID and leaves inline specifications intact. */
export function extractDataViewReference(
  dataView: AsCodeDataView,
  options?: { refNamePrefix?: string }
): { dataView: StoredAsCodeDataView; references: SavedObjectReference[] } {
  if (!('ref_id' in dataView)) {
    return { dataView, references: [] };
  }

  const prefix = options?.refNamePrefix ? `${options.refNamePrefix}.` : '';
  const name = `${prefix}data_source.ref_id`;
  return {
    dataView: { type: dataView.type, ref_name: name },
    references: [{ name, type: DATA_VIEW_SAVED_OBJECT_TYPE, id: dataView.ref_id }],
  };
}

/** Restores the data view ID from the saved object references, including IDs remapped on import. */
export function injectDataViewReference(
  dataView: StoredAsCodeDataView,
  references: SavedObjectReference[] = []
): AsCodeDataView {
  if (!('ref_name' in dataView)) {
    return dataView;
  }

  const reference = references.find(
    ({ name, type }) => name === dataView.ref_name && type === DATA_VIEW_SAVED_OBJECT_TYPE
  );
  if (!reference) {
    throw new Error(`Could not find reference for ${dataView.ref_name}`);
  }
  return { type: dataView.type, ref_id: reference.id };
}
