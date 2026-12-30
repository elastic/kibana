/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Scalar } from 'yaml';
import { monaco, YAML_LANG_ID } from '@kbn/monaco';
import type { ExtendedAutocompleteContext } from './context/autocomplete.types';
import { buildAutocompleteContext as buildContext } from './context/build_autocomplete_context';
import {
  getCompletionItemProvider,
  WORKFLOW_COMPLETION_PROVIDER_ID,
} from './get_completion_item_provider';
import {
  clearAllYamlProviders,
  interceptMonacoYamlProvider,
} from './intercept_monaco_yaml_provider';
import { getSuggestions as mockGetSuggestions } from './suggestions/get_suggestions';
import { createMockWorkflowContextRegistry } from '../../../../../common/lib/create_workflow_context_registry.mock';

import { getStepExposure, isDeprecatedStepType } from '../../../../../common/schema';
import { createSecretMetadataMock } from '../../../../entities/secrets/model/secret_metadata.mock';
import { createStepInfo } from '../../../../shared/test_utils/step_info_factory';
import { setMockStabilityBadgeThemeForTests } from '../stability/set_mock_stability_badge_theme_for_tests';
import {
  createStepFragmentModelUri,
  registerStepFragmentModel,
  type StepFragmentTarget,
} from '../step_fragment/step_fragment_models';
import type { StepFragmentVirtualYaml } from '../step_fragment/step_fragment_virtual_yaml';

const emptyRegistry = createMockWorkflowContextRegistry();

// Mock dependencies
jest.mock('./suggestions/get_suggestions', () => ({
  getSuggestions: jest.fn(() => []),
  isInsideLoopBody: jest.fn(() => false),
}));

jest.mock('./context/build_autocomplete_context', () => ({
  buildAutocompleteContext: jest.fn(() => ({
    path: ['triggers', 0, 'type'],
    linePrefix: '  - type:',
    lineSuffix: '',
    lineParseResult: { matchType: 'type' },
    isInEsqlQueryField: false,
  })),
}));

jest.mock('../../../../../common/schema', () => ({
  isDeprecatedStepType: jest.fn(() => false),
  getStepExposure: jest.fn(() => 'open'),
}));

