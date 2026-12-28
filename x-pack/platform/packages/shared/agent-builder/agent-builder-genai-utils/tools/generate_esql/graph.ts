/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { StateGraph, Annotation } from '@langchain/langgraph';
import type { TimeRange } from '@kbn/agent-builder-common';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { ScopedModel } from '@kbn/agent-builder-server';
import type { ChatCompleteCacheControl } from '@kbn/inference-common';
import type { InferenceChatModelCallOptions } from '@kbn/inference-langchain';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { EsqlDocumentBase } from '@kbn/inference-plugin/server/tasks/nl_to_esql/doc_base';
import { correctCommonEsqlMistakes } from '@kbn/inference-plugin/common';
import type { QuerySourcesCheck } from '@kbn/esql-utils';
import { checkQuerySources, setProjectRoutingInEsqlQuery } from '@kbn/esql-utils';
import { extractRefusal, extractTextContent } from '../../langchain/messages';
import type { EsqlResponse } from '../utils/esql';
import { resolveResourceForEsqlWithSamplingStats } from '../utils/resources';
import type { ValidateEsqlQueryCallbacks } from '../utils/esql';
import {
  extractEsqlQueries,
  executeEsql,
  isEsqlExecutionTimeoutError,
  validateEsqlQuery,
  buildEsqlParams,
  buildTimeSeriesTimeRangeFilter,
} from '../utils/esql';
import { createRequestDocumentationPrompt, createGenerateEsqlPrompt } from './prompts';
import type { SourceGuidance } from './prompts';
import type { ResolvedResourceWithSampling, ResolveResourceResponse } from '../utils/resources';
import type {
  Action,
  ExecuteQueryAction,
  ValidateQueryAction,
  AutocorrectQueryAction,
  GenerateQueryAction,
  RequestDocumentationAction,
} from './actions';
import {
  isGenerateQueryAction,
  isAutocorrectQueryAction,
  isExecuteQueryAction,
  isValidateQueryAction,
  isRequestDocumentationAction,
} from './actions';
import type { EsqlLoadedDocumentation } from './documentation';
import { hasRejectedJoinTarget } from './join_errors';
import { withPromqlKeyword } from './promql_keyword';

export const requestDocumentationSchema = z
  .object({
    commands: z
      .array(z.string())
      .optional()
      .describe('ES|QL source and processing commands to get documentation for.'),
    functions: z.array(z.string()).optional().describe('ES|QL functions to get documentation for.'),
  })
  .describe('Tool to use to request ES|QL documentation');

const StateAnnotation = Annotation.Root({
  // inputs
  nlQuery: Annotation<string>(),
  target: Annotation<string>(),
  execute: Annotation<'none' | 'schema' | 'data'>(),
  maxRetries: Annotation<number>(),
  additionalInstructions: Annotation<string | undefined>(),
  additionalContext: Annotation<string | undefined>(),
  rowLimit: Annotation<number | undefined>(),
  disableNamedParams: Annotation<boolean | undefined>(),
  timeRange: Annotation<TimeRange>(),
  esqlVariables: Annotation<ESQLControlVariable[] | undefined>(),
  executionTimeoutMs: Annotation<number | undefined>(),
  // internal
  resource: Annotation<ResolvedResourceWithSampling>(),
  currentTry: Annotation<number>({ reducer: (a, b) => b, default: () => 0 }),
  actions: Annotation<Action[]>({
    reducer: (a, b) => [...a, ...b],
    default: () => [],
  }),
  // outputs
  answer: Annotation<string>(),
  query: Annotation<string>(),
  results: Annotation<EsqlResponse>(),
  error: Annotation<string>(),
  /** Set when an attempt switched to other sources, which all exist; the pass ends there. */
  switchedTarget: Annotation<string | undefined>(),
});

export type StateType = typeof StateAnnotation.State;

/**
 * Pins the generated query to its target: every candidate must read exactly the target's sources
 * and exclusions (with `referenceQuery`, in the same places), or, when `availableSources` is set,
 * may switch to other sources that all exist and that `allowSwitch` accepts. `sourceCommand`,
 * when set, must be kept too. A mismatch is fed back to the model as a validation error; a switch
 * ends the pass. `projectRouting`, when set, is applied to every candidate before it is checked
 * (a `null` routing: any is removed), as the routing of an edited query is not the model's to change.
 */
export interface SourcePin {
  /** The query being edited, whose subquery structure must be kept. */
  referenceQuery?: string;
  /** The names of the sources the query may switch to; without it, no switch is allowed. */
  availableSources?: string[];
  /** Decides whether a switch to the given sources was asked for. */
  allowSwitch?: (target: string) => boolean;
  sourceCommand?: string;
  projectRouting?: string | null;
}

