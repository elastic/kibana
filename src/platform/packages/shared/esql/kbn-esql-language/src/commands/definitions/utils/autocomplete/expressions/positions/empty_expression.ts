/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ControlTriggerSource, ESQLVariableType } from '@kbn/esql-types';
import { isEqual, uniq, uniqWith } from 'lodash';
import {
  isTupleExpression,
  matchesSpecialFunction,
  normalizePreferredExpressionTypes,
} from '../utils';
import { shouldSuggestComma, type CommaContext } from '../comma_decision_engine';
import {
  hasArbitraryExpressionSignature,
  hasVariadicSignature,
  hasRepeatingSignature,
  getAcceptedParamTypes,
  isAtRepeatingValuePosition,
  isAmbiguousPosition,
  isConstantParameter,
} from '../../../signatures';
import type { ExpressionContext } from '../types';
import { SuggestionBuilder } from '../suggestion_builder';
import { getControlSuggestion, getVariablePrefix } from '../../controls';
import { buildValueDefinitions } from '../../../values';
import type {
  FunctionDefinition,
  FunctionParameter,
  FunctionParameterType,
  ParameterHint,
} from '../../../../types';
import { FunctionDefinitionTypes } from '../../../../types';
import { type ISuggestionItem } from '../../../../../registry/types';
import { FULL_TEXT_SEARCH_FUNCTIONS } from '../../../../constants';
import {
  allStarConstant,
  commaWithAutoSuggestCompleteItem,
  valuePlaceholderConstant,
  defaultValuePlaceholderConstant,
} from '../../../../../registry/complete_items';
import { getGeoPrecisionLiterals, getGeoPrecisionSystemParam } from '../../../literals';
import { parametersFromHintsResolvers } from '../../parameters_from_hints';
import { getTimeSeriesAggregateFieldTypes } from '../../../time_series_aggregate_args';

// functionDefinition is guaranteed by in_function.ts early return
type FunctionParamContext = NonNullable<ExpressionContext['options']['functionParameterContext']>;

/** Handles suggestions when starting a new expression (empty position) */
export async function suggestForEmptyExpression(
  ctx: ExpressionContext
): Promise<ISuggestionItem[]> {
  const { options } = ctx;
  const functionParamContext = options.functionParameterContext;

  if (functionParamContext) {
    return handleFunctionParameterContext(functionParamContext, ctx);
  }

  return handleDefaultContext(ctx);
}

/** Handles suggestions when cursor is inside a function parameter (empty position) */
async function handleFunctionParameterContext(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext
): Promise<ISuggestionItem[]> {
  const { paramDefinitions } = functionParamContext;

  if (!functionParamContext.functionDefinition) {
    return [];
  }

  // Empty paramDefinitions = no valid signature for this position → return []
  // Exception for variadic and repeating signature functions
  if (
    paramDefinitions.length === 0 &&
    !hasVariadicSignature(functionParamContext.signatures) &&
    !hasRepeatingSignature(functionParamContext.signatures)
  ) {
    return [];
  }

  // Try exclusive suggestions first (COUNT(*), enum values)
  const exclusiveSuggestions = tryExclusiveSuggestions(functionParamContext, ctx);

  if (exclusiveSuggestions.length > 0) {
    return exclusiveSuggestions;
  }

  // Build composite suggestions (literals + fields + functions)
  return buildCompositeSuggestions(functionParamContext, ctx);
}

/** Try suggestions that are exclusive (if present, return only these) */
function tryExclusiveSuggestions(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext
): ISuggestionItem[] {
  const { functionDefinition, paramDefinitions } = functionParamContext;
  const { options } = ctx;

  // Enum values are exclusive - if present, return only those
  const enumItems = buildEnumValueSuggestions(
    paramDefinitions,
    functionDefinition!,
    functionParamContext.hasMoreMandatoryArgs,
    options.isCursorFollowedByComma ?? false
  );
  if (enumItems.length > 0) {
    return enumItems;
  }

  // Some parameters suggests special values that are deduced from the hints object provided by ES.
  const itemsFromHints = buildSuggestionsFromHints(functionParamContext, ctx);
  if (itemsFromHints.length > 0) {
    return itemsFromHints;
  }

  return [];
}

