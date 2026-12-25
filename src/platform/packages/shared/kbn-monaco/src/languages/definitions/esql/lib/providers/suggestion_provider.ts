/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getIndexSourcesFromQuery, suggest } from '@kbn/esql-language';
import { i18n } from '@kbn/i18n';
import { monaco, isCancellationError } from '../../../../../monaco_imports';
import { createCancellableCallbacks, createMonacoProvider } from './providers_factory';
import { wrapAsMonacoSuggestions } from '../converters/suggestions';
import { filterSuggestionsWithCustomCommands, monacoPositionToOffset } from '../shared/utils';
import type { ESQLDependencies } from './types';
import { handleInterruptibleMonacoOperation } from '../../../../helpers';

export const ESQL_AUTOCOMPLETE_TRIGGER_CHARS = ['(', ' ', '[', '?'];

const removeKeywordSuffix = (name: string) => {
  return name.endsWith('.keyword') ? name.slice(0, -8) : name;
};

export function getSuggestionProvider(
  deps?: ESQLDependencies
): monaco.languages.CompletionItemProvider {
  const itemContext = new WeakMap<
    monaco.languages.CompletionItem,
    {
      streamNames: string[];
      getFieldsMetadata: ESQLDependencies['getFieldsMetadata'];
    }
  >();

  return {
    triggerCharacters: ESQL_AUTOCOMPLETE_TRIGGER_CHARS,
    provideCompletionItems: (async (model, position, _context, token) => {
      return createMonacoProvider({
        model,
        cancellationToken: token,
        run: async (safeModel) => {
          // Avoid returning suggestions for unfocused editors sharing the same model.
          const editors = monaco.editor
            .getEditors()
            .filter((editor) => editor.getModel() === model);
          const modelHasTextFocus =
            editors.length === 0 || editors.some((editor) => editor.hasTextFocus());

          if (!modelHasTextFocus) {
            return { suggestions: [] };
          }

          const resolvedCallbacks = deps?.getModelDependencies?.(model) ?? deps;
          const resolvedDeps = resolvedCallbacks
            ? ({ ...deps, ...resolvedCallbacks } as ESQLDependencies)
            : deps;
          const fullText = safeModel.getValue();
          const offset = monacoPositionToOffset(fullText, position);

          const computeStart = performance.now();
          const cancellableCallbacks = createCancellableCallbacks(resolvedDeps, token);
          let hasAskedForSources = false;
          const getSources = cancellableCallbacks?.getSources;
          const suggestions = await suggest(
            fullText,
            offset,
            getSources
              ? {
                  ...cancellableCallbacks,
                  getSources: (...args) => {
                    hasAskedForSources = true;
                    return getSources(...args);
                  },
                }
              : cancellableCallbacks
          );

          const suggestionsWithCustomCommands = filterSuggestionsWithCustomCommands(suggestions);

          if (suggestionsWithCustomCommands.length) {
            resolvedDeps?.telemetry?.onSuggestionsWithCustomCommandShown?.(
              suggestionsWithCustomCommands
            );
          }

          const result = wrapAsMonacoSuggestions(suggestions, fullText);
          // The suggestions were built before every source was loaded: Monaco then asks again as
          // the user types, and the sources that arrived in the meantime show up.
          if (hasAskedForSources && resolvedDeps?.hasPendingSources?.()) {
            result.incomplete = true;
          }
          const computeEnd = performance.now();

          resolvedDeps?.telemetry?.onSuggestionsReady?.(
            computeStart,
            computeEnd,
            safeModel.getValueLength(),
            safeModel.getLineCount()
          );

          const streamNames = getIndexSourcesFromQuery(fullText).filter(
            (name) => !name.includes('*')
          );
          for (const suggestion of result.suggestions) {
            itemContext.set(suggestion, {
              streamNames,
              getFieldsMetadata: resolvedDeps?.getFieldsMetadata,
            });
          }

          return result;
        },
        emptyResult: { suggestions: [] },
      });
    }) satisfies monaco.languages.CompletionItemProvider['provideCompletionItems'],
    resolveCompletionItem: (async (item, token) => {
      try {
        return await handleInterruptibleMonacoOperation(async () => {
          const context = itemContext.get(item);
          if (!context?.getFieldsMetadata) return item;

          const fieldsMetadataClient = await context.getFieldsMetadata;
          if (!fieldsMetadataClient) return item;

          // Fetch the full ECS field list upfront as a single lightweight check.
          // The client caches this result, so subsequent calls are free.
          const fullEcsMetadataList = await fieldsMetadataClient.find({ attributes: ['type'] });

          if (item.kind !== monaco.languages.CompletionItemKind.Variable) return item;
          if (typeof item.label !== 'string') return item;

          const strippedFieldName = removeKeywordSuffix(item.label);
          const { streamNames } = context;
          const documentationParts: string[] = [];

          if (fieldsMetadataClient.findSemanticDefinitions) {
            const prefix = ['resource.attributes.', 'attributes.'].find((candidate) =>
              strippedFieldName.startsWith(candidate)
            );
            const fieldNames = prefix
              ? [strippedFieldName, strippedFieldName.slice(prefix.length)]
              : [strippedFieldName];
            const catalog = await fieldsMetadataClient.findSemanticDefinitions(fieldNames);
            const semanticDescriptions = catalog.definitions.flatMap(
              ({ registryId, kind, name, definition }) =>
                typeof definition.brief === 'string'
                  ? [
                      i18n.translate('monaco.esql.semanticCatalog.definitionDescription', {
                        defaultMessage: '{registry} ({kind}, {name}): {description}',
                        values: { registry: registryId, kind, name, description: definition.brief },
                      }),
                    ]
                  : []
            );
            if (semanticDescriptions.length) {
              documentationParts.push(
                i18n.translate('monaco.esql.semanticCatalog.documentationLabel', {
                  defaultMessage: 'Semantic catalog',
                }),
                semanticDescriptions.join('\n\n')
              );
            }
          }

          // 1. ECS description
          if (fullEcsMetadataList && Object.hasOwn(fullEcsMetadataList.fields, strippedFieldName)) {
            const ecsMetadata = await fieldsMetadataClient.find({
              fieldNames: [strippedFieldName],
              attributes: ['description'],
            });
            const ecsDescription = ecsMetadata.fields[strippedFieldName]?.description;
            if (ecsDescription) {
              documentationParts.push(ecsDescription);
            }
          }

          // 2. Stream descriptions
          if (streamNames?.length) {
            const streamMetadata = await fieldsMetadataClient.find({
              fieldNames: [strippedFieldName],
              attributes: ['description'],
              streamNames,
              source: ['streams'],
            });
            const streamParts = streamNames.flatMap((streamName) => {
              const streamDescription =
                streamMetadata.streamFields[streamName]?.[strippedFieldName]?.description;
              return streamDescription
                ? [`Per **${streamName}** stream: ${streamDescription}`]
                : [];
            });
            if (streamParts.length > 0) {
              if (documentationParts.length > 0) {
                documentationParts.push('---');
              }
              documentationParts.push(streamParts.join('\n\n'));
            }
          }

          if (documentationParts.length === 0) {
            return item;
          }

          return {
            ...item,
            documentation: {
              value: documentationParts.join('\n\n'),
            },
          };
        }, token);
      } catch (error) {
        if (isCancellationError(error)) {
          return item;
        }
        throw error;
      }
    }) satisfies monaco.languages.CompletionItemProvider['resolveCompletionItem'],
  };
}
