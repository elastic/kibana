/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { ESQLVariableType } from '@kbn/esql-types';
import { SuggestionCategory } from '../utils';
import { setup } from './helpers';

describe('autocomplete.suggest', () => {
  describe('FILLNULL value controls', () => {
    test.each([true, false])(
      'suggests existing value controls with control creation enabled: %s',
      async (supportsControls) => {
        const { suggest } = await setup();
        const suggestions = await suggest('FROM a | FILLNULL /', {
          callbacks: {
            canSuggestVariables: () => supportsControls,
            getVariables: () => [
              { key: 'replacement', value: 'unknown', type: ESQLVariableType.VALUES },
              { key: 'field', value: 'agent.name', type: ESQLVariableType.FIELDS },
            ],
          },
        });

        expect(suggestions).toContainEqual(expect.objectContaining({ text: '?replacement' }));
        expect(suggestions).not.toContainEqual(expect.objectContaining({ text: '??field' }));
        const createControl = suggestions.find(
          ({ command }) => command?.id === 'esql.control.values.create'
        );
        if (supportsControls) {
          expect(createControl).toEqual(
            expect.objectContaining({
              label: 'Create control',
              command: expect.objectContaining({
                arguments: [{ triggerSource: 'smart_suggestion' }],
              }),
            })
          );
        } else {
          expect(createControl).toBeUndefined();
        }
      }
    );
  });

  describe('create control suggestion', () => {
    test('suggests `Create control` option if questionmark is typed', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM a | LIMIT ?/', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'value',
              value: 10,
              type: ESQLVariableType.VALUES,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'agent.name', type: 'keyword', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'question_mark' }],
            id: 'esql.control.values.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0000',
        })
      );

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'value',
          text: 'value',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0001',
        })
      );
    });

    test('suggests `Create control` option for aggregations', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM a | STATS /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'clientip', type: 'ip', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'smart_suggestion' }],
            id: 'esql.control.functions.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0000',
        })
      );
    });

    test('suggests `??function` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM a | STATS col0 = /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'function',
              value: 'avg',
              type: ESQLVariableType.FUNCTIONS,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'clientip', type: 'ip', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: '??function',
          text: '??function',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0001',
        })
      );
    });

    test('suggests `Create control` option for grouping', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM a | STATS BY /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'clientip', type: 'ip', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'smart_suggestion' }],
            id: 'esql.control.fields.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0002',
        })
      );
    });

    test('suggests `??field` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM a | STATS BY /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'field',
              value: 'clientip',
              type: ESQLVariableType.FIELDS,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'clientip', type: 'ip', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: '??field',
          text: '??field',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0000',
        })
      );
    });

    test('suggests `?interval` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_a | STATS BY BUCKET(@timestamp, /)', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'interval',
              value: '1 hour',
              type: ESQLVariableType.TIME_LITERAL,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: '@timestamp', type: 'date', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: '?interval',
          text: '?interval',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0000',
        })
      );
    });

    test('suggests `?multiValue` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_a | WHERE MV_CONTAINS( /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'interval',
              value: '1 hour',
              type: ESQLVariableType.TIME_LITERAL,
            },
            {
              key: 'multiValue',
              value: ['value1', 'value2'],
              type: ESQLVariableType.MULTI_VALUES,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: '@timestamp', type: 'date', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: '?multiValue',
          text: '?multiValue',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0004',
        })
      );
    });

    test('suggests `Create control` option when ? is being typed', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_b | STATS PERCENTILE(bytes, ?/)', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'bytes', type: 'double', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'question_mark' }],
            id: 'esql.control.values.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0000',
        })
      );
    });

    test('suggests `Create control` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_b | WHERE agent.name == /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'agent.name', type: 'keyword', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'smart_suggestion' }],
            id: 'esql.control.values.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0000',
        })
      );
    });

    test('suggests a values `Create control` option in an IN list', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_b | WHERE agent.name IN (/', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'agent.name', type: 'keyword', userDefined: false }]),
        },
      });

      const controlSuggestions = suggestions.filter(({ label }) => label === 'Create control');
      expect(controlSuggestions.map(({ command }) => command?.id)).toEqual([
        'esql.control.values.create',
      ]);
    });

    test('suggests `?value` option', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_b | WHERE agent.name == /', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [
            {
              key: 'value',
              value: 'java',
              type: ESQLVariableType.VALUES,
            },
          ],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'agent.name', type: 'keyword', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: '?value',
          text: '?value',
          kind: 'Constant',
          detail: 'Named parameter',
          category: 'user_defined_column',
          sortText: '0001',
        })
      );
    });

    test('suggests `Create control` option when a questionmark is typed', async () => {
      const { suggest } = await setup();

      const suggestions = await suggest('FROM index_b | WHERE agent.name == ?/', {
        callbacks: {
          canSuggestVariables: () => true,
          getVariables: () => [],
          getColumnsFor: () =>
            Promise.resolve([{ name: 'agent.name', type: 'keyword', userDefined: false }]),
        },
      });

      expect(suggestions).toContainEqual(
        expect.objectContaining({
          label: 'Create control',
          text: '',
          kind: 'Issue',
          detail: 'Click to create',
          command: {
            arguments: [{ triggerSource: 'question_mark' }],
            id: 'esql.control.values.create',
            title: 'Click to create',
          },
          category: SuggestionCategory.CUSTOM_ACTION,
          sortText: '0000',
        })
      );
    });
  });
});