/** Build composite suggestions: literals + fields + functions */
async function buildCompositeSuggestions(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext
): Promise<ISuggestionItem[]> {
  const { functionDefinition } = functionParamContext;
  const { options } = ctx;

  // Determine configuration
  const config = getParamSuggestionConfig(
    functionParamContext,
    options.isCursorFollowedByComma ?? false
  );

  const suggestions: ISuggestionItem[] = [];

  // Special case: COUNT function suggests "*" (e.g., "COUNT(*)")
  if (matchesSpecialFunction(functionDefinition!.name, 'count')) {
    suggestions.push(allStarConstant);
  }

  if (config.isAmbiguousPosition) {
    suggestions.push(defaultValuePlaceholderConstant);
  } else if (config.isRepeatingValuePosition) {
    suggestions.push(valuePlaceholderConstant);
  }

  // Add literal suggestions
  suggestions.push(...buildLiteralSuggestions(functionParamContext, ctx, config));

  // Add field and function suggestions
  suggestions.push(...(await buildFieldAndFunctionSuggestions(functionParamContext, ctx, config)));

  return suggestions;
}

/** Build all literal suggestions (constants + dates) */
function buildLiteralSuggestions(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext,
  config: ReturnType<typeof getParamSuggestionConfig>
): ISuggestionItem[] {
  const { paramDefinitions, functionDefinition } = functionParamContext;
  const { command } = ctx;

  const { hasMoreMandatoryArgs } = functionParamContext;
  const suggestions: ISuggestionItem[] = [];
  const hasConstantOnlyParams = paramDefinitions.some(isConstantParameter);

  // Constant-only literals (true, false, null, string/number literals)
  const constantOnlySuggestions = new SuggestionBuilder(ctx)
    .addConstants({
      paramDefinitions,
      shouldAddComma: config.shouldAddComma,
      hasMoreMandatoryArgs,
      preferredPlaceholderType: functionParamContext.firstArgumentType,
      includeValuesControl: ctx.options.controlType === ESQLVariableType.VALUES,
    })
    .build();

  suggestions.push(...constantOnlySuggestions);

  const geoPrecisionSystemParam = functionDefinition
    ? paramDefinitions
        .map(({ name }) => getGeoPrecisionSystemParam(functionDefinition.name, name))
        .find(Boolean)
    : undefined;
  if (geoPrecisionSystemParam) {
    suggestions.push(
      ...getGeoPrecisionLiterals(geoPrecisionSystemParam, {
        addComma: config.shouldAddComma,
        advanceCursorAndOpenSuggestions: hasMoreMandatoryArgs,
      })
    );
  }

  // Date literals (now(), 1 hour, 2 days, ?_tstart, ?_tend) - only add if not already added by constantOnly path
  // Skip for:
  // - FTS functions
  // - BUCKET first parameter (field) in STATS
  // - When constantOnly params exist (already added via getCompatibleLiterals)
  const isFtsFunction = FULL_TEXT_SEARCH_FUNCTIONS.includes(functionDefinition!.name);
  const isBucketFirstParam =
    matchesSpecialFunction(functionDefinition!.name, 'bucket') &&
    command.name === 'stats' &&
    functionParamContext.currentParameterIndex === 0;

  if (!isFtsFunction && !isBucketFirstParam && !hasConstantOnlyParams) {
    const builder = new SuggestionBuilder(ctx);

    builder.addLiterals({
      types: paramDefinitions.map(({ type }) => type),
      includeDateLiterals: true,
      includeCompatibleLiterals: false,
      addComma: config.shouldAddComma,
      advanceCursorAndOpenSuggestions: hasMoreMandatoryArgs,
    });

    suggestions.push(...builder.build());
  }

  return suggestions;
}

