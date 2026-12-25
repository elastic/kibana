/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLControlVariable } from '@kbn/esql-types';
import { PromQLParser, type PromQLAstQueryExpression } from '@elastic/esql';
import type { ICommandContext, ISuggestionItem } from '../../../../registry/types';
import { getQueryPosition } from './query_position';
import { getPreGroupedAggregationName } from '../../promql';
import { correctPromqlQuerySyntax, removeAutocompleteMarkers } from '../../ast';
import { buildVectorSuggestions } from './query_positions/suggestion_helpers';
import { positionHandlers } from './query_positions/dispatcher';

interface SuggestForPromqlQueryInput {
  columns: ICommandContext['columns'] | undefined;
  shouldWrap: boolean;
  queryText?: string;
  cursorRelative?: number;
  variables?: ESQLControlVariable[];
  supportsControls?: boolean;
}

/** Corrects partial PromQL syntax, parses it, and strips autocomplete markers from the AST. */
function parsePromqlAutocompleteQuery(query: string): {
  correctedQuery: string;
  root: PromQLAstQueryExpression;
} {
  const correctedQuery = correctPromqlQuerySyntax(query);
  const { root } = PromQLParser.parse(correctedQuery);

  return {
    correctedQuery,
    root: removeAutocompleteMarkers(root),
  };
}

export function suggestForPromqlQuery(input: SuggestForPromqlQueryInput): ISuggestionItem[] {
  const { columns, shouldWrap, queryText, cursorRelative, variables, supportsControls } = input;

  if (!queryText || cursorRelative === undefined) {
    return buildVectorSuggestions(columns, [], shouldWrap);
  }

  const { correctedQuery, root } = parsePromqlAutocompleteQuery(queryText);
  const position = getQueryPosition(root, cursorRelative, correctedQuery);
  const preGroupedAgg = getPreGroupedAggregationName(correctedQuery.slice(0, cursorRelative));

  return (
    positionHandlers[position.type]?.({
      position,
      columns,
      shouldWrap,
      preGroupedAgg,
      variables,
      supportsControls,
    }) ?? []
  );
}
