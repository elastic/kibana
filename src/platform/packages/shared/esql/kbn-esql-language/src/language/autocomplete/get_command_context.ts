/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLCallbacks } from '@kbn/esql-types';
import { isEqual, uniqWith } from 'lodash';
import type { ESQLAstAllCommands } from '@elastic/esql/types';
import { walk } from '@elastic/esql';
import type { ParameterHint } from '../../commands/definitions/types';
import { getFunctionDefinition } from '../../commands/definitions/utils';
import { parametersFromHintsResolvers } from '../../commands/definitions/utils/autocomplete/parameters_from_hints';
import type { ICommandContext } from '../../commands/registry/types';
import { getPolicyHelper, getSourcesHelper } from '../shared/resources_helpers';

export const getCommandContext = async (
  command: ESQLAstAllCommands,
  queryString: string,
  callbacks?: ESQLCallbacks
): Promise<Partial<ICommandContext>> => {
  const getSources = getSourcesHelper(callbacks);
  const helpers = getPolicyHelper(callbacks);

  let context: Partial<ICommandContext> = {};

  switch (command.name) {
    case 'completion':
      context = {
        inferenceEndpoints:
          (await callbacks?.getInferenceEndpoints?.('completion'))?.inferenceEndpoints || [],
      };
      break;
    case 'rerank':
      context = {
        inferenceEndpoints:
          (await callbacks?.getInferenceEndpoints?.('rerank'))?.inferenceEndpoints || [],
      };
      break;
    // The multimodal step makes this task type depend on the command's `type` option.
    case 'dense_vector':
      context = {
        inferenceEndpoints:
          (await callbacks?.getInferenceEndpoints?.('text_embedding'))?.inferenceEndpoints || [],
      };
      break;
    case 'enrich':
      const policies = await helpers.getPolicies();
      const policiesMap = new Map(policies.map((policy) => [policy.name, policy]));
      context = {
        policies: policiesMap,
      };
      break;
    case 'from': {
      const [editorExtensionsResult, views, datasets, sources] = await Promise.all([
        callbacks?.getEditorExtensions?.(queryString),
        callbacks?.getViews?.(),
        callbacks?.getDatasets?.(),
        getSources(),
      ]);
      context = {
        sources,
        editorExtensions: editorExtensionsResult ?? {
          recommendedQueries: [],
          recommendedFields: [],
        },
        views: views?.views ?? [],
        datasets: datasets?.datasets ?? [],
      };
      break;
    }
    case 'into':
    case 'eql':
      context = { sources: await getSources() };
      break;
    case 'join':
      const joinSources =
        command.type === 'command' && command.commandType === 'lookup'
          ? await callbacks?.getJoinIndices?.()
          : undefined;
      context = {
        joinSources: joinSources?.indices || [],
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
      };
      break;
    case 'fillnull':
      context = {
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
        variables: callbacks?.getVariables?.(),
      };
      break;
    case 'stats':
      const histogramBarTarget = (await callbacks?.getPreferences?.())?.histogramBarTarget || 50;
      context = {
        histogramBarTarget,
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
        variables: callbacks?.getVariables?.(),
      };
      break;
    case 'inline stats':
      context = {
        histogramBarTarget: (await callbacks?.getPreferences?.())?.histogramBarTarget || 50,
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
        variables: callbacks?.getVariables?.(),
      };
      break;
    case 'fork': {
      const [enrichPolicies, preferencesResult, forkJoinIndices, inferenceEndpointsResult] =
        await Promise.all([
          helpers.getPolicies(),
          callbacks?.getPreferences?.(),
          callbacks?.getJoinIndices?.(),
          callbacks?.getInferenceEndpoints?.('completion'),
        ]);
      context = {
        histogramBarTarget: preferencesResult?.histogramBarTarget || 50,
        joinSources: forkJoinIndices?.indices || [],
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
        policies: new Map(enrichPolicies.map((policy) => [policy.name, policy])),
        inferenceEndpoints: inferenceEndpointsResult?.inferenceEndpoints || [],
      };
      break;
    }
    case 'ts': {
      const [timeseriesSources, sources, editorExtensionsResult] = await Promise.all([
        callbacks?.getTimeseriesIndices?.(),
        getSources(),
        callbacks?.getEditorExtensions?.(queryString),
      ]);
      context = {
        timeSeriesSources: timeseriesSources?.indices || [],
        sources,
        editorExtensions: editorExtensionsResult ?? {
          recommendedQueries: [],
          recommendedFields: [],
        },
      };
      break;
    }
    case 'promql':
      const promqlTimeseriesSources = await callbacks?.getTimeseriesIndices?.();
      context = {
        timeSeriesSources: promqlTimeseriesSources?.indices || [],
        supportsControls: callbacks?.canSuggestVariables?.() ?? false,
        variables: callbacks?.getVariables?.(),
      };
      break;
    default:
      break;
  }

  // Check if the functions used within the command needs additional context
  context = await enhanceWithFunctionsContext(command, context, callbacks);

  return context;
};

/**
 *  Returns the context needed by the functions used within a command.
 */
const enhanceWithFunctionsContext = async (
  command: ESQLAstAllCommands,
  context: Partial<ICommandContext>,
  callbacks?: ESQLCallbacks
): Promise<Partial<ICommandContext>> => {
  const hints: ParameterHint[] = [];
  const newContext: Partial<ICommandContext> = Object.assign({}, context);

  // Gathers all hints from all functions used within the command
  walk(command, {
    visitFunction: (funcNode) => {
      const functionDefinition = getFunctionDefinition(funcNode.name);

      if (functionDefinition) {
        for (const signature of functionDefinition.signatures) {
          for (const param of signature.params) {
            if (param.hint) {
              hints.push(param.hint);
            }
          }
        }
      }
    },
  });

  // Remove duplicate hints
  const uniqueHints = uniqWith(
    hints,
    (a, b) => a.entityType === b.entityType && isEqual(a.constraints, b.constraints)
  );

  // If the hint needs new data to build the suggestions, we add that data to the context
  for (const hint of uniqueHints) {
    if (!hint.entityType) continue;
    const parameterHandler = parametersFromHintsResolvers[hint.entityType];
    if (parameterHandler?.contextResolver) {
      const resolvedContext = await parameterHandler.contextResolver(
        hint,
        context,
        callbacks ?? {}
      );
      Object.assign(newContext, resolvedContext);
    }
  }

  return newContext;
};