/** Build field and function suggestions using SuggestionBuilder */
async function buildFieldAndFunctionSuggestions(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext,
  config: ReturnType<typeof getParamSuggestionConfig>
): Promise<ISuggestionItem[]> {
  const { paramDefinitions } = functionParamContext;
  const { options } = ctx;
  const ignoredColumns = options.ignoredColumnsForEmptyExpression || [];

  const builder = new SuggestionBuilder(ctx);

  // Suggest fields when:
  // - there is at least one non-constant parameter, OR
  // - param definitions are empty (variadic/unknown position, e.g., CONCAT third+ arg)

  const hasConstantOnlyParam = paramDefinitions.some(isConstantParameter);
  const hasFieldsOnlyParam = paramDefinitions.some(({ fieldsOnly }) => fieldsOnly);

  // constantOnly params require literal values, not fields
  // (variadic functions work correctly: empty paramDefinitions → hasConstantOnlyParam = false)
  if (!hasConstantOnlyParam) {
    const canBeMultiValue = paramDefinitions.some(
      (t) => t && (t.supportsMultiValues === true || t.name === 'values')
    );

    await builder.addFields({
      types: [
        ...config.acceptedTypes,
        ...getTimeSeriesAggregateFieldTypes(
          config.acceptedTypes,
          ctx.context?.isTimeseriesSource === true,
          functionParamContext.functionDefinition?.type
        ),
      ] as FunctionParameterType[],
      ignoredColumns,
      addComma: config.shouldAddComma,
      canBeMultiValue,
    });
  }

  // constantOnly params require literal values, not function results
  if (!hasFieldsOnlyParam && !hasConstantOnlyParam) {
    builder.addFunctions({
      types: config.acceptedTypes,
      addComma: config.shouldAddComma,
      excludeParentFunctions: true,
    });
  }

  return builder.build();
}

/** Handles suggestions for top-level expression (not inside a function parameter) */
async function handleDefaultContext(ctx: ExpressionContext): Promise<ISuggestionItem[]> {
  const { context, options } = ctx;
  const ignoredColumns = options.ignoredColumnsForEmptyExpression || [];
  const addSpaceAfterField = options.addSpaceAfterFirstField ?? true;
  const suggestFields = options.suggestFields ?? true;
  const suggestFunctions = options.suggestFunctions ?? true;
  const controlType = options.controlType ?? ESQLVariableType.FIELDS;
  const preferredTypes = normalizePreferredExpressionTypes(options.preferredExpressionType);

  const suggestions: ISuggestionItem[] = [];
  // Keep boolean/any contexts permissive at expression start:
  // boolean expressions are often built from non-boolean operands (e.g. field > 10).
  const isStrictPreferredType =
    preferredTypes.length > 0 &&
    !preferredTypes.includes('boolean') &&
    !preferredTypes.includes('any');
  const acceptedTypes: FunctionParameterType[] = isStrictPreferredType ? preferredTypes : ['any'];

  // Suggest fields/columns and functions using SuggestionBuilder
  if (suggestFields || suggestFunctions) {
    const builder = new SuggestionBuilder(ctx);

    if (suggestFields) {
      await builder.addFields({
        types: acceptedTypes,
        ignoredColumns,
        addSpaceAfterField,
        ...(options.openSuggestions !== undefined && { openSuggestions: options.openSuggestions }),
      });
    }

    if (suggestFunctions) {
      builder.addFunctions({
        types: acceptedTypes,
      });
    }

    suggestions.push(...builder.build());
  }

  // Suggest control variables (e.g., "??fieldName", "?valueName") if supported and not already present
  const hasControl = suggestions.some((suggestion) =>
    suggestion.command?.id?.includes('esql.control')
  );

  if (!hasControl) {
    const prefix = getVariablePrefix(controlType);
    const variableNames =
      context?.variables
        ?.filter(({ type }) => type === controlType)
        .map(({ key }) => `${prefix}${key}`) ?? [];

    const controlSuggestions = getControlSuggestion(
      controlType,
      ControlTriggerSource.SMART_SUGGESTION,
      variableNames,
      Boolean(context?.supportsControls)
    );
    suggestions.push(...controlSuggestions);
  }

  // Keep expression suggestions while offering the separator for the next tuple value.
  if (
    isTupleExpression(ctx.expressionRoot) &&
    shouldSuggestComma({
      position: 'inside_list',
      innerText: ctx.innerText,
      listHasValues: ctx.expressionRoot.values.length > 0,
      isCursorFollowedByComma: options.isCursorFollowedByComma,
    })
  ) {
    suggestions.push(commaWithAutoSuggestCompleteItem);
  }

  return suggestions;
}

