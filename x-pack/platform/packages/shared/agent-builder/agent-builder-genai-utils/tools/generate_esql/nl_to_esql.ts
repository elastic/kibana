/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withActiveInferenceSpan, ElasticGenAIAttributes } from '@kbn/inference-tracing';
import type { TimeRange } from '@kbn/agent-builder-common';
import type { ESQLCallbacks, ESQLControlVariable } from '@kbn/esql-types';
import { EffortLevels } from '@kbn/agent-builder-common';
import type { ModelProvider, ScopedModel } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { EsqlDocumentBase } from '@kbn/inference-plugin/server/tasks/nl_to_esql/doc_base';
import type { ToolEventEmitter } from '@kbn/agent-builder-server';
import { buildServerESQLCallbacks } from '@kbn/esql-server-utils';
import { getProjectRoutingFromEsqlQuery, hasProjectRoutingInstruction } from '@kbn/esql-utils';
import type { EsqlResponse } from '../utils/esql';
import type { ResolveResourceResponse } from '../utils/resources';
import type { SourcePin } from './graph';
import { checkSourcePin, createNlToEsqlGraph, requestDocumentationSchema } from './graph';
import type { RequestDocumentationAction } from './actions';
import { indexExplorer } from '../index_explorer';
import { loadDocumentation } from './documentation';
import { createRequestDocumentationPromptNoResource } from './prompts';
import { withPromqlKeyword } from './promql_keyword';
import { resolveQueryTarget } from './resolve_query_target';
import { isSwitchRequested, listSourceNames, listSourcesForPrompt } from './source_list';
import { resolveResourceForEsql } from '../utils/resources';
import { GenerateEsqlError, type GenerateEsqlStage } from './errors';

export const DEFAULT_EXECUTION_TIMEOUT_MS = 30_000;

export class GenerateEsqlNoDataError extends Error {
  readonly code = 'NO_DATA' as const;
  constructor(message: string) {
    super(message);
    this.name = 'GenerateEsqlNoDataError';
  }
}

/**
 * Content-free numbers that describe how {@link generateEsql} produced its result.
 */
export interface GenerateEsqlPipelineDiagnostics {
  /** How many times the graph generated a query, summed over every graph run of the call. */
  attempts: number;
}

export interface GenerateEsqlResponse {
  /**
   * The ES|QL query which was generated.
   *
   * `undefined` when the model failed to produce a query after exhausting retries — in that
   * case {@link GenerateEsqlResponse.error} is always set. Consumers should check `error`
   * before using `query`.
   */
  query?: string;
  /**
   * The full text answer which was provided by the LLM when generating the query.
   */
  answer?: string;
  /**
   * Results from executing the query.
   * Available when {@link GenerateEsqlOptions.execute} is `'data'` or `'schema'`
   * and the query ran successfully. When `'schema'`, `values` is a probe sample
   * of at most one row, not the full result set.
   */
  results?: EsqlResponse;
  /**
   * Error message if the query could not be executed
   */
  error?: string;
  /**
   * How the result was produced, for logging and telemetry.
   */
  pipelineDiagnostics?: GenerateEsqlPipelineDiagnostics;
}

/**
 * Model input for {@link generateEsql}.
 * Either a `modelProvider` (allowing model selection) or an already-resolved `model` (legacy path).
 */
export type GenerateEsqlModelDeps =
  | { modelProvider: ModelProvider; model?: never }
  | { model: ScopedModel; modelProvider?: never };

export type GenerateEsqlDeps = GenerateEsqlModelDeps & {
  esClient: ElasticsearchClient;
  internalEsClient?: ElasticsearchClient;
  logger: Logger;
  events?: ToolEventEmitter;
};

type GenerateEsqlExecute = 'none' | 'schema' | 'data';

