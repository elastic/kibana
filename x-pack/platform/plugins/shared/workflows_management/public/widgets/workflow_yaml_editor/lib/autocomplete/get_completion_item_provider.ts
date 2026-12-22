/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { monaco } from '@kbn/monaco';
import { KIBANA_WORKFLOW_INPUT_DEFINITION_REF_PREFIX } from '@kbn/workflows';
import type { WorkflowContextRegistry } from '@kbn/workflows-yaml';
import {
  getUnavailableConnectorActionBadgeHtml,
  getUnavailableConnectorActionMessage,
  UNAVAILABLE_CONNECTOR_ACTION_LABEL,
} from './connector_action_availability';
import { buildAutocompleteContext } from './context/build_autocomplete_context';
import { getAllYamlProviders } from './intercept_monaco_yaml_provider';
import {
  isCursorDirectlyUnderSettings,
  markDeprecatedSettingsKey,
} from './mark_deprecated_settings_key';
import { getSuggestions, isInsideLoopBody } from './suggestions/get_suggestions';
import type { GetStepPropertyHandler } from './suggestions/step_property/get_step_property_suggestions';
import { isInWorkflowOutputWithBlock } from './suggestions/workflow/get_workflow_outputs_suggestions';
import type { WorkflowEsqlCompletionServices } from './suggestions/workflow_esql_completion_services';
import type { WorkflowKqlCompletionServices } from './suggestions/workflow_kql_completion_services';
import { getStepExposure, isDeprecatedStepType } from '../../../../../common/schema';
import type { WorkflowDetailState } from '../../../../entities/workflows/store';
import { resolveFocusForLine } from '../../../../entities/workflows/store/workflow_detail/utils/trigger_finder';
import {
  buildConnectorActionCapabilitiesIndex,
  classifyConnectorAction,
} from '../../../../shared/lib/action_type_utils';
import {
  isStepFragmentModel,
  resolveStepFragmentTarget,
} from '../step_fragment/step_fragment_models';
import {
  toFragmentSuggestion,
  toVirtualPosition,
} from '../step_fragment/step_fragment_virtual_yaml';

// Unique identifier for the workflow completion provider
export const WORKFLOW_COMPLETION_PROVIDER_ID = 'workflows-yaml-completion-provider';
// Snippet enum alias to improve code readability
const INSERT_AS_SNIPPET = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

/**
 * Trigger characters Monaco watches in YAML to fire our provider. Each char is
 * documented inline so it's clear why typing it should kick a re-query.
 *   '@'                 — variable reference start (`@step.output.foo`).
 *   '.'                 — property access inside variable references.
 *   ' '                 — generic Liquid / KQL / ES|QL token boundary.
 *   '"' "'" ':' '('     — KQL trigger characters when inside a quoted `on.condition`.
 *   '|'                 — Liquid filter (`{{ x | upcase }}`) AND ES|QL pipe.
 *   '{'                 — Liquid block opener (`{{ ... }}`, `{% ... %}`).
 *   '[' '?'             — ES|QL function arguments and named parameters
 *                          (matches `ESQL_AUTOCOMPLETE_TRIGGER_CHARS` in `@kbn/monaco`).
 */
const WORKFLOW_TRIGGER_CHARACTERS: ReadonlyArray<string> = [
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
];

/**
 * Step types that are only valid inside loop bodies (foreach / while).
 * The monaco-yaml schema provider suggests them everywhere, so the
 * completion provider must strip them when the cursor is outside a loop.
 */
const LOOP_ONLY_STEP_TYPES: ReadonlySet<string> = new Set(['loop.break', 'loop.continue']);

/**
 * Match types where the cursor is inside a Liquid/variable expression.
 * The YAML schema provider cannot contribute suggestions for these contexts
 * and can block the completion pipeline for seconds on large documents.
 */
const TEMPLATE_EXPRESSION_MATCH_TYPES: ReadonlySet<string> = new Set([
  'variable-unfinished',
  'variable-complete',
  'at',
  'foreach-variable',
  'liquid-filter',
  'liquid-block-filter',
  'liquid-syntax',
]);

