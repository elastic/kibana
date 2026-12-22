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
import { BooleanRelation, FILTERS, type CombinedFilter, type Filter } from '@kbn/es-query';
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

  const bytesExistsPill: Filter = {
    meta: { key: 'bytes' },
    query: { exists: { field: 'bytes' } },
  };
  const bytesOrPill: CombinedFilter = {
    meta: {
      type: FILTERS.COMBINED,
      relation: BooleanRelation.OR,
      params: [bytesExistsPill, { meta: { key: 'bytes' }, query: { match_phrase: { bytes: 0 } } }],
    },
  };

  const negatedBytesRangePill: Filter = {
    meta: { key: 'bytes', type: 'range', negate: true },
    query: { range: { bytes: { gte: 1000, lt: 5000 } } },
  };

  // The query is printed from its AST, which drops only the parentheses that the precedence makes redundant
  it.each<[string, Filter, string]>([
    [
      'a negated range pill',
      negatedBytesRangePill,
      'KQL("extension : css") AND (bytes IS NULL OR NOT (bytes >= 1000 AND bytes < 5000))',
    ],
    ['an OR pill', bytesOrPill, 'KQL("extension : css") AND (bytes IS NOT NULL OR (bytes : 0))'],
  ])(
    'applies the panel query and %s to every source, including the Top values subqueries',
    (_, pill, printedCondition) => {
      const conversionCase = casesWithSubquery.find(({ dataset }) => dataset.fieldTypes.bytes);
      if (!conversionCase) {
        throw new Error('Expected a Top values case with a bytes field');
      }
      const { indexPattern } = createEsqlConversionInput(conversionCase);
      const panelCondition = getPanelQueryCondition({
        panelQuery: { query: 'extension : css', language: 'kuery' },
        panelFilters: [pill],
        // The conversion fixtures have no data view only fields
        indexPattern: { ...indexPattern, fields: [] } as unknown as IndexPattern,
      });
      if (!panelCondition.success || !panelCondition.condition) {
        throw new Error('Expected a panel condition');
      }

      const result = generateWithPanelCondition(conversionCase, panelCondition.condition);

      expect(result.success && everySourceHasPanelCondition(result.esql, printedCondition)).toBe(
        true
      );
    }
  );
});