/** Checks a query against the pin: `kept`, `switched` (to sources that exist) or `invalid`. */
export const checkSourcePin = ({
  query,
  target,
  sourcePin,
}: {
  query: string;
  target: string;
  sourcePin: SourcePin;
}): QuerySourcesCheck => checkQuerySources({ query, target, ...sourcePin });

export const createNlToEsqlGraph = ({
  model,
  esClient,
  docBase,
  documentation,
  esqlCallbacks,
  includeDatasets = false,
  includeViews = false,
  includeFrozen = false,
  sessionId,
  cacheControl,
  resolveResource,
  sourcePin,
  sourceGuidance,
  projectRouting,
}: {
  model: ScopedModel;
  esClient: ElasticsearchClient;
  docBase: EsqlDocumentBase;
  documentation: EsqlLoadedDocumentation;
  esqlCallbacks?: ValidateEsqlQueryCallbacks;
  includeDatasets?: boolean;
  includeViews?: boolean;
  includeFrozen?: boolean;
  sessionId?: string;
  cacheControl?: ChatCompleteCacheControl;
  /** Replaces the default resolution of the target, e.g. with an already resolved resource. */
  resolveResource?: (target: string) => Promise<ResolveResourceResponse>;
  /** When set, candidates are checked against it (see {@link SourcePin}). */
  sourcePin?: SourcePin;
  /** When set, the generation prompt says which sources to read and which may replace them. */
  sourceGuidance?: SourceGuidance;
  /** CPS project routing for resolving and sampling the target. */
  projectRouting?: string;
}) => {
  const resolveTarget = async (state: StateType) => {
    const resolvedResource = await resolveResourceForEsqlWithSamplingStats({
      resourceName: state.target,
      samplingSize: 100,
      includeDatasets,
      includeViews,
      includeFrozen,
      esClient,
      projectRouting,
      resolve: resolveResource,
    });

    return { resource: resolvedResource };
  };

  /**
   * When pinned, the source check first: a switch to existing sources ends the pass, since the
   * query was written with the old sources' fields. Otherwise local validation plus any pin error.
   */
  const validateCandidate = async (
    query: string,
    target: string
  ): Promise<{ error?: string; switchedTarget?: string }> => {
    const sourceCheck = sourcePin ? checkSourcePin({ query, target, sourcePin }) : undefined;
    if (sourceCheck?.status === 'switched') {
      return { switchedTarget: sourceCheck.target };
    }
    const validationError = await validateEsqlQuery(query, esqlCallbacks);
    const pinError = sourceCheck?.status === 'invalid' ? sourceCheck.error : undefined;
    const errors = [validationError, pinError].filter((error): error is string => Boolean(error));
    return errors.length > 0 ? { error: errors.join('\n') } : {};
  };

  const requestDocCallConfig: Partial<InferenceChatModelCallOptions> = {
    sessionId: sessionId ? `${sessionId}:request-doc` : undefined,
    cacheControl,
  };

  // request doc step - retrieve the list of relevant commands and functions that may be useful to generate the query
  const requestDocumentation = async (state: StateType) => {
    if (state.actions.some(isRequestDocumentationAction)) {
      return {}; // pre-computed by caller
    }

    const requestDocModel = model.chatModel
      .withStructuredOutput(requestDocumentationSchema, { name: 'request_documentation' })
      .withConfig(requestDocCallConfig);

    const { commands = [], functions = [] } = await requestDocModel.invoke(
      createRequestDocumentationPrompt({
        nlQuery: state.nlQuery,
        documentation,
        resource: state.resource,
        additionalContext: state.additionalContext,
      })
    );

    const requestedKeywords = withPromqlKeyword(
      [...commands, ...functions],
      state.nlQuery,
      state.additionalContext
    );
    const fetchedDoc = docBase.getDocumentation(requestedKeywords);

    const action: RequestDocumentationAction = {
      type: 'request_documentation',
      requestedKeywords,
      fetchedDoc,
    };

    return {
      actions: [action],
    };
  };

  // generate esql step - generate the esql query based on the doc and the user's input
  const generateCallConfig: Partial<InferenceChatModelCallOptions> = {
    sessionId: sessionId ? `${sessionId}:generate` : undefined,
    cacheControl,
  };
  const generateEsql = async (state: StateType) => {
    const generateModel = model.chatModel.withConfig(generateCallConfig);

    const response = await generateModel.invoke(
      createGenerateEsqlPrompt({
        nlQuery: state.nlQuery,
        documentation,
        resource: state.resource,
        previousActions: state.actions,
        additionalInstructions: state.additionalInstructions,
        additionalContext: state.additionalContext,
        rowLimit: state.rowLimit,
        disableNamedParams: state.disableNamedParams,
        sourceGuidance,
      })
    );

    const responseText = extractTextContent(response);
    const queries = extractEsqlQueries(responseText);
    const refusal = extractRefusal(response);

    const action: GenerateQueryAction = {
      type: 'generate_query',
      success: queries.length > 0,
      query: queries[0],
      response: responseText,
      ...(refusal && queries.length === 0 ? { refusal } : {}),
    };

    return {
      actions: [action],
      currentTry: state.currentTry + 1,
    };
  };

  /**
   * Regenerating after a rejected join target cannot produce the answer: this tool returns a
   * single query, and the question needed more than one index. Further attempts would each cost a
   * full generation over the accumulated history, and the best they could yield is a query over
   * the primary index alone — valid, but silently missing the other half. So the call ends and the
   * caller gets a fast, truthful failure to act on.
   *
   * Decided from the errors already in state; no cluster lookup is involved.
   */
  const joinTargetRejected = (state: StateType): boolean => hasRejectedJoinTarget(state.actions);

  const branchAfterGenerate = async (state: StateType) => {
    const lastAction = state.actions[state.actions.length - 1];
    if (!isGenerateQueryAction(lastAction)) {
      throw new Error(`Last action is not a generate_query action`);
    }
    if (lastAction.success) {
      return 'autocorrect_query';
    } else if (lastAction.refusal || state.currentTry >= state.maxRetries) {
      // A refusal is the model declining the prompt, not failing at it: re-sending the same
      // prompt with "please try again" appended gets the same refusal, so stop here.
      return 'finalize';
    } else {
      return 'generate_esql';
    }
  };

  // autocorrect step - try to correct common mistakes in the esql query
  const autocorrectQuery = async (state: StateType) => {
    const lastAction = state.actions[state.actions.length - 1];
    if (!isGenerateQueryAction(lastAction) || !lastAction.query) {
      throw new Error(`Last action is not a generate_query action`);
    }

    const correction = correctCommonEsqlMistakes(lastAction.query);
    const pinnedRouting = sourcePin?.projectRouting;
    const output =
      pinnedRouting === undefined
        ? correction.output
        : setProjectRoutingInEsqlQuery(correction.output, pinnedRouting ?? undefined);

    const action: AutocorrectQueryAction = {
      type: 'autocorrect_query',
      wasCorrected: correction.isCorrection || output !== correction.output,
      input: correction.input,
      output,
    };

    return {
      actions: [action],
    };
  };

  const branchAfterAutocorrect = async (state: StateType) => {
    if (state.execute !== 'none') {
      return 'execute_query';
    } else {
      return 'validate_query';
    }
  };

  const validateQueryStep = async (state: StateType) => {
    let query: string;
    const lastAction = state.actions[state.actions.length - 1];
    if (isGenerateQueryAction(lastAction) && lastAction.query) {
      query = lastAction.query;
    } else if (isAutocorrectQueryAction(lastAction)) {
      query = lastAction.output;
    } else {
      throw new Error(`Last action is not a generate_query or autocorrect_query action`);
    }

    const { error: errorMessage, switchedTarget } = await validateCandidate(query, state.target);
    const action: ValidateQueryAction = {
      type: 'validate_query',
      success: !errorMessage,
      query,
      error: errorMessage,
    };

    return {
      actions: [action],
      ...(switchedTarget ? { switchedTarget } : {}),
    };
  };

  const branchAfterValidate = async (state: StateType) => {
    const lastAction = state.actions[state.actions.length - 1];
    if (!isValidateQueryAction(lastAction)) {
      throw new Error(`Last action is not a validate_query action`);
    }
    if (
      lastAction.success ||
      state.switchedTarget ||
      state.currentTry >= state.maxRetries ||
      joinTargetRejected(state)
    ) {
      return 'finalize';
    }
    return 'generate_esql';
  };

  // execute query step - validate first (ANTLR), then execute only if valid
  const executeQuery = async (state: StateType) => {
    let query: string;
    const lastAction = state.actions[state.actions.length - 1];
    if (isGenerateQueryAction(lastAction) && lastAction.query) {
      query = lastAction.query;
    } else if (isAutocorrectQueryAction(lastAction)) {
      query = lastAction.output;
    } else {
      throw new Error(`Last action is not a generate_query or autocorrect_query action`);
    }

    const { error: validationError, switchedTarget } = await validateCandidate(query, state.target);
    if (switchedTarget) {
      // Not executed: the caller generates again over the new sources.
      return {
        switchedTarget,
        actions: [{ type: 'execute_query', success: true, query }],
      };
    }
    if (validationError) {
      return {
        actions: [
          {
            type: 'execute_query',
            success: false,
            query,
            error: validationError,
          },
        ],
      };
    }

    let action: ExecuteQueryAction;
    const schemaOnly = state.execute === 'schema';
    try {
      const results = await executeEsql({
        query,
        params: buildEsqlParams({
          query,
          timeRange: state.timeRange,
          esqlVariables: state.esqlVariables,
        }),
        // The schema probe only collects columns, so bounding it to the time range is safe and
        // keeps TS and PROMQL queries from aggregating all data.
        ...(schemaOnly
          ? {
              limit: 1,
              dropNullColumns: false,
              filter: buildTimeSeriesTimeRangeFilter(query, state.timeRange),
            }
          : {}),
        includeFrozen,
        timeoutMs: state.executionTimeoutMs,
        esClient,
      });
      action = {
        type: 'execute_query',
        success: true,
        query,
        results,
      };
    } catch (e) {
      action = {
        type: 'execute_query',
        success: false,
        query,
        error: e.message,
        ...(isEsqlExecutionTimeoutError(e) ? { timedOut: true } : {}),
      };
    }

    return {
      actions: [action],
    };
  };

  /**
   * A timed-out query is too expensive rather than wrong, so the regular fixer loop would mostly
   * resubmit it and wait the full deadline each time. One regeneration is allowed (it covers a
   * transient slow cluster as well as a genuinely narrower query); a second timeout ends the call.
   */
  const timeoutRetriesExhausted = (state: StateType): boolean =>
    state.actions.filter((action) => isExecuteQueryAction(action) && action.timedOut).length > 1;

  const branchAfterQueryExecution = async (state: StateType) => {
    const lastAction = state.actions[state.actions.length - 1];
    if (!isExecuteQueryAction(lastAction)) {
      throw new Error(`Last action is not an execute_query action`);
    }
    if (
      lastAction.success ||
      state.currentTry >= state.maxRetries ||
      joinTargetRejected(state) ||
      (lastAction.timedOut && timeoutRetriesExhausted(state))
    ) {
      return 'finalize';
    }
    return 'generate_esql';
  };

  // finalize step - process / generate the outputs
  const finalize = async (state: StateType) => {
    const lastAction = state.actions[state.actions.length - 1];
    const generateActions = state.actions.filter(isGenerateQueryAction);

    // ended via query execution - either successful or failure hitting max retries
    if (isExecuteQueryAction(lastAction)) {
      return {
        answer: generateActions[generateActions.length - 1].response,
        query: lastAction.query,
        results: lastAction.results,
        error: lastAction.error,
      };
    }
    // ended via AST validation when execute is 'none' - success or failure hitting max retries
    if (isValidateQueryAction(lastAction)) {
      return {
        answer: generateActions[generateActions.length - 1].response,
        query: lastAction.query,
        error: lastAction.error,
      };
    }
    // ended via autocorrect - when execute is 'none' and validation was skipped (should not happen after adding validate_query)
    if (isAutocorrectQueryAction(lastAction)) {
      return {
        answer: generateActions[generateActions.length - 1].response,
        query: lastAction.output,
      };
    }
    // ended via query generation - because the LLM didn't generate a query for some reason
    if (isGenerateQueryAction(lastAction)) {
      return {
        error: lastAction.refusal
          ? `The model refused to generate a query: ${lastAction.refusal}`
          : 'No query was generated',
        answer: lastAction.response,
        query: lastAction.query,
      };
    }

    // can't really happen, but just to make TS happy
    return {};
  };

  const graph = new StateGraph(StateAnnotation)
    // nodes
    .addNode('resolve_target', resolveTarget)
    .addNode('request_documentation', requestDocumentation)
    .addNode('generate_esql', generateEsql)
    .addNode('autocorrect_query', autocorrectQuery)
    .addNode('execute_query', executeQuery)
    .addNode('validate_query', validateQueryStep)
    .addNode('finalize', finalize)
    // edges
    .addEdge('__start__', 'resolve_target')
    .addEdge('resolve_target', 'request_documentation')
    .addEdge('request_documentation', 'generate_esql')
    .addConditionalEdges('generate_esql', branchAfterGenerate, {
      generate_esql: 'generate_esql',
      autocorrect_query: 'autocorrect_query',
      finalize: 'finalize',
    })
    .addConditionalEdges('autocorrect_query', branchAfterAutocorrect, {
      execute_query: 'execute_query',
      validate_query: 'validate_query',
    })
    .addConditionalEdges('execute_query', branchAfterQueryExecution, {
      generate_esql: 'generate_esql',
      finalize: 'finalize',
    })
    .addConditionalEdges('validate_query', branchAfterValidate, {
      generate_esql: 'generate_esql',
      finalize: 'finalize',
    })
    .addEdge('finalize', '__end__')
    .compile();

  return graph;
};