/**
 * monaco-yaml inserts JSON Schema enum values as plain scalars; unquoted `#` is a YAML comment.
 */
function quoteKibanaBuiltinRefSuggestion(
  suggestion: monaco.languages.CompletionItem
): monaco.languages.CompletionItem {
  const raw =
    typeof suggestion.insertText === 'string'
      ? suggestion.insertText
      : typeof suggestion.label === 'string'
        ? suggestion.label
        : suggestion.label.label;

  if (!raw.startsWith(KIBANA_WORKFLOW_INPUT_DEFINITION_REF_PREFIX)) {
    return suggestion;
  }
  if (raw.startsWith("'") || raw.startsWith('"')) {
    return suggestion;
  }

  return {
    ...suggestion,
    insertText: `'${raw}'`,
    filterText: suggestion.filterText ?? raw,
  };
}

/**
 * Get the deduplication key for a suggestion.
 * Uses filterText if available (contains the actual connector type),
 * otherwise falls back to the label.
 */
function getDeduplicationKey(suggestion: monaco.languages.CompletionItem): string {
  // Prefer filterText as it contains the actual technical name (e.g., 'kibana.createCaseDefaultSpace')
  // even when the label shows a cleaner display name (e.g., 'kibana.createCase')
  if (suggestion.filterText) {
    return suggestion.filterText;
  }
  return typeof suggestion.label === 'string' ? suggestion.label : suggestion.label.label;
}

function markConnectorActionUnavailable(
  suggestion: monaco.languages.CompletionItem,
  connectorName: string
): monaco.languages.CompletionItem {
  const unavailableMessage = getUnavailableConnectorActionMessage(connectorName);
  const documentationNotice = `${getUnavailableConnectorActionBadgeHtml()}\n\n${unavailableMessage}`;
  const existingDocumentation =
    typeof suggestion.documentation === 'string'
      ? suggestion.documentation
      : suggestion.documentation?.value;
  const documentation = {
    ...(typeof suggestion.documentation === 'object' ? suggestion.documentation : {}),
    supportHtml: true,
    value: existingDocumentation
      ? `${documentationNotice}\n\n${existingDocumentation}`
      : documentationNotice,
  };

  return {
    ...suggestion,
    label:
      typeof suggestion.label === 'string'
        ? { label: suggestion.label, description: UNAVAILABLE_CONNECTOR_ACTION_LABEL }
        : { ...suggestion.label, description: UNAVAILABLE_CONNECTOR_ACTION_LABEL },
    documentation,
    sortText: `zzzz-${suggestion.sortText ?? getDeduplicationKey(suggestion)}`,
    preselect: false,
  };
}

/**
 * Deprecated step types and steps that aren't `open` (`internal`, `managed_only`)
 * still validate, but users shouldn't be nudged toward them, so they are never suggested.
 */
function isSuggestableKey(key: string): boolean {
  return !isDeprecatedStepType(key) && getStepExposure(key) === 'open';
}

/**
 * Add suggestions to a deduplicated map, preferring suggestions with snippets over plain text.
 * Filters out deprecated, internal and managed-only step types so they don't appear in autocomplete.
 */
function mapSuggestions(
  map: Map<string, monaco.languages.CompletionItem>,
  suggestions: monaco.languages.CompletionItem[]
): void {
  for (const suggestion of suggestions) {
    const key = getDeduplicationKey(suggestion);

    if (isSuggestableKey(key)) {
      const existing = map.get(key);

      if (existing) {
        const existingHasSnippet = existing.insertTextRules === INSERT_AS_SNIPPET;
        const currentHasSnippet = suggestion.insertTextRules === INSERT_AS_SNIPPET;

        if (currentHasSnippet && !existingHasSnippet) {
          map.set(key, suggestion);
        }
      } else {
        map.set(key, suggestion);
      }
    }
  }
}

