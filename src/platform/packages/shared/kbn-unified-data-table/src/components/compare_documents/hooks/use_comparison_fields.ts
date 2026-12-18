/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataTableRecord } from '@kbn/discover-utils/types';
import { isEqual } from 'lodash';
import { useMemo } from 'react';
import type { DataSource } from '@kbn/data-source';
import type { DocMap } from '../../../types';
import { SOURCE_COLUMN } from '../../../utils/columns';

export const MAX_COMPARISON_FIELDS = 250;

export interface UseComparisonFieldsProps {
  dataSource: DataSource;
  selectedFieldNames: string[];
  selectedDocIds: string[];
  showAllFields: boolean;
  showMatchingValues: boolean;
  docMap: DocMap;
}

export const useComparisonFields = ({
  dataSource,
  selectedFieldNames,
  selectedDocIds,
  showAllFields,
  showMatchingValues,
  docMap,
}: UseComparisonFieldsProps) => {
  const { baseDoc, comparisonDocs } = useMemo(() => {
    const [baseDocId, ...comparisonDocIds] = selectedDocIds;

    return {
      baseDoc: docMap.get(baseDocId)?.doc,
      comparisonDocs: comparisonDocIds
        .map((docId) => docMap.get(docId)?.doc)
        .filter((doc): doc is DataTableRecord => Boolean(doc)),
    };
  }, [docMap, selectedDocIds]);

  return useMemo(() => {
    // Summary is not a comparable field; compare selected fields only
    let comparisonFields = selectedFieldNames.filter((fieldName) => fieldName !== SOURCE_COLUMN);

    if (showAllFields) {
      const sortedFields = dataSource
        .getColumns()
        .map(({ name }) => name)
        .filter((fieldName) => {
          if (fieldName === dataSource.timeFieldName) {
            return false;
          }

          return (
            baseDoc?.flattened[fieldName] != null ||
            comparisonDocs.some((doc) => doc.flattened[fieldName] != null)
          );
        })
        .sort((a, b) => a.localeCompare(b));

      comparisonFields =
        dataSource.isTimeBased() && dataSource.timeFieldName
          ? [dataSource.timeFieldName, ...sortedFields]
          : sortedFields;
    }

    if (baseDoc && !showMatchingValues) {
      comparisonFields = comparisonFields.filter((fieldName) =>
        comparisonDocs.some(
          (doc) => !isEqual(doc.flattened[fieldName], baseDoc.flattened[fieldName])
        )
      );
    }

    const totalFields = comparisonFields.length;

    if (totalFields > MAX_COMPARISON_FIELDS) {
      comparisonFields = comparisonFields.slice(0, MAX_COMPARISON_FIELDS);
    }

    return { comparisonFields, totalFields };
  }, [baseDoc, comparisonDocs, dataSource, selectedFieldNames, showAllFields, showMatchingValues]);
};