export interface GenerateEsqlOptions {
  /**
   * The natural language query to generate ES|QL from
   */
  nlQuery: string;
  /**
   * The resource (index, datastream, alias, or ES|QL view) to target
   */
  index?: string;
  /**
   * Additional context to provide to the model (user prompt)
   */
  additionalContext?: string;
  /**
   * Additional instructions to provide to the model (system prompt)
   */
  additionalInstructions?: string;
  /**
   * How to run the generated query.
   * - `'data'` (default): execute and return rows — search and other callers that
   *   need the result set.
   * - `'schema'`: probe-execute to validate and collect columns (`LIMIT 1`,
   *   keep all-null columns). Does not change the generated query text.
   *   `results.values` is a sample of at most one row, not the dataset.
   *   Use this when rows are not the product (e.g. visualization authoring).
   * - `'none'`: do not execute; AST-validate only.
   */
  execute?: GenerateEsqlExecute;
  /**
   * Maximum number of retries if the query fails (execute or AST validation).
   * When `execute` is `'data'` or `'schema'`: retries after execution errors;
   * when `'none'`: retries after AST validation errors.
   * Defaults to `3`
   * */
  maxRetries?: number;
  /**
   * How long, in milliseconds, a generated query may run before it is given up on. Applies to
   * every execution of the generation loop.
   * Defaults to {@link DEFAULT_EXECUTION_TIMEOUT_MS} (30 seconds).
   */
  executionTimeoutMs?: number;
  /**
   * Maximum row limit to use in generated ES|QL queries.
   */
  rowLimit?: number;
  /**
   * Time range used to supply named parameters (?_tstart, ?_tend)
   * when executing the generated query for validation.
   * Defaults to last 24 hours if not provided.
   */
  timeRange?: TimeRange;
  /** The values of the dashboard controls a query may refer to (`?name`), bound when a candidate is executed. */
  esqlVariables?: ESQLControlVariable[];
  /**
   * If true, omits the instruction to use named parameters (?_tstart, ?_tend)
   * for time range filtering in generated queries.
   */
  disableNamedParams?: boolean;
  /**
   * If true, external ES|QL datasets are considered when discovering and resolving the target.
   */
  includeDatasets?: boolean;
  /**
   * If true, ES|QL views are considered when discovering and resolving the target.
   */
  includeViews?: boolean;
  /**
   * If true, frozen tier indices are queried.
   */
  includeFrozen?: boolean;
  /**
   * EIS session id for best-effort provider stickiness across calls. Non-EIS connectors ignore it.
   */
  sessionId?: string;
  /**
   * The query in the user's editor. With `sourceResolution: 'cascade'`, its sources are the
   * target.
   */
  currentQuery?: string;
  /**
   * How the target is chosen when `index` is not given.
   * - `'llm_picker'` (default): a model picks one source from the catalog; no pick throws
   *   {@link GenerateEsqlNoDataError}.
   * - `'cascade'`: the current query's sources. The model keeps them, with their subquery
   *   structure and source command, unless the instruction asks for other data; it may then
   *   switch to sources that exist (it is shown their names), and the query is generated again
   *   over them. Every candidate gets the current query's `SET project_routing`, or none. Without
   *   usable current sources, or when the final query still breaks these rules, the model picks
   *   one as with `'llm_picker'`. All passes share one `maxRetries` budget; discovery after the
   *   cascade gets at least one generation.
   */
  sourceResolution?: 'llm_picker' | 'cascade';
  /**
   * With `sourceResolution: 'cascade'`, lets the generated query use another source command than
   * the current query. Fix with AI sets it when the error needs one (`RATE` needs `TS`).
   * Otherwise the command may change only when the instruction names another one.
   */
  allowSourceCommandChange?: boolean;
  /**
   * With `sourceResolution: 'cascade'`, whether the model may switch the current query to other
   * sources when the instruction asks for other data. Defaults to true; Fix with AI turns it off,
   * since a fix keeps the data it was given.
   */
  sourceSwitching?: boolean;
}

export type GenerateEsqlParams = GenerateEsqlOptions & GenerateEsqlDeps;

/** A command named after a switch verb, in any case: "switch to ts", "rewrite using PromQL". */
const COMMAND_SWITCH_PHRASE = /\b(?:to|use|using|with|into|as)\s+(ts|from|promql)\b/gi;

/**
 * Whether the instruction names a source command other than the current one, which is then not
 * pinned. `FROM` and `TS` count in capitals, or in any case after a switch verb ("switch from
 * FROM to ts"), so "sort the time series" or "errors from nginx" keep the command pinned.
 */
