/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { EsqlOutputColumnOption } from '@kbn/lists-plugin/public';
import {
  isEsqlOutputColumnType,
  isEsqlOutputColumnsItem,
} from '@kbn/securitysolution-exceptions-common/esql_output_columns';
import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/esql_output_columns';
import { useEsqlQueryColumns } from '../../rule_creation/logic/esql_query_columns';
import type { Rule } from '../../rule_management/logic/types';

interface UseEsqlOutputColumnOptionsResult {
  /** Undefined when the form cannot suggest columns. Empty when it can, and the columns could not be read. */
  options: EsqlOutputColumnOption[] | undefined;
  isLoading: boolean;
}

/**
 * The columns that the query of the rule returns, to suggest as the field of an exception item that applies to the ES|QL output columns.
 * Only an item with one ES|QL rule has suggestions. The columns are those of the saved query, without any exception. When the columns
 * cannot be read (for example, the user cannot read the indices of the query), the options are empty and the field takes any name. For any
 * other item the options are undefined, and the field is a plain text box.
 */
export const useEsqlOutputColumnOptions = ({
  rules,
  appliesTo,
}: {
  rules: Rule[] | null;
  appliesTo: ExceptionAppliesTo | undefined;
}): UseEsqlOutputColumnOptionsResult => {
  const query = useMemo((): string => {
    if (
      !isEsqlOutputColumnsItem({ applies_to: appliesTo }) ||
      rules == null ||
      rules.length !== 1
    ) {
      return '';
    }
    const [rule] = rules;
    return rule.type === 'esql' ? rule.query : '';
  }, [rules, appliesTo]);

  const { columns, isLoading } = useEsqlQueryColumns(query);

  const options = useMemo(
    (): EsqlOutputColumnOption[] | undefined =>
      query === ''
        ? undefined
        : columns.map(({ name, meta: { esType } }) => ({
            name,
            type: esType,
            supported: isEsqlOutputColumnType(esType),
          })),
    [query, columns]
  );

  return { options, isLoading: query !== '' && isLoading };
};
