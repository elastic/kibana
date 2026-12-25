/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type ESQLCallbacks,
  ESQLVariableType,
  type PartialFieldsMetadataClient,
} from '@kbn/esql-types';
import { monaco } from '../../../../../monaco_imports';
import { ESQLLang, type ESQLDependencies } from '../../language';
import { createDisposedTextModel, createField, createTextModel } from './test_helpers';

export const getCompletionItemFromProvider = async (
  suggestionProvider: monaco.languages.CompletionItemProvider,
  model: monaco.editor.ITextModel,
  label: string,
  tokenSource: monaco.CancellationTokenSource,
  position = new monaco.Position(1, model.getValue().length + 1)
) => {
  const result = await suggestionProvider.provideCompletionItems(
    model,
    position,
    {} as monaco.languages.CompletionContext,
    tokenSource.token
  );
  return result?.suggestions.find((suggestion) => suggestion.label === label);
};

describe('suggestion_provider', () => {
  describe('sources that are still loading', () => {
    const provide = async (value: string, deps: ESQLDependencies) => {
      const model = createTextModel({ value });
      const tokenSource = new monaco.CancellationTokenSource();
      try {
        return await ESQLLang.getSuggestionProvider(deps).provideCompletionItems(
          model,
          new monaco.Position(1, value.length + 1),
          {} as monaco.languages.CompletionContext,
          tokenSource.token
        );
      } finally {
        tokenSource.dispose();
      }
    };
    const getSources = async () => [{ name: 'logs', hidden: false }];

    it('marks the suggestions as incomplete, so that Monaco asks again as the user types', async () => {
      const result = await provide('FROM ', { getSources, hasPendingSources: () => true });

      expect(result?.suggestions.map(({ label }) => label)).toContain('logs');
      expect(result?.incomplete).toBe(true);
    });

    it('does not mark the suggestions as incomplete once every source is loaded', async () => {
      const result = await provide('FROM ', { getSources, hasPendingSources: () => false });

      expect(result?.suggestions.map(({ label }) => label)).toContain('logs');
      expect(result?.incomplete).toBe(false);
    });

    it('does not mark suggestions that are not built from the sources', async () => {
      const result = await provide('FROM logs | WHERE ', {
        getSources,
        hasPendingSources: () => true,
        getColumnsFor: async () => [createField('host')],
      });

      expect(result?.suggestions.map(({ label }) => label)).toContain('host');
      expect(result?.incomplete).toBe(false);
    });
  });

  describe('resolveCompletionItem', () => {
    let tokenSource: monaco.CancellationTokenSource;

    beforeEach(() => {
      tokenSource = new monaco.CancellationTokenSource();
    });

    afterEach(() => {
      tokenSource.cancel();
      tokenSource.dispose();
      jest.clearAllMocks();
    });

    it('shows semantic definitions for an existing completion without adding new suggestions', async () => {
      const findSemanticDefinitions = jest.fn().mockResolvedValue({
        definitions: [
          {
            registryId: 'otel',
            kind: 'attribute',
            name: 'test.field',
            definition: { brief: 'Semantic description' },
          },
        ],
      });
      const provider = ESQLLang.getSuggestionProvider({
        getFieldsMetadata: Promise.resolve({
          find: jest.fn().mockResolvedValue({ fields: {}, streamFields: {} }),
          findSemanticDefinitions,
        }),
        getColumnsFor: jest.fn(async () => [createField('test.field')]),
      });
      const model = createTextModel({ value: 'FROM semantic-catalog-* | WHERE ' });
      const item = await getCompletionItemFromProvider(provider, model, 'test.field', tokenSource);
      const resolved = await provider.resolveCompletionItem!(item!, tokenSource.token);
      expect(findSemanticDefinitions).toHaveBeenCalledWith(['test.field']);
      expect(resolved?.documentation).toEqual({
        value: 'Semantic catalog\n\notel (attribute, test.field): Semantic description',
      });
    });

    it('should resolve completion item with field metadata', async () => {
      const mockGetFieldsMetadata: Promise<PartialFieldsMetadataClient> = Promise.resolve({
        find: jest.fn().mockResolvedValue({
          fields: {
            'test.field': {
              type: 'keyword',
              description: 'Test field description',
            },
          },
          streamFields: {},
        }),
      });

      const suggestionProvider = ESQLLang.getSuggestionProvider({
        getFieldsMetadata: mockGetFieldsMetadata,
        getColumnsFor: jest.fn(async () => [
          createField('test.field'),
          createField('test.field.keyword'),
        ]),
      });

      const model = createTextModel({ value: 'FROM index | WHERE ' });
      const ecsItem = await getCompletionItemFromProvider(
        suggestionProvider,
        model,
        'test.field',
        tokenSource
      );
      const resolvedItem = await suggestionProvider.resolveCompletionItem!(
        ecsItem!,
        tokenSource.token
      );

      expect(resolvedItem).toEqual({
        ...ecsItem,
        documentation: {
          value: 'Test field description',
        },
      });

      const ecsItemWithKeywordSuffix = await getCompletionItemFromProvider(
        suggestionProvider,
        model,
        'test.field.keyword',
        tokenSource
      );
      const resolvedItemWithKeywordSuffix = await suggestionProvider.resolveCompletionItem!(
        ecsItemWithKeywordSuffix!,
        tokenSource.token
      );

      expect(resolvedItemWithKeywordSuffix).toEqual({
        ...ecsItemWithKeywordSuffix,
        documentation: {
          value: 'Test field description',
        },
      });
    });

    it('should return original item if field metadata is not available', async () => {
      const mockGetFieldsMetadata: Promise<PartialFieldsMetadataClient> = Promise.resolve({
        find: jest.fn().mockResolvedValue({
          fields: {},
          streamFields: {},
        }),
      });

      const suggestionProvider = ESQLLang.getSuggestionProvider({
        getFieldsMetadata: mockGetFieldsMetadata,
        getColumnsFor: jest.fn(async () => [createField('test.field')]),
      });

      const model = createTextModel({ value: 'FROM index | WHERE EVAL test.field' });
      const item = await getCompletionItemFromProvider(
        suggestionProvider,
        model,
        'test.field',
        tokenSource
      );
      const resolvedItem = await suggestionProvider.resolveCompletionItem!(
        item!,
        tokenSource.token
      );

      expect(resolvedItem).toEqual(item);
    });

    it('should never call metadata find API if not needed', async () => {
      const mockFind = jest.fn().mockResolvedValue({
        fields: {},
        streamFields: {},
      });
      const mockGetFieldsMetadata: Promise<PartialFieldsMetadataClient> = Promise.resolve({
        find: mockFind,
      });

      const suggestionProvider = ESQLLang.getSuggestionProvider({
        getFieldsMetadata: mockGetFieldsMetadata,
        getColumnsFor: jest.fn(async () => [createField('not.ecs.field')]),
      });

      // Use a wildcard query so streamNames is empty and stream fetch will not fire.
      const model = createTextModel({ value: 'FROM logs-* | ' });

      // Keyword kind (not Variable): ECS check still fires, then early return.
      const notFieldItem = await getCompletionItemFromProvider(
        suggestionProvider,
        model,
        'LIMIT',
        tokenSource
      );
      const notFieldResolvedItem = await suggestionProvider.resolveCompletionItem!(
        notFieldItem!,
        tokenSource.token
      );
      expect(mockFind).toHaveBeenCalledTimes(1);
      expect(notFieldResolvedItem).toEqual(notFieldItem);

      // Variable kind but field not in ECS
      const fieldModel = createTextModel({ value: 'FROM logs-* | WHERE ' });
      const notECSFieldItem = await getCompletionItemFromProvider(
        suggestionProvider,
        fieldModel,
        'not.ecs.field',
        tokenSource
      );

      mockFind.mockClear();

      const notECSFieldResolvedItem = await suggestionProvider.resolveCompletionItem!(
        notECSFieldItem!,
        tokenSource.token
      );
      expect(mockFind).toHaveBeenCalledTimes(1);
      expect(notECSFieldResolvedItem).toEqual(notECSFieldItem);
    });

    describe('stream descriptions', () => {
      it('should show stream description for a field when the query sources a stream', async () => {
        const mockFind = jest.fn().mockImplementation(({ streamNames, source }) => {
          if (streamNames?.includes('logs-kibana.otel-default') && source?.includes('streams')) {
            return Promise.resolve({
              fields: {},
              streamFields: {
                'logs-kibana.otel-default': {
                  'body.text': { type: 'keyword', description: 'Kibana body.text description' },
                },
              },
            });
          }
          return Promise.resolve({ fields: {}, streamFields: {} });
        });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('body.text')]),
        });

        const model = createTextModel({ value: 'FROM logs-kibana.otel-default | WHERE ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'body.text',
          tokenSource
        );
        const resolvedItem = await suggestionProvider.resolveCompletionItem!(
          item!,
          tokenSource.token
        );

        expect(resolvedItem).toEqual({
          ...item,
          documentation: {
            value: 'Per **logs-kibana.otel-default** stream: Kibana body.text description',
          },
        });
      });

      it('should combine ECS description and stream description separated by a divider', async () => {
        const mockFind = jest.fn().mockImplementation(({ streamNames, source }) => {
          if (streamNames?.includes('logs-kibana.otel-default') && source?.includes('streams')) {
            return Promise.resolve({
              fields: {},
              streamFields: {
                'logs-kibana.otel-default': {
                  'body.text': { type: 'keyword', description: 'Stream description' },
                },
              },
            });
          }
          return Promise.resolve({
            fields: {
              'body.text': { type: 'keyword', description: 'ECS description' },
            },
            streamFields: {},
          });
        });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('body.text')]),
        });

        const model = createTextModel({ value: 'FROM logs-kibana.otel-default | WHERE ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'body.text',
          tokenSource
        );
        const resolvedItem = await suggestionProvider.resolveCompletionItem!(
          item!,
          tokenSource.token
        );

        expect(resolvedItem).toEqual({
          ...item,
          documentation: {
            value:
              'ECS description\n\n---\n\nPer **logs-kibana.otel-default** stream: Stream description',
          },
        });
      });

      it('should show descriptions for multiple streams separated by a blank line', async () => {
        const mockFind = jest.fn().mockImplementation(({ streamNames, source }) => {
          if (source?.includes('streams') && streamNames?.length) {
            const streamFields: Record<string, Record<string, unknown>> = {};
            if (streamNames.includes('stream-a')) {
              streamFields['stream-a'] = {
                'my.field': { type: 'keyword', description: 'Description from stream-a' },
              };
            }
            if (streamNames.includes('stream-b')) {
              streamFields['stream-b'] = {
                'my.field': { type: 'keyword', description: 'Description from stream-b' },
              };
            }
            return Promise.resolve({ fields: {}, streamFields });
          }
          return Promise.resolve({ fields: {}, streamFields: {} });
        });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('my.field')]),
        });

        const model = createTextModel({ value: 'FROM stream-a, stream-b | WHERE ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'my.field',
          tokenSource
        );
        const resolvedItem = await suggestionProvider.resolveCompletionItem!(
          item!,
          tokenSource.token
        );

        expect(resolvedItem).toEqual({
          ...item,
          documentation: {
            value:
              'Per **stream-a** stream: Description from stream-a\n\nPer **stream-b** stream: Description from stream-b',
          },
        });
      });

      it('should not fetch stream descriptions when no stream is in the FROM clause', async () => {
        const mockFind = jest.fn().mockResolvedValue({ fields: {}, streamFields: {} });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('body.text')]),
        });

        // No FROM clause: streamNames will be empty, so no stream fetch.
        const model = createTextModel({ value: 'ROW body = "test" | EVAL ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'body',
          tokenSource
        );
        const resolvedItem = await suggestionProvider.resolveCompletionItem!(
          item!,
          tokenSource.token
        );

        expect(resolvedItem).toEqual(item);
        // Only the upfront ECS list check, no stream fetch
        expect(mockFind).toHaveBeenCalledTimes(1);
      });

      it('should strip .keyword suffix when looking up stream description', async () => {
        const mockFind = jest.fn().mockImplementation(({ fieldNames, streamNames, source }) => {
          if (
            streamNames?.includes('logs-kibana.otel-default') &&
            source?.includes('streams') &&
            fieldNames?.includes('body.text')
          ) {
            return Promise.resolve({
              fields: {},
              streamFields: {
                'logs-kibana.otel-default': {
                  'body.text': { type: 'keyword', description: 'Kibana body.text description' },
                },
              },
            });
          }
          return Promise.resolve({ fields: {}, streamFields: {} });
        });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('body.text')]),
        });

        const model = createTextModel({ value: 'FROM logs-kibana.otel-default | WHERE ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'body.text',
          tokenSource
        );
        item!.label = 'body.text.keyword';
        const resolvedItem = await suggestionProvider.resolveCompletionItem!(
          item!,
          tokenSource.token
        );

        expect(resolvedItem).toEqual({
          ...item,
          documentation: {
            value: 'Per **logs-kibana.otel-default** stream: Kibana body.text description',
          },
        });
      });

      it('should not fetch stream descriptions for wildcard sources', async () => {
        const mockFind = jest.fn().mockResolvedValue({ fields: {}, streamFields: {} });

        const suggestionProvider = ESQLLang.getSuggestionProvider({
          getFieldsMetadata: Promise.resolve({ find: mockFind }),
          getColumnsFor: jest.fn(async () => [createField('body.text')]),
        });

        const model = createTextModel({ value: 'FROM wild-* | WHERE ' });
        const item = await getCompletionItemFromProvider(
          suggestionProvider,
          model,
          'body.text',
          tokenSource
        );
        await suggestionProvider.resolveCompletionItem!(item!, tokenSource.token);

        // Wildcard source excluded: no stream fetch.
        expect(mockFind).not.toHaveBeenCalledWith(expect.objectContaining({ source: ['streams'] }));
      });
    });

    it('should call onSuggestionsWithCustomCommandShown when suggestions contain custom commands', async () => {
      const mockOnSuggestionsWithCustomCommandShown = jest.fn();

      const mockDeps: ESQLDependencies = {
        canSuggestVariables: () => true,
        getVariables: () => [
          {
            key: 'value',
            value: 10,
            type: ESQLVariableType.VALUES,
          },
        ],
        getColumnsFor: jest.fn(async () => [createField('agent.name')]),
        telemetry: {
          onSuggestionsWithCustomCommandShown: mockOnSuggestionsWithCustomCommandShown,
        },
      };

      const suggestionProvider = ESQLLang.getSuggestionProvider(mockDeps);

      const mockModel = createTextModel({ value: 'FROM index | LIMIT ?' });

      const mockPosition = new monaco.Position(1, 'FROM index | LIMIT ?'.length + 1);
      const mockContext = {} as monaco.languages.CompletionContext;

      await suggestionProvider.provideCompletionItems(
        mockModel,
        mockPosition,
        mockContext,
        tokenSource.token
      );

      expect(mockOnSuggestionsWithCustomCommandShown).toHaveBeenCalledWith([
        'esql.control.values.create',
      ]);
    });
  });

  describe('disposed model', () => {
    let tokenSource: monaco.CancellationTokenSource;

    beforeEach(() => {
      tokenSource = new monaco.CancellationTokenSource();
    });

    afterEach(() => {
      tokenSource.cancel();
      tokenSource.dispose();
    });

    it('getCompletion returns an empty list when the model is disposed without calling the model value', async () => {
      const disposedModel = createDisposedTextModel();

      const getEditorsSpy = jest.spyOn(monaco.editor, 'getEditors').mockReturnValue([
        {
          getModel: () => disposedModel,
          hasTextFocus: () => true,
        },
      ] as monaco.editor.IStandaloneCodeEditor[]);

      try {
        const suggestionProvider = ESQLLang.getSuggestionProvider();

        const result = await suggestionProvider.provideCompletionItems(
          disposedModel,
          new monaco.Position(1, 1),
          {
            triggerKind: monaco.languages.CompletionTriggerKind.Invoke,
          } as monaco.languages.CompletionContext,
          tokenSource.token
        );

        expect(result).toEqual({ suggestions: [] });
        expect(disposedModel.getValue).not.toHaveBeenCalled();
      } finally {
        getEditorsSpy.mockRestore();
      }
    });
  });

  describe('cancellation', () => {
    let tokenSource: monaco.CancellationTokenSource;

    beforeEach(() => {
      tokenSource = new monaco.CancellationTokenSource();
    });

    afterEach(() => {
      tokenSource.cancel();
      tokenSource.dispose();
    });

    it('returns empty suggestions when the token is cancelled before completions resolve', async () => {
      const settleHangs: Array<(value: unknown) => void> = [];
      const hang = () =>
        new Promise((resolve) => {
          settleHangs.push(resolve);
        });

      const suggestionProvider = ESQLLang.getSuggestionProvider({
        getColumnsFor: jest.fn(hang),
      } as unknown as ESQLCallbacks);
      const model = createTextModel({ value: 'FROM logs*' });

      const resultPromise = suggestionProvider.provideCompletionItems(
        model,
        new monaco.Position(1, 1),
        {} as monaco.languages.CompletionContext,
        tokenSource.token
      );

      tokenSource.cancel();

      await expect(resultPromise).resolves.toEqual({ suggestions: [] });

      settleHangs.forEach((resolveHang) => resolveHang(undefined));
    });

    it('returns the original item when the token is cancelled before the item resolves', async () => {
      const suggestionProvider = ESQLLang.getSuggestionProvider({
        getFieldsMetadata: Promise.resolve({
          find: jest.fn().mockResolvedValue({ fields: {}, streamFields: {} }),
        }),
      } as unknown as ESQLCallbacks);

      const item = { label: 'test.field' } as monaco.languages.CompletionItem;

      tokenSource.cancel();

      await expect(
        suggestionProvider.resolveCompletionItem!(item, tokenSource.token)
      ).resolves.toEqual(item);
    });
  });
});
