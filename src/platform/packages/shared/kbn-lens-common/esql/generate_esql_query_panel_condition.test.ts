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
import { generateEsqlQuery } from './generate_esql_query';

const PANEL_CONDITION = 'KQL("extension : css")';

const generateWithPanelCondition = (conversionCase: SuccessfulEsqlConversionCase) => {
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
    PANEL_CONDITION
  );
};

// Top values cases rank their terms in `IN (FROM …)` subqueries, which have their own source.
const casesWithSubquery = Object.values(buildEsqlConversionCasesByGroup())
  .flat()
  .filter(isSuccessfulEsqlConversionCase)
  .filter(({ expected }) => expected.esql.includes('IN ('));

const everySourceHasPanelCondition = (esql: string): boolean => {
  const sources = esql.match(/\bFROM\b/g)?.length ?? 0;
  const filteredSources =
    esql.match(new RegExp(`FROM [^|]+\\| WHERE ${escapeRegExp(PANEL_CONDITION)}`, 'g'))?.length ??
    0;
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
});