const requestsOtherSourceCommand = (nlQuery: string, current: string): boolean => {
  const named = [
    ...(/\bFROM\b/.test(nlQuery) ? ['FROM'] : []),
    ...(/\bTS\b/.test(nlQuery) ? ['TS'] : []),
    ...(/\bpromql\b/i.test(nlQuery) ? ['PROMQL'] : []),
    ...[...nlQuery.matchAll(COMMAND_SWITCH_PHRASE)].map(([, command]) => command.toUpperCase()),
  ];
  return named.some((command) => command !== current);
};

/** How a cascade attempt ended: with a response, or with the generations it used before giving up. */
type CurrentQueryOutcome = { response: GenerateEsqlResponse } | { usedTries: number };

/**
 * Fetches the source lists of the validation callbacks at most once per call, since the cascade
 * lists them for the model and every validation attempt reads them again. A failed fetch is
 * forgotten, so a later caller can retry it.
 */
const memoizeSourceCallbacks = (callbacks: ESQLCallbacks): ESQLCallbacks => {
  const once = <T>(fetch?: () => Promise<T>): (() => Promise<T>) | undefined => {
    if (!fetch) {
      return undefined;
    }
    let pending: Promise<T> | undefined;
    return () => {
      pending ??= fetch().catch((error) => {
        pending = undefined;
        throw error;
      });
      return pending;
    };
  };
  const { getSources, getViews, getDatasets } = callbacks;
  return {
    ...callbacks,
    getSources: once(getSources && (async () => getSources())),
    getViews: once(getViews),
    getDatasets: once(getDatasets),
  };
};

