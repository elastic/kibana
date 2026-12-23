/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import { isOptionNode } from '@elastic/esql';
import type { ESQLAstAllCommands, ESQLAstEqlCommand } from '@elastic/esql/types';
import type {
  MapParameters,
  MapParameterValues,
} from '../../definitions/utils/autocomplete/map_expression';
import { getCommandMapExpressionSuggestions } from '../../definitions/utils/autocomplete/map_expression';
import { withAutoSuggest } from '../../definitions/utils/autocomplete/helpers';
import { buildFieldsDefinitions } from '../../definitions/utils/functions';
import { getIndicesBrowserSuggestion } from '../../definitions/utils/autocomplete/resource_browser_suggestions';
import { getSourceSuggestions, sourceExists } from '../../definitions/utils/sources';
import { endsWithWhitespace } from '../../definitions/utils/regex';
import { SuggestionCategory } from '../../../language/autocomplete/utils/sorting/types';
import {
  buildAddValuePlaceholder,
  buildMapValueCompleteItem,
  commaCompleteItem,
  newLineAndPipeCompleteItems,
} from '../complete_items';
import { metadataSuggestion } from '../options/metadata';
import type { ICommandCallbacks, ICommandContext, ISuggestionItem } from '../types';
import { EQL_METADATA_FIELDS, EQL_OPTIONS } from './options';

export enum EqlPosition {
  SOURCES = 'sources',
  AFTER_SOURCES = 'after_sources',
  QUERY_STRING = 'query_string',
  AFTER_QUERY = 'after_query',
  METADATA = 'metadata',
  AFTER_WITH_KEYWORD = 'after_with_keyword',
  WITHIN_OPTIONS = 'within_options',
  AFTER_COMMAND = 'after_command',
}

const TRIPLE_QUOTE = '"""';

/**
 * Whether the text, which starts where the EQL query string can start, ends inside an open string.
 * Counting quotes is not enough: a triple-quoted EQL query usually contains double quotes.
 */
const endsInsideString = (text: string): boolean => {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(TRIPLE_QUOTE)) {
    return !trimmed.slice(TRIPLE_QUOTE.length).includes(TRIPLE_QUOTE);
  }
  if (trimmed.startsWith('"')) {
    // Skip the escaped characters, then look for the closing quote.
    return !/"/.test(trimmed.slice(1).replace(/\\./g, ''));
  }
  return false;
};

export const getPosition = (
  command: ESQLAstEqlCommand,
  innerText: string,
  cursorPosition: number
): EqlPosition => {
  const options = command.args.filter(isOptionNode);
  const withOption = options.find(({ name }) => name === 'with');

  if (withOption) {
    const map = command.namedParameters;
    // After `WITH` and before `{`, the parser gives an empty incomplete map, or none.
    if (!map?.text) {
      return EqlPosition.AFTER_WITH_KEYWORD;
    }
    // An unclosed map reaches the cursor, a closed one ends at its `}`.
    const isWithinMap = map.incomplete || cursorPosition <= map.location.max;
    return isWithinMap ? EqlPosition.WITHIN_OPTIONS : EqlPosition.AFTER_COMMAND;
  }

  if (options.some(({ name }) => name === 'metadata')) {
    return EqlPosition.METADATA;
  }

  const lastSource = command.sources[command.sources.length - 1];
  if (!lastSource) {
    return EqlPosition.SOURCES;
  }

  const textAfterSources = innerText.slice(lastSource.location.max + 1);
  const { query } = command;
  if (endsInsideString(textAfterSources) || (query && cursorPosition <= query.location.max)) {
    return EqlPosition.QUERY_STRING;
  }

  if (query) {
    return EqlPosition.AFTER_QUERY;
  }

  // `EQL index` or `EQL index, ` (with or without the next source being typed).
  if (textAfterSources === '' || /^\s*,\s*$/.test(textAfterSources)) {
    return EqlPosition.SOURCES;
  }

  return EqlPosition.AFTER_SOURCES;
};

// The items below are built lazily: the registry imports this file while `complete_items`,
// `options/metadata` and the sorting categories are still loading.
const getQueryStringCompleteItems = (): ISuggestionItem[] => [
  {
    label: i18n.translate('esqlLanguage.commands.eql.autocomplete.queryLabel', {
      defaultMessage: 'EQL query',
    }),
    text: '"$0"',
    asSnippet: true,
    kind: 'Value',
    detail: i18n.translate('esqlLanguage.commands.eql.autocomplete.queryDetail', {
      defaultMessage: 'The EQL query to run, as a string',
    }),
    category: SuggestionCategory.VALUE,
  },
  {
    label: i18n.translate('esqlLanguage.commands.eql.autocomplete.tripleQuotedQueryLabel', {
      defaultMessage: 'EQL query (triple quotes)',
    }),
    text: `${TRIPLE_QUOTE}$0${TRIPLE_QUOTE}`,
    asSnippet: true,
    kind: 'Value',
    detail: i18n.translate('esqlLanguage.commands.eql.autocomplete.tripleQuotedQueryDetail', {
      defaultMessage: 'The EQL query to run, with no need to escape its double quotes',
    }),
    category: SuggestionCategory.VALUE,
  },
];

// A keyword like WITH, so after the query string it comes first and the command terminators last:
// METADATA, WITH, new line, pipe.
const getMetadataCompleteItem = (): ISuggestionItem => ({
  ...metadataSuggestion,
  category: SuggestionCategory.LANGUAGE_KEYWORD,
});