/** Collects all unique suggested values from parameter definitions (e.g., enums) */
function collectSuggestedValues(paramDefinitions: FunctionParameter[]): string[] {
  return uniq(
    paramDefinitions
      .map(({ hint }) => hint?.allowedValues)
      .filter((values): values is string[] => Boolean(values))
      .flat()
  );
}

/** Derives suggestion configuration for next function parameter */
function getParamSuggestionConfig(
  functionParamContext: FunctionParamContext,
  isCursorFollowedByComma: boolean
) {
  const { functionDefinition, hasMoreMandatoryArgs } = functionParamContext;
  const acceptedTypes = getAcceptedParamTypes(functionParamContext) as FunctionParameterType[];

  const commaContext: CommaContext = {
    position: 'empty_expression',
    hasMoreMandatoryArgs,
    functionType: functionDefinition!.type,
    isCursorFollowedByComma,
    isExpressionHeavy: hasArbitraryExpressionSignature(functionDefinition!.signatures),
  };

  const shouldAddComma = shouldSuggestComma(commaContext);

  return {
    acceptedTypes,
    shouldAddComma,
    isRepeatingValuePosition: isAtRepeatingValuePosition(functionParamContext),
    isAmbiguousPosition: isAmbiguousPosition(functionParamContext),
  };
}

/** Builds suggestions for enum/predefined values */
function buildEnumValueSuggestions(
  paramDefinitions: FunctionParameter[],
  functionDefinition: FunctionDefinition,
  hasMoreMandatoryArgs: boolean,
  isCursorFollowedByComma: boolean
): ISuggestionItem[] {
  const values = collectSuggestedValues(paramDefinitions);

  if (!values.length) {
    return [];
  }

  const commaContext: CommaContext = {
    position: 'enum_value',
    hasMoreMandatoryArgs,
    functionType: functionDefinition.type,
    isCursorFollowedByComma,
    isExpressionHeavy: hasArbitraryExpressionSignature(functionDefinition.signatures),
  };

  const shouldAddComma = shouldSuggestComma(commaContext);

  return buildValueDefinitions(values, {
    addComma: shouldAddComma,
    advanceCursorAndOpenSuggestions: hasMoreMandatoryArgs,
  });
}

function buildSuggestionsFromHints(
  functionParamContext: FunctionParamContext,
  ctx: ExpressionContext
): ISuggestionItem[] {
  const { paramDefinitions } = functionParamContext;
  const { options } = ctx;

  // Hints carrying `kind: 'aggregation'`
  const expectsAggregation = paramDefinitions.some(({ hint }) => hint?.kind === 'aggregation');
  if (expectsAggregation) {
    const config = getParamSuggestionConfig(
      functionParamContext,
      options.isCursorFollowedByComma ?? false
    );
    return new SuggestionBuilder(ctx)
      .addFunctions({
        types: config.acceptedTypes,
        addComma: config.shouldAddComma,
        excludeParentFunctions: true,
        functionTypes: [FunctionDefinitionTypes.AGG],
      })
      .build();
  }

  // Keep the hints that are unique by entityType + constraints; ignore hints without an entityType.
  const hints: ParameterHint[] = uniqWith(
    paramDefinitions.flatMap(({ hint }) => (hint?.entityType ? [hint] : [])),
    (a, b) => a.entityType === b.entityType && isEqual(a.constraints, b.constraints)
  );

  const results = hints.map((hint) => {
    if (!hint.entityType) return [];
    return (
      parametersFromHintsResolvers[hint.entityType]?.suggestionResolver?.(hint, ctx.context) ?? []
    );
  });

  return results.flat();
}
