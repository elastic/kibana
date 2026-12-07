/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Language } from '@kbn/securitysolution-io-ts-alerting-types';
import type { Filter, EsQueryConfig, DataViewBase, DataViewFieldBase } from '@kbn/es-query';
import { buildEsQuery } from '@kbn/es-query';

import type {
  IndexPatternArray,
  api_detection_engine_model_rule_schema_RuleQuery as RuleQuery,
} from '@kbn/security-solution-detection-common';
import type { ESBoolQuery } from '../../../../../common/typed_json';

export const getQueryFilter = ({
  query,
  language,
  filters,
  index,
  exceptionFilter,
  fields,
}:
  | {
      query: RuleQuery;
      language: Language;
      filters: unknown;
      index: IndexPatternArray;
      exceptionFilter: Filter | undefined;
      fields?: DataViewFieldBase[];
    }
  | {
      index: undefined;
      query: RuleQuery;
      language: 'esql';
      filters: unknown;
      exceptionFilter: Filter | undefined;
      fields?: DataViewFieldBase[];
    }): ESBoolQuery => {
  const indexPattern: DataViewBase = {
    fields: fields ?? [],
    title: (index ?? []).join(),
  };

  const config: EsQueryConfig = {
    allowLeadingWildcards: true,
    queryStringOptions: { analyze_wildcard: true },
    ignoreFilterIfFieldNotInIndex: false,
    dateFormatTZ: 'Zulu',
  };

  const initialQuery = { query, language };
  const allFilters = getAllFilters(filters as Filter[], exceptionFilter);

  return buildEsQuery(indexPattern, initialQuery, allFilters, config);
};

export const getAllFilters = (filters: Filter[], exceptionFilter: Filter | undefined): Filter[] => {
  if (exceptionFilter != null) {
    return [...filters, exceptionFilter];
  } else {
    return [...filters];
  }
};