// Without `size`, the EQL engine returns only 10 matches, so it comes with WITH.
const getWithSizeCompleteItem = (): ISuggestionItem =>
  withAutoSuggest({
    label: 'WITH',
    text: 'WITH { "size": $0 }',
    asSnippet: true,
    kind: 'Reference',
    detail: i18n.translate('esqlLanguage.commands.eql.autocomplete.withDetail', {
      defaultMessage: 'EQL options, such as the number of matches to return (10 by default)',
    }),
    category: SuggestionCategory.LANGUAGE_KEYWORD,
  });

const getMapParameters = (): MapParameters =>
  Object.fromEntries(
    EQL_OPTIONS.map(({ name, valueType, values, description }): [string, MapParameterValues] => [
      name,
      {
        type: valueType === 'integer' ? 'number' : valueType === 'boolean' ? 'boolean' : 'string',
        description,
        suggestions: (valueType === 'boolean' ? ['true', 'false'] : values).map((value) =>
          buildMapValueCompleteItem(value)
        ),
      },
    ])
  );

const suggestSources = async (
  command: ESQLAstEqlCommand,
  innerText: string,
  callbacks?: ICommandCallbacks,
  context?: ICommandContext
): Promise<ISuggestionItem[]> => {
  const sources = context?.sources ?? [];
  const lastSource = command.sources[command.sources.length - 1];
  // The source being typed, read from the text: the parser can already have split it.
  const typedSource =
    lastSource && !/[\s,]$/.test(innerText) ? innerText.slice(lastSource.location.min) : '';

  // A complete source: go on with another source or the EQL query.
  if (typedSource && sourceExists(typedSource, new Set(sources.map(({ name }) => name)))) {
    return [
      withAutoSuggest({ ...commaCompleteItem, filterText: typedSource, text: `${typedSource}, ` }),
      ...getQueryStringCompleteItems().map((item) => ({
        ...item,
        filterText: typedSource,
        text: `${typedSource} ${item.text}`,
      })),
    ];
  }

  const usedSources = command.sources
    .map(({ name }) => name)
    .filter((name) => name !== typedSource);
  const suggestions = getSourceSuggestions(sources, usedSources);

  const indicesBrowserSuggestion = await getIndicesBrowserSuggestion({ callbacks, context });
  return indicesBrowserSuggestion ? [indicesBrowserSuggestion, ...suggestions] : suggestions;
};

// What can follow a metadata field: another field, the options or the next command.
const getAfterMetadataFieldItems = (usedFields: string[]): ISuggestionItem[] => {
  const hasUnusedFields = EQL_METADATA_FIELDS.some((name) => !usedFields.includes(name));
  return [
    ...(hasUnusedFields ? [withAutoSuggest(commaCompleteItem)] : []),
    getWithSizeCompleteItem(),
    ...newLineAndPipeCompleteItems,
  ];
};

const suggestMetadata = (command: ESQLAstEqlCommand, innerText: string): ISuggestionItem[] => {
  const usedFields = (command.metadataFields ?? []).map(({ name }) => name).filter(Boolean);
  const typedWord = innerText.match(/[^\s,]*$/)?.[0] ?? '';

  // `METADATA _id`: go on from the field, which the items keep so the editor still matches them.
  if (EQL_METADATA_FIELDS.includes(typedWord)) {
    const getTextAfterField = ({ text }: ISuggestionItem) => {
      if (text === ',') {
        return `${typedWord}, `;
      }
      return text === '\n' ? `${typedWord}\n` : `${typedWord} ${text}`;
    };

    return getAfterMetadataFieldItems(usedFields).map((item) => ({
      ...item,
      filterText: typedWord,
      text: getTextAfterField(item),
    }));
  }

  // After `METADATA ` or a comma, or while a field is typed: the fields, which the editor filters
  // by the typed word.
  if (typedWord || /(?:,|METADATA)\s+$/i.test(innerText)) {
    return buildFieldsDefinitions(EQL_METADATA_FIELDS.filter((name) => !usedFields.includes(name)));
  }

  // `METADATA _id `
  return getAfterMetadataFieldItems(usedFields);
};

export async function autocomplete(
  query: string,
  command: ESQLAstAllCommands,
  callbacks?: ICommandCallbacks,
  context?: ICommandContext,
  cursorPosition: number = query.length
): Promise<ISuggestionItem[]> {
  const eqlCommand = command as ESQLAstEqlCommand;
  const innerText = query.substring(0, cursorPosition);

  switch (getPosition(eqlCommand, innerText, cursorPosition)) {
    case EqlPosition.SOURCES:
      return suggestSources(eqlCommand, innerText, callbacks, context);

    case EqlPosition.AFTER_SOURCES:
      return [commaCompleteItem, ...getQueryStringCompleteItems()];

    case EqlPosition.QUERY_STRING:
      // The EQL query is a different language.
      return [];

    case EqlPosition.AFTER_QUERY:
      return [getMetadataCompleteItem(), getWithSizeCompleteItem(), ...newLineAndPipeCompleteItems];

    case EqlPosition.METADATA:
      return suggestMetadata(eqlCommand, innerText);

    case EqlPosition.AFTER_WITH_KEYWORD: {
      const placeholder = buildAddValuePlaceholder('config');
      if (endsWithWhitespace(innerText)) {
        return [placeholder];
      }
      // Right after `WITH`: keep the typed word and add the space before the `{`.
      return [
        {
          ...placeholder,
          text: ` ${placeholder.text}`,
          filterText: undefined,
          preserveTypedPrefix: true,
        },
      ];
    }

    case EqlPosition.WITHIN_OPTIONS:
      return getCommandMapExpressionSuggestions(innerText, getMapParameters(), false, true);

    case EqlPosition.AFTER_COMMAND:
      return newLineAndPipeCompleteItems;
  }
}