export const generateEsql = async ({
  nlQuery,
  index,
  execute = 'data',
  additionalInstructions,
  additionalContext,
  maxRetries = 3,
  executionTimeoutMs = DEFAULT_EXECUTION_TIMEOUT_MS,
  rowLimit,
  timeRange: inputTimeRange,
  esqlVariables,
  disableNamedParams,
  includeDatasets = false,
  includeViews = false,
  includeFrozen = false,
  model: inputModel,
  modelProvider,
  esClient,
  internalEsClient,
  logger,
  sessionId,
  currentQuery,
  sourceResolution = 'llm_picker',
  allowSourceCommandChange = false,
  sourceSwitching = true,
}: GenerateEsqlParams): Promise<GenerateEsqlResponse> => {
  const model = modelProvider
    ? await modelProvider.selectModel({ effortLevel: EffortLevels.low })
    : inputModel!;
  const timeRange = inputTimeRange ?? { from: 'now-24h', to: 'now' };
  const docBase = await EsqlDocumentBase.load();
  const documentation = await loadDocumentation();
  // The current query's routing scopes the source lists, so validation and switching see the
  // projects the query reads.
  const currentRouting =
    sourceResolution === 'cascade' && currentQuery
      ? getProjectRoutingFromEsqlQuery(currentQuery)
      : undefined;
  const esClients = { asCurrentUser: esClient, asInternalUser: internalEsClient ?? esClient };
  const serverCallbacks = buildServerESQLCallbacks({
    esClient: esClients,
    logger,
    projectRouting: currentRouting,
  });
  // In cascade mode the source names are listed for the model; validation reuses that fetch.
  const esqlCallbacks =
    sourceResolution === 'cascade' ? memoizeSourceCallbacks(serverCallbacks) : serverCallbacks;
  // Discovery lists sources without routing, so it validates without routing too, as on main.
  const discoveryCallbacks = currentRouting
    ? buildServerESQLCallbacks({ esClient: esClients, logger })
    : esqlCallbacks;

  const createGraph = (
    extra: Pick<
      Parameters<typeof createNlToEsqlGraph>[0],
      'resolveResource' | 'sourcePin' | 'sourceGuidance' | 'projectRouting' | 'esqlCallbacks'
    > = {}
  ) =>
    createNlToEsqlGraph({
      model,
      esClient,
      docBase,
      documentation,
      esqlCallbacks,
      includeDatasets,
      includeViews,
      includeFrozen,
      sessionId,
      ...extra,
    });

  // Doc keywords from the NL query alone, fetched in parallel with source discovery.
  // The resource-less prompt is an accepted quality tradeoff for the latency win.
  const prefetchDocumentation = (): Promise<RequestDocumentationAction> => {
    const requestDocModel = model.chatModel.withStructuredOutput(requestDocumentationSchema, {
      name: 'request_documentation',
    });
    return requestDocModel
      .invoke(
        createRequestDocumentationPromptNoResource({
          nlQuery,
          documentation,
          additionalContext,
        })
      )
      .then(({ commands = [], functions = [] }) => {
        const requestedKeywords = withPromqlKeyword(
          [...commands, ...functions],
          nlQuery,
          additionalContext
        );
        return {
          type: 'request_documentation' as const,
          requestedKeywords,
          fetchedDoc: docBase.getDocumentation(requestedKeywords),
        };
      });
  };

  // The step a failure is reported in: every graph run is `generation`, picking a source
  // `selection`. Resolving the current query's sources never throws, it falls back to the picker.
  let stage: GenerateEsqlStage = 'selection';

  const invokeGraph = (
    graph: ReturnType<typeof createNlToEsqlGraph>,
    target: string,
    actions: RequestDocumentationAction[],
    tries: number = maxRetries
  ) => {
    stage = 'generation';
    return graph.invoke(
      {
        nlQuery,
        target,
        execute,
        maxRetries: tries,
        additionalInstructions,
        additionalContext,
        rowLimit,
        disableNamedParams,
        timeRange,
        esqlVariables,
        executionTimeoutMs,
        // Empty when the target is known up front: the graph requests documentation itself,
        // with the resource as context.
        actions,
      },
      {
        recursionLimit: 25,
        tags: ['generate_esql'],
        metadata: { graphName: 'generate_esql' },
      }
    );
  };

  /**
   * The cascade path: when the current query has sources, generate a query pinned to them, or,
   * when the instruction asks for other data, switched to other existing sources. Returns the
   * generations it used instead of a response when there are no usable current sources or the
   * final query still breaks the rules, so the caller discovers a source with the rest of the
   * budget.
   */
  const generateFromCurrentQuery = async (): Promise<CurrentQueryOutcome> => {
    const current = await resolveQueryTarget({
      currentQuery,
      esClient,
      logger,
      includeDatasets,
      includeViews,
      includeFrozen,
    });
    if (!current || !currentQuery) {
      return { usedTries: 0 };
    }

    const { resource, sourceCommand, projectRouting } = current;
    const keepsSourceCommand =
      sourceCommand &&
      !allowSourceCommandChange &&
      !requestsOtherSourceCommand(nlQuery, sourceCommand);
    const exactPin: SourcePin = {
      ...(keepsSourceCommand ? { sourceCommand } : {}),
      // Without routing in the current query, none may be added either. A routing setting that
      // cannot be read (e.g. `SET Project_Routing`) is left as the model writes it, so it can be
      // fixed.
      projectRouting:
        projectRouting ?? (hasProjectRoutingInstruction(currentQuery) ? undefined : null),
    };
    // Switching is offered for instructions only, and not for queries with subqueries, where
    // which part to switch is ambiguous. Without a list of sources, the sources stay pinned.
    const availableSources =
      sourceSwitching && !current.hasSubqueries
        ? await listSourceNames({ callbacks: esqlCallbacks, includeViews, includeDatasets })
        : undefined;

    const currentTarget = resource.name;
    let target = currentTarget;
    let sourcePin: SourcePin = {
      ...exactPin,
      referenceQuery: currentQuery,
      ...(availableSources
        ? {
            availableSources,
            allowSwitch: (switchedTarget: string) =>
              isSwitchRequested({ instruction: nlQuery, currentTarget, switchedTarget }),
          }
        : {}),
    };
    let outState = await invokeGraph(
      createGraph({
        resolveResource: async () => resource,
        sourcePin,
        projectRouting,
        sourceGuidance: {
          target,
          ...(availableSources
            ? { availableSources: listSourcesForPrompt(availableSources, target) }
            : {}),
        },
      }),
      target,
      []
    );
    let usedTries = outState.currentTry;

    // The model switched to other sources, which exist and were asked for. Its query used the old
    // sources' fields, so generate again over the new ones, pinned to them, with the tries left.
    if (outState.switchedTarget) {
      logger.debug(`Source switched from "${target}" to "${outState.switchedTarget}"`);
      let switchedResource: ResolveResourceResponse;
      try {
        switchedResource = await resolveResourceForEsql({
          resourceName: outState.switchedTarget,
          esClient,
          includeDatasets,
          includeViews,
          includeFrozen,
          projectRouting,
        });
      } catch (e) {
        logger.debug(`Could not resolve the switched sources, discovering a source: ${e.message}`);
        return { usedTries };
      }
      target = switchedResource.name;
      sourcePin = exactPin;
      outState = await invokeGraph(
        createGraph({
          resolveResource: async () => switchedResource,
          sourcePin,
          projectRouting,
          sourceGuidance: { target },
        }),
        target,
        [],
        Math.max(1, maxRetries - usedTries)
      );
      usedTries += outState.currentTry;
    } else {
      logger.debug('Source kept');
    }

    const response: GenerateEsqlResponse = {
      error: outState.error,
      answer: outState.answer,
      query: outState.query,
      results: outState.results,
      pipelineDiagnostics: { attempts: usedTries },
    };
    const sourceCheck = outState.query
      ? checkSourcePin({ query: outState.query, target, sourcePin })
      : undefined;
    if (!outState.query || sourceCheck?.status !== 'invalid') {
      return { response };
    }

    // Retries ran out on a query that still reads other sources or uses another source command:
    // it is not a valid edit, so discover a source as without the cascade.
    logger.debug(
      `The generated query breaks the source rules, discovering a source instead: ${sourceCheck.error}`
    );
    return { usedTries };
  };

  return withActiveInferenceSpan(
    'generate_esql',
    {
      attributes: {
        [ElasticGenAIAttributes.InferenceSpanKind]: 'CHAIN',
      },
    },
    async () => {
      try {
        const nlQueryWithContext = additionalContext?.trim()
          ? `${nlQuery.trim()}\n\n${additionalContext.trim()}`
          : nlQuery.trim();

        // One generation budget per call: discovery gets what the cascade left, at least one.
        let tries = maxRetries;
        let cascadeTries = 0;
        if (sourceResolution === 'cascade' && !index) {
          const outcome = await generateFromCurrentQuery();
          if ('response' in outcome) {
            return outcome.response;
          }
          tries = outcome.usedTries > 0 ? Math.max(1, maxRetries - outcome.usedTries) : maxRetries;
          cascadeTries = outcome.usedTries;
          stage = 'selection';
        }

        let selectedTarget = index;
        let precomputedDocAction: RequestDocumentationAction | undefined;

        if (!selectedTarget) {
          const docPromise = prefetchDocumentation();

          const [
            {
              resources: [selectedResource],
            },
            docAction,
          ] = await Promise.all([
            indexExplorer({
              nlQuery: nlQueryWithContext,
              esClient,
              limit: 1,
              includeDatasets,
              includeViews,
              includeFrozen,
              model,
              logger,
            }),
            docPromise,
          ]);
          if (!selectedResource) {
            throw new GenerateEsqlNoDataError(
              'Could not discover a suitable index for the query. Please specify an index explicitly.'
            );
          }
          selectedTarget = selectedResource.name;
          logger?.debug(`Discovered target index: ${selectedTarget}`);
          precomputedDocAction = docAction;
        }

        const outState = await invokeGraph(
          createGraph({ esqlCallbacks: discoveryCallbacks }),
          selectedTarget,
          precomputedDocAction ? [precomputedDocAction] : [],
          tries
        );

        return {
          error: outState.error,
          answer: outState.answer,
          query: outState.query,
          results: outState.results,
          pipelineDiagnostics: { attempts: cascadeTries + outState.currentTry },
        };
      } catch (e) {
        if (e instanceof GenerateEsqlNoDataError) {
          throw e;
        }
        throw new GenerateEsqlError(`Could not generate ESQL query: ${e.message}`, {
          stage,
          cause: e,
        });
      }
    }
  );
};
