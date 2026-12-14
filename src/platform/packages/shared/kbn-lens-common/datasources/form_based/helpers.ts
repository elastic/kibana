/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { IndexPattern } from '../../types';
import type {
  FormulaIndexPatternColumn,
  MaxIndexPatternColumn,
  MinIndexPatternColumn,
} from '../operations';
import type {
  FormBasedLayer,
  FormBasedPersistedState,
  FormattedIndexPatternColumn,
  GenericIndexPatternColumn,
  ReferenceBasedIndexPatternColumn,
  TextBasedLayerColumn,
} from '../types';

export function isColumnOfType<C extends GenericIndexPatternColumn>(
  type: C['operationType'],
  column: GenericIndexPatternColumn
): column is C {
  return column.operationType === type;
}

function isMinOrMaxColumn(
  column?: GenericIndexPatternColumn
): column is MaxIndexPatternColumn | MinIndexPatternColumn {
  if (!column) {
    return false;
  }
  return (
    isColumnOfType<MaxIndexPatternColumn>('max', column) ||
    isColumnOfType<MinIndexPatternColumn>('min', column)
  );
}

function isReferenceColumn(
  column: GenericIndexPatternColumn
): column is ReferenceBasedIndexPatternColumn {
  return 'references' in column;
}

export function isSamplingValueEnabled(layer: FormBasedLayer): boolean {
  // Do not use columnOrder here as it needs to check also inside formulas columns
  return !Object.values(layer.columns).some(
    (column) =>
      isMinOrMaxColumn(column) ||
      (isReferenceColumn(column) && isMinOrMaxColumn(layer.columns[column.references[0]]))
  );
}

/**
 * Returns the effective random sampling probability of a layer; min or max columns force 1.
 */
export function getSamplingValue(layer: FormBasedLayer): number {
  return isSamplingValueEnabled(layer) ? (layer.sampling ?? 1) : 1;
}

export function getSafeName(name: string, indexPattern: IndexPattern | undefined): string {
  const field = indexPattern?.getFieldByName(name);
  return field
    ? field.displayName
    : i18n.translate('xpack.lens.indexPattern.missingFieldLabel', {
        defaultMessage: 'Missing field',
      });
}

export function isColumnFormatted(
  column: GenericIndexPatternColumn | TextBasedLayerColumn
): column is FormattedIndexPatternColumn | TextBasedLayerColumn {
  return Boolean(
    'params' in column &&
    (column as FormattedIndexPatternColumn).params &&
    'format' in (column as FormattedIndexPatternColumn).params!
  );
}

export function hasStateFormulaColumn(state: FormBasedPersistedState): boolean {
  return Object.values(state.layers).some((layer) =>
    Object.values(layer.columns).some((column) =>
      isColumnOfType<FormulaIndexPatternColumn>('formula', column)
    )
  );
}

export function getFormulaColumnsFromLayer(layer: Omit<FormBasedLayer, 'indexPatternId'>) {
  return Object.entries(layer.columns).filter(
    (entry): entry is [string, FormulaIndexPatternColumn] =>
      isColumnOfType<FormulaIndexPatternColumn>('formula', entry[1])
  );
}

export function getReferencedColumnIds(
  layer: Omit<FormBasedLayer, 'indexPatternId'>,
  columnId: string
): string[] {
  const referencedIds: string[] = [];
  function collect(id: string) {
    const column = layer.columns[id];
    if (column && 'references' in column) {
      const columnReferences = column.references;
      // only record references which have created columns yet
      const existingReferences = columnReferences.filter((reference) =>
        Boolean(layer.columns[reference])
      );
      referencedIds.push(...existingReferences);
      existingReferences.forEach(collect);
    }
  }
  collect(columnId);

  return referencedIds;
}

export function cleanupFormulaReferenceColumns(
  layer: Omit<FormBasedLayer, 'indexPatternId'>
): Omit<FormBasedLayer, 'indexPatternId'> {
  const newLayer = structuredClone(layer);
  const columnsToFilter = new Set();
  const formulaColumns = getFormulaColumnsFromLayer(newLayer);
  for (const [columnId, column] of formulaColumns) {
    const referencedColumns = getReferencedColumnIds(newLayer, columnId);
    for (const id of referencedColumns) {
      if (newLayer.columns[id]) {
        delete newLayer.columns[id];
        columnsToFilter.add(id);
      }
      delete column.params.isFormulaBroken;
      column.references = [];
    }
  }
  newLayer.columnOrder = newLayer.columnOrder.filter((colId) => !columnsToFilter.has(colId));
  return newLayer;
}
