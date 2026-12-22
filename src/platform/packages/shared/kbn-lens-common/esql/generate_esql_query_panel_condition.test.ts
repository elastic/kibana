/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp } from 'lodash';
import {
  buildEsqlConversionCasesByGroup,
  createEsqlConversionInput,
  isSuccessfulEsqlConversionCase,
  type SuccessfulEsqlConversionCase,
} from '@kbn/lens-test-helpers';
import type { DateRange, IndexPattern } from '../types';
import type { FormBasedLayer, GenericIndexPatternColumn } from '../datasources/types';
import type { Filter } from '@kbn/es-query';
import { generateEsqlQuery } from './generate_esql_query';
import { getPanelQueryCondition } from './panel_query_condition';

const PANEL_CONDITION = 'KQL("extension : css")';

const generateWithPanelCondition = (
  conversionCase: SuccessfulEsqlConversionCase,
  panelCondition: string = PANEL_CONDITION
) => {
  const { esAggEntries, layer, indexPattern, uiSettings, dateRange, now, columnRoles } =
    createEsqlConversionInput(conversionCase);

  return generateEsqlQuery(
    esAggEntries as unknown as Array<readonly [string, GenericIndexPatternColumn]>,
    layer as unknown as FormBasedLayer,
    indexPattern as unknown as IndexPattern,
    uiSettings,
    dateRange as unknown as DateRange,
    now,
    columnRoles,
    panelCondition
  );
};

// Top values cases rank their terms in `IN (FROM …)` subqueries, which have their own source.
const casesWithSubquery = Object.values(buildEsqlConversionCasesByGroup())
  .flat()
  .filter(isSuccessfulEsqlConversionCase)
  .filter(({ expected }) => expected.esql.includes('IN ('));

const everySourceHasPanelCondition = (
  esql: string,
  panelCondition: string = PANEL_CONDITION
): boolean => {
  const sources = esql.match(/\bFROM\b/g)?.length ?? 0;
  const filteredSources =
    esql.match(new RegExp(`FROM [^|]+\\| WHERE ${escapeRegExp(panelCondition)}`, 'g'))?.length ?? 0;
  return sources > 1 && filteredSources === sources;
};

describe('generateEsqlQuery with a panel query condition', () => {
  it('applies the panel condition to every source, including the Top values subqueries', () => {
    const unfiltered = casesWithSubquery
      .filter((conversionCase) => {
        const result = generateWithPanelCondition(conversionCase);
        return !result.success || !everySourceHasPanelCondition(result.esql);
      })
      .map(({ description }) => description);

    expect(casesWithSubquery.length).toBeGreaterThan(0);
    expect(unfiltered).toEqual([]);
  });

  it('applies the panel query and pills condition to every source, including the Top values subqueries', () => {
    const conversionCase = casesWithSubquery.find(({ dataset }) => dataset.fieldTypes.bytes);
    if (!conversionCase) {
      throw new Error('Expected a Top values case with a bytes field');
    }
    const { indexPattern } = createEsqlConversionInput(conversionCase);
    const bytesExistsPill: Filter = {
      meta: { key: 'bytes' },
      query: { exists: { field: 'bytes' } },
    };
    const panelCondition = getPanelQueryCondition({
      panelQuery: { query: 'extension : css', language: 'kuery' },
      panelFilters: [bytesExistsPill],
      // The conversion fixtures have no data view only fields
      indexPattern: { ...indexPattern, fields: [] } as unknown as IndexPattern,
    });
    if (!panelCondition.success || !panelCondition.condition) {
      throw new Error('Expected a panel condition');
    }

    const result = generateWithPanelCondition(conversionCase, panelCondition.condition);

    // The query is printed from its AST, which drops the parentheses that the precedence makes redundant
    expect(
      result.success &&
        everySourceHasPanelCondition(result.esql, 'KQL("extension : css") AND bytes IS NOT NULL')
    ).toBe(true);
  });
});