export function getCompletionItemProvider(
  registry: WorkflowContextRegistry,
  getState: () => WorkflowDetailState,
  getKqlServices?: () => WorkflowKqlCompletionServices,
  getPropertyHandler?: GetStepPropertyHandler,
  getEsqlServices?: () => WorkflowEsqlCompletionServices
): monaco.languages.CompletionItemProvider {
  /**
   * Step-fragment editors (the graph panel's YAML tab) show one de-indented step. Autocomplete
   * runs the same pipeline, against a hidden shadow model holding the full workflow YAML with the
   * live fragment spliced back into the step's position (see `attachStepFragmentYamlSupport`), so
   * suggestions see the whole document. Positions and ranges are mapped to and from that virtual
   * document, and `focusedStepId` is recomputed because the fragment's cursor line does not match
   * the main editor's cursor.
   */
  const provideForStepFragment = async (
    model: monaco.editor.ITextModel,
    position: monaco.Position,
    completionContext: monaco.languages.CompletionContext,
    token: monaco.CancellationToken
  ): Promise<monaco.languages.CompletionList> => {
    const noSuggestions: monaco.languages.CompletionList = { suggestions: [], incomplete: false };
    const target = resolveStepFragmentTarget(model);
    if (!target) return noSuggestions;

    const virtualPosition = toVirtualPosition(position, target.virtual);
    const lookup = target.computed.workflowLookup;
    const focus = lookup
      ? resolveFocusForLine(virtualPosition.lineNumber, lookup)
      : { focusedStepId: undefined, focusedTriggerId: undefined };

    const shadowProvider = getCompletionItemProvider(
      registry,
      () => ({ ...getState(), computed: target.computed, ...focus }),
      getKqlServices,
      getPropertyHandler,
      getEsqlServices
    );
    const result = await shadowProvider.provideCompletionItems(
      target.model,
      new monaco.Position(virtualPosition.lineNumber, virtualPosition.column),
      completionContext,
      token
    );
    if (!result) return noSuggestions;

    return {
      ...result,
      // A command (e.g. "create connector") would act on virtual-document coordinates in the
      // *main* editor, so drop it rather than mis-apply it.
      suggestions: result.suggestions
        .filter((suggestion) => !suggestion.command)
        .map((suggestion) => toFragmentSuggestion(suggestion, target.virtual)),
    };
  };

  const provider: monaco.languages.CompletionItemProvider & { __providerId?: string } = {
    // Unique identifier to distinguish our provider from others
    __providerId: WORKFLOW_COMPLETION_PROVIDER_ID,
    triggerCharacters: [...WORKFLOW_TRIGGER_CHARACTERS],
    provideCompletionItems: async (model, position, completionContext, token) => {
      if (isStepFragmentModel(model)) {
        return provideForStepFragment(model, position, completionContext, token);
      }
      const editorState = getState();
      const autocompleteContext = buildAutocompleteContext({
        registry,
        editorState,
        model,
        position,
        completionContext,
      });
      if (!autocompleteContext) {
        return {
          suggestions: [],
          incomplete: false,
        };
      }

      const { focusedStepInfo, focusedYamlPair } = autocompleteContext;
      const identityField = focusedYamlPair?.path;
      if (
        (focusedStepInfo?.stepType === 'workflow.execute' ||
          focusedStepInfo?.stepType === 'workflow.executeAsync') &&
        identityField?.length === 2 &&
        identityField[0] === 'with' &&
        identityField[1] === 'run-as-mode'
      ) {
        return { suggestions: [], incomplete: false };
      }

      // Incremental deduplication accumulator
      const deduplicatedMap = new Map<string, monaco.languages.CompletionItem>();

      // Skip the YAML providers when one of our specialized providers owns the
      // popup completely:
      //   - workflow.output's `with:` block — only declared output names belong.
      //   - ES|QL query body — the ES|QL provider knows the grammar; YAML
      //     schema's `query` / `with` keys would only confuse.
      const shouldUseExclusiveSuggestions =
        isInWorkflowOutputWithBlock(autocompleteContext.focusedStepInfo) ||
        autocompleteContext.isInEsqlQueryField;

      const matchType = autocompleteContext.lineParseResult?.matchType ?? '';
      const isInTemplateExpression =
        TEMPLATE_EXPRESSION_MATCH_TYPES.has(matchType) ||
        (matchType === 'liquid-block-keyword' && autocompleteContext.isInLiquidBlock);

      let isIncomplete = false;

      if (!shouldUseExclusiveSuggestions && !isInTemplateExpression) {
        const allYamlProviders = getAllYamlProviders();
        const isUnderSettings = isCursorDirectlyUnderSettings(model, position);

        for (const yamlProvider of allYamlProviders) {
          if (yamlProvider.provideCompletionItems) {
            try {
              const result = await yamlProvider.provideCompletionItems(
                model,
                position,
                completionContext,
                {} as monaco.CancellationToken
              );
              if (result) {
                // Deduplicate across YAML providers only (snippet beats plain)
                mapSuggestions(
                  deduplicatedMap,
                  (result.suggestions || [])
                    .map(quoteKibanaBuiltinRefSuggestion)
                    .map((suggestion) =>
                      isUnderSettings ? markDeprecatedSettingsKey(suggestion) : suggestion
                    )
                );
                if (result.incomplete) {
                  isIncomplete = true;
                }
              }
            } catch (error) {
              // Continue with other providers if one fails
            }
          }
        }
      }

      const workflowSuggestions = await getSuggestions(
        {
          ...autocompleteContext,
          model,
          position,
        },
        getKqlServices?.(),
        getPropertyHandler,
        getEsqlServices?.()
      );
      // Workflow suggestions always win over YAML duplicates.
      for (const suggestion of workflowSuggestions) {
        const key = getDeduplicationKey(suggestion);
        if (isSuggestableKey(key)) {
          deduplicatedMap.set(key, suggestion);
        }
      }

      let suggestions = Array.from(deduplicatedMap.values());

      if (matchType === 'type' && autocompleteContext.path && autocompleteContext.yamlDocument) {
        const connectorId = autocompleteContext.yamlDocument.getIn([
          ...autocompleteContext.path.slice(0, -1),
          'connector-id',
        ]);
        const connectorTypes = autocompleteContext.dynamicConnectorTypes;
        const capabilityIndex = connectorTypes
          ? buildConnectorActionCapabilitiesIndex(connectorTypes)
          : undefined;
        if (typeof connectorId === 'string' && !connectorId.includes('{{') && capabilityIndex) {
          suggestions = suggestions.flatMap((suggestion) => {
            const key = getDeduplicationKey(suggestion);
            const classification = classifyConnectorAction(connectorId, key, capabilityIndex);
            if (!classification || classification.status === 'notConnectorAction') {
              return [suggestion];
            }
            if (classification.status === 'differentConnectorAction') {
              return [];
            }
            if (classification.status === 'available') {
              return [suggestion];
            }
            return [markConnectorActionUnavailable(suggestion, classification.connectorName)];
          });
        }
      }

      if (!isInsideLoopBody(autocompleteContext)) {
        suggestions = suggestions.filter((s) => {
          const label = typeof s.label === 'string' ? s.label : s.label.label;
          const text = typeof s.insertText === 'string' ? s.insertText : '';
          return !LOOP_ONLY_STEP_TYPES.has(label) && !LOOP_ONLY_STEP_TYPES.has(text);
        });
      }

      // ES|QL completions must be marked incomplete so Monaco re-queries on
      // every keystroke. The grammar is contextual — what's valid after
      // `FROM logs | ` differs from what's valid after `STATS ` — and
      // Monaco's client-side filter would otherwise hold stale items until
      // the next trigger character.
      return {
        suggestions,
        incomplete: isIncomplete || autocompleteContext.isInEsqlQueryField,
      };
    },
  };
  return provider;
}