describe('getCompletionItemProvider', () => {
  let mockModel: monaco.editor.ITextModel;
  let mockPosition: monaco.Position;
  let mockCompletionContext: monaco.languages.CompletionContext;
  let getState: jest.Mock;

  beforeAll(() => {
    setMockStabilityBadgeThemeForTests();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllYamlProviders();
    interceptMonacoYamlProvider();

    mockModel = {
      uri: { toString: () => 'file:///test.yaml' },
      getValueInRange: jest.fn(),
      getLineContent: jest.fn(() => ''),
    } as any;

    mockPosition = {
      lineNumber: 1,
      column: 10,
    } as monaco.Position;

    mockCompletionContext = {
      triggerKind: monaco.languages.CompletionTriggerKind.Invoke,
    } as monaco.languages.CompletionContext;

    getState = jest.fn(() => ({}) as any);
    (isDeprecatedStepType as jest.Mock).mockReturnValue(false);
    (getStepExposure as jest.Mock).mockReturnValue('open');
  });

  afterEach(() => {
    clearAllYamlProviders();
  });

  it.each([false, true])('never suggests identity values (managed=%s)', async (managed) => {
    for (const stepType of ['workflow.execute', 'workflow.executeAsync']) {
      const field = 'run-as-mode';
      jest.mocked(buildContext).mockReturnValueOnce({
        path: ['steps', 0, 'with', field],
        focusedStepInfo: createStepInfo({ stepType }),
        focusedYamlPair: {
          path: ['with', field],
          keyNode: new Scalar(field),
          valueNode: new Scalar(''),
        },
        isCurrentWorkflowManaged: managed,
      } as ExtendedAutocompleteContext);
      const yamlProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'inherit',
              insertText: 'inherit',
              kind: monaco.languages.CompletionItemKind.EnumMember,
              range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
            },
          ],
        }),
      };
      clearAllYamlProviders();
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);
      const provider = getCompletionItemProvider(
        emptyRegistry,
        getState,
        undefined,
        undefined,
        undefined
      );
      const result = await provider.provideCompletionItems?.(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );
      expect(result?.suggestions.map(({ label }) => label)).toEqual([]);
    }
  });

  describe('provider structure', () => {
    it('should have correct provider ID', () => {
      const provider = getCompletionItemProvider(emptyRegistry, getState);

      expect((provider as any).__providerId).toBe(WORKFLOW_COMPLETION_PROVIDER_ID);
    });

    it('should have correct trigger characters', () => {
      const provider = getCompletionItemProvider(emptyRegistry, getState);
      expect(provider.triggerCharacters).toEqual([
        '@',
        '.',
        ' ',
        '"',
        "'",
        '(',
        ':',
        '|',
        '{',
        '[',
        '?',
      ]);
    });
  });

  describe('provideCompletionItems', () => {
    it('should return empty suggestions when autocomplete context is null', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { buildAutocompleteContext } = require('./context/build_autocomplete_context');
      buildAutocompleteContext.mockReturnValueOnce(null);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result).toEqual({
        suggestions: [],
        incomplete: false,
      });
    });

    it('should quote built-in #/kibana/definitions $ref values from monaco-yaml enum completions', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: '#/kibana/definitions/alertingV2NotificationGroup',
              insertText: '#/kibana/definitions/alertingV2NotificationGroup',
            },
            {
              label: '#/definitions/UserSchema',
              insertText: '#/definitions/UserSchema',
            },
            {
              label: 'already-quoted',
              insertText: "'#/kibana/definitions/alertingV2NotificationGroup'",
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      const byLabel = Object.fromEntries(
        (result?.suggestions ?? []).map((s) => [
          typeof s.label === 'string' ? s.label : s.label.label,
          s.insertText,
        ])
      );
      expect(byLabel['#/kibana/definitions/alertingV2NotificationGroup']).toBe(
        "'#/kibana/definitions/alertingV2NotificationGroup'"
      );
      expect(byLabel['#/definitions/UserSchema']).toBe('#/definitions/UserSchema');
      expect(byLabel['already-quoted']).toBe("'#/kibana/definitions/alertingV2NotificationGroup'");
    });

    describe('deprecated settings keys', () => {
      const getTags = async (yamlLines: string[], cursorLine: number) => {
        (mockModel.getLineContent as jest.Mock).mockImplementation((n: number) => yamlLines[n - 1]);
        const lastColumn = yamlLines[cursorLine - 1].length + 1;
        monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, {
          provideCompletionItems: jest.fn().mockResolvedValue({
            suggestions: [
              { label: 'timezone', insertText: 'timezone: ' },
              { label: 'timeout', insertText: 'timeout: ' },
            ],
          }),
        });

        const provider = getCompletionItemProvider(emptyRegistry, getState);
        const result = await provider.provideCompletionItems!(
          mockModel,
          { lineNumber: cursorLine, column: lastColumn } as monaco.Position,
          mockCompletionContext,
          {} as monaco.CancellationToken
        );
        return Object.fromEntries(
          (result?.suggestions ?? []).map((s) => [
            typeof s.label === 'string' ? s.label : s.label.label,
            s.tags,
          ])
        );
      };

      it('strikes through timezone, but not the settings that work, when typing under settings', async () => {
        const tags = await getTags(['name: x', 'settings:', '  timeout: 5m', '  ti'], 4);

        expect(tags).toEqual({
          timezone: [monaco.languages.CompletionItemTag.Deprecated],
          timeout: undefined,
        });
      });

      it('does not tag a timezone suggestion for a key outside settings', async () => {
        const tags = await getTags(
          ['name: x', 'steps:', '  - name: a', '    with:', '      ti'],
          5
        );

        expect(tags).toEqual({ timezone: undefined, timeout: undefined });
      });
    });

    it('should merge workflow suggestions with YAML provider suggestions', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'alert',
          insertText: 'alert snippet',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
        },
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'scheduled',
              insertText: 'scheduled',
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(2);
      expect(result?.suggestions?.map((s) => s.label)).toEqual(
        expect.arrayContaining(['alert', 'scheduled'])
      );
    });

    it('should filter deprecated step types from workflow and YAML suggestions', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'kibana.createCase',
          insertText: 'kibana.createCase',
          filterText: 'kibana.createCase',
        },
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'kibana.createCaseDefaultSpace',
              insertText: 'kibana.createCaseDefaultSpace',
              filterText: 'kibana.createCaseDefaultSpace',
            },
            {
              label: 'scheduled',
              insertText: 'scheduled',
            },
          ],
          incomplete: false,
        }),
      };

      const deprecatedStepTypes = new Set(['kibana.createCase', 'kibana.createCaseDefaultSpace']);
      (isDeprecatedStepType as jest.Mock).mockImplementation((stepType: string) =>
        deprecatedStepTypes.has(stepType)
      );
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0].label).toBe('scheduled');
    });

    it('should keep suggestions with the name of a deprecated step type outside a `type` field', async () => {
      (isDeprecatedStepType as jest.Mock).mockImplementation((key: string) => key === 'slack');
      (buildContext as jest.Mock).mockReturnValueOnce({
        path: ['steps', 0, 'with', 'message'],
        lineParseResult: { matchType: 'variable-unfinished' },
        isInEsqlQueryField: false,
      });
      (mockGetSuggestions as jest.Mock).mockReturnValueOnce([
        { label: 'slack', insertText: 'slack' },
        { label: 'channel', insertText: 'channel' },
      ]);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions.map(({ label }) => label)).toEqual(['slack', 'channel']);
    });

    it('should mark unsupported actions as unavailable for the selected connector', async () => {
      (buildContext as jest.Mock).mockReturnValueOnce({
        path: ['steps', 0, 'type'],
        yamlDocument: { getIn: jest.fn().mockReturnValue('slack-webhook') },
        dynamicConnectorTypes: {
          '.slack2': {
            actionTypeId: '.slack2',
            displayName: 'Slack',
            enabled: true,
            enabledInConfig: true,
            enabledInLicense: true,
            minimumLicenseRequired: 'enterprise',
            subActions: [
              { name: 'searchMessages', displayName: 'Search messages' },
              { name: 'sendMessage', displayName: 'Send message' },
            ],
            instances: [
              {
                id: 'slack-webhook',
                name: 'Slack webhook',
                isPreconfigured: false,
                isDeprecated: false,
                supportedSubActions: ['sendMessage'],
              },
            ],
          },
        },
        lineParseResult: { matchType: 'type' },
        isInEsqlQueryField: false,
      });
      (mockGetSuggestions as jest.Mock).mockReturnValueOnce([
        {
          label: 'slack2.searchMessages',
          insertText: 'slack2.searchMessages',
          filterText: 'slack2.searchMessages',
          documentation: 'Slack - Search Messages',
        },
        {
          label: 'slack2.sendMessage',
          insertText: 'slack2.sendMessage',
          filterText: 'slack2.sendMessage',
        },
      ]);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'slack2.searchMessages',
              insertText: 'slack2.searchMessages',
              filterText: 'slack2.searchMessages',
            },
          ],
        }),
      });

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        {} as monaco.languages.CompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions?.map((suggestion) => suggestion.filterText)).toEqual([
        'slack2.searchMessages',
        'slack2.sendMessage',
      ]);
      const unavailableSuggestion = result?.suggestions?.find(
        ({ filterText }) => filterText === 'slack2.searchMessages'
      );
      expect(unavailableSuggestion).toMatchObject({
        label: {
          label: 'slack2.searchMessages',
          description: 'Unavailable',
        },
        sortText: 'zzzz-slack2.searchMessages',
        preselect: false,
      });
      expect(unavailableSuggestion?.documentation).toMatchObject({
        supportHtml: true,
        value: expect.stringContaining(
          'This action is not available for connector "Slack webhook" with its current credentials.\n\nSlack - Search Messages'
        ),
      });
      expect((unavailableSuggestion?.documentation as monaco.IMarkdownString).value).toContain(
        'alt="Unavailable"'
      );
    });

    it('should filter internal and managed-only step types from workflow and YAML suggestions', async () => {
      jest.mocked(mockGetSuggestions).mockResolvedValueOnce([
        {
          label: 'custom.internal',
          insertText: 'custom.internal',
          filterText: 'custom.internal',
        } as monaco.languages.CompletionItem,
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'custom.managedOnly',
              insertText: 'custom.managedOnly',
              filterText: 'custom.managedOnly',
            },
            {
              label: 'custom.open',
              insertText: 'custom.open',
            },
          ],
          incomplete: false,
        }),
      };

      const stepExposures: Record<string, string> = {
        'custom.internal': 'internal',
        'custom.managedOnly': 'managed_only',
      };
      (getStepExposure as jest.Mock).mockImplementation(
        (stepType: string) => stepExposures[stepType] ?? 'open'
      );
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions?.map((suggestion) => suggestion.label)).toEqual(['custom.open']);
    });

    it('should deduplicate event-driven triggers from YAML schema and workflow provider by technical id', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'alerting.actions.alertAcked',
          insertText: 'alerting.actions.alertAcked snippet',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          filterText: 'alerting.actions.alertAcked',
          detail: 'Alerting - Alert acknowledged',
        },
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'alerting.actions.alertAcked',
              insertText: 'alerting.actions.alertAcked',
              filterText: 'alerting.actions.alertAcked',
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0]).toMatchObject({
        label: 'alerting.actions.alertAcked',
        detail: 'Alerting - Alert acknowledged',
        filterText: 'alerting.actions.alertAcked',
      });
    });

    it('should deduplicate duplicate keys across YAML providers, preferring snippets', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const yamlProviderPlain: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'alert',
              insertText: 'alert', // Plain text, no snippet
            },
          ],
          incomplete: false,
        }),
      };

      const yamlProviderSnippet: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'alert',
              insertText: 'alert snippet',
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProviderPlain);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProviderSnippet);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0].label).toBe('alert');
      expect(result?.suggestions?.[0].insertTextRules).toBe(
        monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
      );
    });

    it('should keep workflow suggestion details when both sources return snippets for same key', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'alert',
          insertText: 'workflow alert snippet',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          detail: 'Workflow trigger',
        },
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'alert',
              insertText: 'yaml alert snippet',
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: 'Schema duplicate',
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0].detail).toBe('Workflow trigger');
      expect(result?.suggestions?.[0].insertText).toBe('workflow alert snippet');
    });

    it('should keep workflow suggestion when YAML has snippet for same key (workflow wins)', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'alert',
          insertText: 'alert',
          detail: 'From workflow',
        },
      ]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            {
              label: 'alert',
              insertText: 'alert snippet',
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: 'From schema',
            },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0].detail).toBe('From workflow');
      expect(result?.suggestions?.[0].insertText).toBe('alert');
      expect(result?.suggestions?.[0].insertTextRules).toBeUndefined();
    });

    it('should handle multiple YAML providers', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([
        {
          label: 'workflow-suggestion',
          insertText: 'workflow',
        },
      ]);

      const provider1: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [{ label: 'provider1-suggestion', insertText: 'provider1' }],
          incomplete: false,
        }),
      };

      const provider2: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [{ label: 'provider2-suggestion', insertText: 'provider2' }],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider1);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider2);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toHaveLength(3);
      expect(result?.suggestions?.map((s) => s.label)).toEqual(
        expect.arrayContaining([
          'workflow-suggestion',
          'provider1-suggestion',
          'provider2-suggestion',
        ])
      );
    });

    it('should set incomplete to true if any provider returns incomplete', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const provider1: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [],
          incomplete: false,
        }),
      };

      const provider2: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [],
          incomplete: true, // This should make the result incomplete
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider1);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider2);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.incomplete).toBe(true);
    });

    it('should continue with other providers if one fails', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const provider1: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockRejectedValue(new Error('Provider 1 failed')),
      };

      const provider2: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [{ label: 'provider2-suggestion', insertText: 'provider2' }],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider1);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider2);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      // Should still get suggestions from provider2
      expect(result?.suggestions).toHaveLength(1);
      expect(result?.suggestions?.[0].label).toBe('provider2-suggestion');
    });

    it('should handle providers without provideCompletionItems method', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const provider: Partial<monaco.languages.CompletionItemProvider> = {
        // No provideCompletionItems method
      };

      monaco.languages.registerCompletionItemProvider(
        YAML_LANG_ID,
        provider as monaco.languages.CompletionItemProvider
      );

      const completionProvider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await completionProvider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toEqual([]);
      expect(result?.incomplete).toBe(false);
    });

    it('should call YAML providers on empty lines outside liquid blocks', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { buildAutocompleteContext } = require('./context/build_autocomplete_context');
      buildAutocompleteContext.mockReturnValueOnce({
        path: [],
        line: '',
        lineUpToCursor: '',
        lineParseResult: { matchType: 'liquid-block-keyword', fullKey: '', match: null },
        isInLiquidBlock: false,
        isInEsqlQueryField: false,
        focusedStepInfo: null,
      });

      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [
            { label: 'consts', insertText: 'consts' },
            { label: 'description', insertText: 'description' },
          ],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(yamlProvider.provideCompletionItems).toHaveBeenCalled();
      expect(result?.suggestions).toHaveLength(2);
      expect(result?.suggestions?.map((s) => s.label)).toEqual(
        expect.arrayContaining(['consts', 'description'])
      );
    });

    it('should skip YAML providers for liquid-block-keyword when inside a liquid block', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { buildAutocompleteContext } = require('./context/build_autocomplete_context');
      buildAutocompleteContext.mockReturnValueOnce({
        path: ['steps', 0, 'with', 'message'],
        line: '  assign',
        lineUpToCursor: '  assign',
        lineParseResult: { matchType: 'liquid-block-keyword', fullKey: 'assign', match: null },
        isInLiquidBlock: true,
        isInEsqlQueryField: false,
        focusedStepInfo: null,
      });

      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const yamlProvider: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue({
          suggestions: [{ label: 'should-not-appear', insertText: 'nope' }],
          incomplete: false,
        }),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, yamlProvider);

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(yamlProvider.provideCompletionItems).not.toHaveBeenCalled();
      expect(result?.suggestions).toHaveLength(0);
    });

    it('should handle providers that return null or undefined', async () => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      const { getSuggestions } = require('./suggestions/get_suggestions');
      getSuggestions.mockReturnValueOnce([]);

      const provider1: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue(null),
      };

      const provider2: monaco.languages.CompletionItemProvider = {
        provideCompletionItems: jest.fn().mockResolvedValue(undefined),
      };

      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider1);
      monaco.languages.registerCompletionItemProvider(YAML_LANG_ID, provider2);

      const completionProvider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await completionProvider.provideCompletionItems!(
        mockModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result?.suggestions).toEqual([]);
      expect(result?.incomplete).toBe(false);
    });
  });

  describe('step-fragment models', () => {
    const buildTarget = (overrides: Partial<StepFragmentTarget> = {}): StepFragmentTarget => ({
      model: {
        uri: { toString: () => 'inmemory://model/shadow.yaml' },
        getLineContent: jest.fn(() => ''),
      } as unknown as monaco.editor.ITextModel,
      virtual: {
        yaml: 'name: demo\nsteps:\n  - name: first\n    type: console\n',
        startLineNumber: 3,
        columnOffset: 4,
        lineCount: 2,
      },
      computed: {} as StepFragmentTarget['computed'],
      ...overrides,
    });

    it('returns empty suggestions when the fragment model is unregistered', async () => {
      const fragmentModel = {
        uri: { toString: () => `inmemory://model/workflow-step-fragment-unregistered.yaml` },
      } as unknown as monaco.editor.ITextModel;

      const provider = getCompletionItemProvider(emptyRegistry, getState);
      const result = await provider.provideCompletionItems!(
        fragmentModel,
        mockPosition,
        mockCompletionContext,
        {} as monaco.CancellationToken
      );

      expect(result).toEqual({ suggestions: [], incomplete: false });
    });

    it('resolves against the shadow model at the mapped position, with the target computed data and the secrets', async () => {
      const fragmentUri = createStepFragmentModelUri();
      const fragmentModel = { uri: fragmentUri } as unknown as monaco.editor.ITextModel;
      const target = buildTarget();
      const secrets = [createSecretMetadataMock('token')];
      const registration = registerStepFragmentModel(fragmentModel, () => target);

      jest.mocked(buildContext).mockReturnValueOnce({
        path: [],
        isInEsqlQueryField: false,
      } as unknown as ExtendedAutocompleteContext);

      try {
        const provider = getCompletionItemProvider(
          emptyRegistry,
          getState,
          undefined,
          undefined,
          undefined,
          () => secrets
        );
        await provider.provideCompletionItems!(
          fragmentModel,
          new monaco.Position(1, 5),
          mockCompletionContext,
          {} as monaco.CancellationToken
        );

        expect(buildContext).toHaveBeenCalledWith(
          expect.objectContaining({
            model: target.model,
            position: expect.objectContaining({ lineNumber: 3, column: 9 }),
            editorState: expect.objectContaining({ computed: target.computed }),
            secrets,
          })
        );
      } finally {
        registration.dispose();
      }
    });

    it('maps suggestion ranges back to fragment coordinates and drops suggestions with a command', async () => {
      const fragmentUri = createStepFragmentModelUri();
      const fragmentModel = { uri: fragmentUri } as unknown as monaco.editor.ITextModel;
      const virtual: StepFragmentVirtualYaml = {
        yaml: 'name: demo\nsteps:\n  - name: first\n    type: console\n',
        startLineNumber: 3,
        columnOffset: 4,
        lineCount: 2,
      };
      const registration = registerStepFragmentModel(fragmentModel, () => buildTarget({ virtual }));

      jest.mocked(mockGetSuggestions).mockResolvedValueOnce([
        {
          label: 'type',
          insertText: 'type: console',
          range: { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 9 },
        },
        {
          label: 'create-connector',
          insertText: 'my-connector',
          range: { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 9 },
          command: { id: 'workflows.openConnectorFlyout', title: 'Create connector' },
        },
      ] as monaco.languages.CompletionItem[]);

      try {
        const provider = getCompletionItemProvider(emptyRegistry, getState);
        const result = await provider.provideCompletionItems!(
          fragmentModel,
          mockPosition,
          mockCompletionContext,
          {} as monaco.CancellationToken
        );

        expect(result?.suggestions).toHaveLength(1);
        expect(result?.suggestions?.[0].label).toBe('type');
        expect(result?.suggestions?.[0].range).toEqual({
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 5,
        });
      } finally {
        registration.dispose();
      }
    });
  });
});
