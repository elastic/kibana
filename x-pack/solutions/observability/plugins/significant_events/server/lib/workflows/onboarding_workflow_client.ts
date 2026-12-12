/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';
import { chunk } from 'lodash';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ExecutionStatus, isTerminalStatus, NonTerminalExecutionStatuses } from '@kbn/workflows';
import type { WorkflowExecutionDto, WorkflowExecutionListItemDto } from '@kbn/workflows';
import {
  SIGNIFICANT_EVENTS_KI_FEATURES_IDENTIFICATION_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_KI_QUERIES_GENERATION_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_KI_VISUALIZATIONS_GENERATION_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import {
  ONBOARDING_BLOCKER_CODES,
  SignificantEventsWorkflowStatus,
  type OnboardingBlockerCode,
  type SignificantEventsWorkflowCancellation,
  type SignificantEventsWorkflowStatusResult,
  type KIsOnboardingResult,
  type KIsOnboardingStatusResult,
  type BaseFeature,
  type GeneratedSignificantEventQuery,
} from '@kbn/significant-events-schema';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SourcesClient } from '@kbn/nightshift-sources-plugin/server';
import { dayKey, resolveDailyWindow, type SourceType } from '@kbn/nightshift-shared';
import { StatusError } from '../errors/status_error';
import { isStartedBefore, WorkflowExecutionService } from './workflow_execution_service';
import type { EbtTelemetryClient } from '../telemetry/ebt/client';
import { trackTelemetryBestEffort } from '../telemetry/track_telemetry_best_effort';

const EMPTY_TOKEN_COUNT: ChatCompletionTokenCount = { prompt: 0, completion: 0, total: 0 };

/**
 * Inputs for an onboarding run, grouped by the two pipeline steps. Required
 * fields drive the steps (features identification and queries generation);
 * optional fields override tuning knobs that default inside the YAML.
 *
 * These are flattened into {@link OnboardingWorkflowInputPayload} before being
 * handed to the workflow engine, whose manual trigger only accepts flat scalars.
 */
export interface SignificantEventsKIsOnboardingInputs {
  /** Source id; scheduling resolves its current slug and query revision from the catalog. */
  sourceId: string;
  sourceSlug?: string;
  sourceRevision?: string;
  rootTriggeredBy?: 'scheduled';
  features: {
    skip: boolean;
    start: number;
    end: number;
    connectorId?: string;
    maxIterations?: number;
    sampleSize?: number;
    ttlDays?: number;
    entityFilteredRatio?: number;
    diverseRatio?: number;
    maxExcludedInPrompt?: number;
    maxEntityFilters?: number;
    maxPreviouslyIdentified?: number;
    recencyThresholdHours?: number;
  };
  queries: {
    skip: boolean;
    connectorId?: string;
  };
}

/**
 * Flat scalar payload actually passed to the workflow engine's manual trigger,
 * matching the `inputs` keys declared in kbn-workflows/managed/definitions/significant_events/knowledge_indicators/onboarding.yaml. Nested
 * {@link SignificantEventsKIsOnboardingInputs} are flattened into this shape in `run()`.
 */
interface OnboardingWorkflowInputPayload {
  sourceId: string;
  sourceSlug: string;
  sourceRevision: string;
  sourceType: SourceType;
  rootTriggeredBy?: 'scheduled';
  skipFeatures: boolean;
  skipQueries: boolean;
  featuresStart: number;
  featuresEnd: number;
  featuresConnectorId?: string;
  queriesConnectorId?: string;
  featuresMaxIterations?: number;
  featuresSampleSize?: number;
  featuresTtlDays?: number;
  featuresEntityFilteredRatio?: number;
  featuresDiverseRatio?: number;
  featuresMaxExcludedInPrompt?: number;
  featuresMaxEntityFilters?: number;
  featuresMaxPreviouslyIdentified?: number;
  featuresRecencyThresholdHours?: number;
}

/**
 * Raw, flat `context.output` emitted by a completed onboarding workflow
 * execution (see the `output_result` step in kbn-workflows/managed/definitions/significant_events/knowledge_indicators/onboarding.yaml).
 * Mapped into the nested {@link SignificantEventsKIsOnboardingOutput} shape on read.
 */
interface OnboardingWorkflowOutputContext {
  sourceId: string;
  featuresSkipped: boolean;
  featuresConnectorUsed: string;
  discoveredFeatures: BaseFeature[];
  featuresTokensUsed: ChatCompletionTokenCount;
  queriesSkipped: boolean;
  queriesConnectorUsed: string;
  persistedQueries: GeneratedSignificantEventQuery[];
  queriesTokensUsed: ChatCompletionTokenCount;
  keepAliveRefreshed: number;
  reason: unknown;
  detail: unknown;
}

const isOnboardingBlockerCode = (value: unknown): value is OnboardingBlockerCode =>
  ONBOARDING_BLOCKER_CODES.some((code) => code === value);

const readOnboardingOutput = (
  execution: Pick<WorkflowExecutionListItemDto, 'context'>
): Partial<OnboardingWorkflowOutputContext> =>
  (execution.context?.output as Partial<OnboardingWorkflowOutputContext> | undefined) ?? {};

/**
 * Nested domain representation of a completed onboarding run, grouped by step.
 * Used to extract summary counts for the status response.
 */
export interface SignificantEventsKIsOnboardingOutput extends KIsOnboardingResult {
  sourceId: string;
}

/** Flattens nested onboarding inputs into the workflow engine's scalar payload. */
const toWorkflowInputPayload = ({
  inputs,
  sourceSlug,
  sourceRevision,
  sourceType,
}: {
  inputs: SignificantEventsKIsOnboardingInputs;
  sourceSlug: string;
  sourceRevision: string;
  sourceType: SourceType;
}): OnboardingWorkflowInputPayload => {
  const { sourceId, features, queries } = inputs;
  return {
    sourceId,
    sourceSlug,
    sourceRevision,
    sourceType,
    rootTriggeredBy: inputs.rootTriggeredBy,
    skipFeatures: features.skip,
    skipQueries: queries.skip,
    featuresStart: features.start,
    featuresEnd: features.end,
    ...(features.connectorId !== undefined && { featuresConnectorId: features.connectorId }),
    ...(queries.connectorId !== undefined && { queriesConnectorId: queries.connectorId }),
    ...(features.maxIterations !== undefined && { featuresMaxIterations: features.maxIterations }),
    ...(features.sampleSize !== undefined && { featuresSampleSize: features.sampleSize }),
    ...(features.ttlDays !== undefined && { featuresTtlDays: features.ttlDays }),
    ...(features.entityFilteredRatio !== undefined && {
      featuresEntityFilteredRatio: features.entityFilteredRatio,
    }),
    ...(features.diverseRatio !== undefined && { featuresDiverseRatio: features.diverseRatio }),
    ...(features.maxExcludedInPrompt !== undefined && {
      featuresMaxExcludedInPrompt: features.maxExcludedInPrompt,
    }),
    ...(features.maxEntityFilters !== undefined && {
      featuresMaxEntityFilters: features.maxEntityFilters,
    }),
    ...(features.maxPreviouslyIdentified !== undefined && {
      featuresMaxPreviouslyIdentified: features.maxPreviouslyIdentified,
    }),
    ...(features.recencyThresholdHours !== undefined && {
      featuresRecencyThresholdHours: features.recencyThresholdHours,
    }),
  };
};

/** Maps the raw flat workflow output into the nested onboarding output shape. */
const parseWorkflowOutput = (
  output: Partial<OnboardingWorkflowOutputContext>
): SignificantEventsKIsOnboardingOutput => ({
  sourceId: output.sourceId ?? '',
  features: {
    skipped: output.featuresSkipped === true,
    discovered: Array.isArray(output.discoveredFeatures) ? output.discoveredFeatures : [],
    connectorUsed: output.featuresConnectorUsed ?? '',
    tokensUsed: output.featuresTokensUsed ?? EMPTY_TOKEN_COUNT,
  },
  queries: {
    skipped: output.queriesSkipped === true,
    persisted: Array.isArray(output.persistedQueries) ? output.persistedQueries : [],
    connectorUsed: output.queriesConnectorUsed ?? '',
    tokensUsed: output.queriesTokensUsed ?? EMPTY_TOKEN_COUNT,
  },
  keepAlive: {
    refreshed: output.keepAliveRefreshed ?? 0,
  },
});

const CONCURRENCY_KEY_PREFIX = 'nightshift-source-onboarding-';
const FEATURES_IDENTIFICATION_CONCURRENCY_KEY_PREFIX = 'nightshift-source-features-identification-';
const QUERIES_GENERATION_CONCURRENCY_KEY_PREFIX = 'nightshift-source-queries-generation-';
const VISUALIZATIONS_GENERATION_CONCURRENCY_KEY_PREFIX =
  'nightshift-source-visualizations-generation-';

const KI_CONCURRENCY_KEY_PREFIXES = [
  CONCURRENCY_KEY_PREFIX,
  FEATURES_IDENTIFICATION_CONCURRENCY_KEY_PREFIX,
  QUERIES_GENERATION_CONCURRENCY_KEY_PREFIX,
  VISUALIZATIONS_GENERATION_CONCURRENCY_KEY_PREFIX,
];

/** Joins the slug and the id in a concurrency key. A source id never contains it. */
const SOURCE_ID_SEPARATOR = ':';

/** The two values a concurrency key carries for a source. */
export interface ISourceRunIdentity {
  sourceId: string;
  sourceSlug: string;
}

const formatSourceIdentity = ({ sourceSlug, sourceId }: ISourceRunIdentity): string =>
  `${sourceSlug}${SOURCE_ID_SEPARATOR}${sourceId}`;

const parseSourceIdentity = (suffix: string): ISourceRunIdentity | null => {
  const separatorIndex = suffix.lastIndexOf(SOURCE_ID_SEPARATOR);
  if (separatorIndex <= 0 || separatorIndex === suffix.length - 1) {
    return null;
  }
  return {
    sourceSlug: suffix.slice(0, separatorIndex),
    sourceId: suffix.slice(separatorIndex + 1),
  };
};

/**
 * Builds the concurrency group key used to correlate workflow executions with
 * a specific source. Must stay in sync with the `settings.concurrency.key`
 * template in the onboarding YAML definition.
 *
 * The key carries the slug so execution lists stay readable, and the source id because the id is
 * the only value that stays unique: deleting a source frees its slug, so a source created later
 * with the same title reuses it. Keyed by slug alone, that source would inherit the deleted
 * source's runs and be dropped by its concurrency limit.
 */
export const buildConcurrencyKey = (identity: ISourceRunIdentity) =>
  `${CONCURRENCY_KEY_PREFIX}${formatSourceIdentity(identity)}`;

/** Extracts the source from an onboarding concurrency key, or returns null if it does not match. */
export const parseSourceFromConcurrencyKey = (key: string): ISourceRunIdentity | null =>
  key.startsWith(CONCURRENCY_KEY_PREFIX)
    ? parseSourceIdentity(key.slice(CONCURRENCY_KEY_PREFIX.length))
    : null;

/**
 * Like {@link parseSourceFromConcurrencyKey}, but also accepts the keys of the onboarding
 * sub-workflows (features identification, queries generation), which carry the same identity.
 */
export const parseSourceFromKiConcurrencyKey = (key: string): ISourceRunIdentity | null => {
  const prefix = KI_CONCURRENCY_KEY_PREFIXES.find((candidate) => key.startsWith(candidate));
  return prefix === undefined ? null : parseSourceIdentity(key.slice(prefix.length));
};

export const MAX_SOURCES_PER_QUERY = 10000;

/**
 * Every status but `skipped`. A skipped execution was dropped by the concurrency limit while another
 * run held the slot, so it never ran: as the newest execution it would hide the run that did, and
 * show a completed source as cancelled.
 */
const EXECUTED_STATUSES = Object.values(ExecutionStatus).filter(
  (status) => status !== ExecutionStatus.SKIPPED
);

/** Runs wind down within minutes, so this far back covers every run a repeat cancel can list. */
const MAX_REMEMBERED_RELEASED_RUNS = 1_000;

/** The steps of the onboarding workflow that consume one `ki_extraction` unit when they are allowed. */
const BUDGET_STEP_IDS = ['check_budget', 'check_fallback_budget'];

/**
 * A run that finished on its own before the cancel landed (the cancel skips a terminal run) used
 * its unit for real. Only a run that is going or ended `cancelled` gives it back.
 */
const isCancelledOrGoing = (execution: WorkflowExecutionDto): boolean =>
  execution.status === ExecutionStatus.CANCELLED || !isTerminalStatus(execution.status);

/** The UTC days on which a run consumed a `ki_extraction` unit. */
const getConsumedExtractionDays = (execution: WorkflowExecutionDto | null): string[] =>
  (execution?.stepExecutions ?? [])
    .filter(({ stepId, output }) => BUDGET_STEP_IDS.includes(stepId) && isBudgetAllowed(output))
    .map(({ startedAt }) => dayKey(resolveDailyWindow(new Date(startedAt))));

const isBudgetAllowed = (output: unknown): output is { allowed: true } =>
  typeof output === 'object' && output !== null && 'allowed' in output && output.allowed === true;

const hasBothStepsEnabled = (inputs: unknown): boolean =>
  typeof inputs === 'object' &&
  inputs !== null &&
  'skipFeatures' in inputs &&
  inputs.skipFeatures === false &&
  'skipQueries' in inputs &&
  inputs.skipQueries === false;

const CANCELLATION_FETCH_CONCURRENCY = 10;

/** How long a cancel waits for the source's runs to stop. */
const CANCEL_WAIT_TIMEOUT_MS = 30_000;
const CANCEL_WAIT_POLL_INTERVAL_MS = 1_000;
/**
 * Client that wraps the workflows management API to provide a source-centric
 * interface for running, querying, and canceling KI onboarding workflows.
 *
 * Executions live in the space of the request. Each source's onboarding
 * execution is keyed by a concurrency group derived from its slug and id, so at most
 * one onboarding run is active per source in a space.
 */
export class SignificantEventsKIsOnboardingClient {
  private readonly workflowExecutionService: WorkflowExecutionService<OnboardingWorkflowInputPayload>;
  /**
   * The sub-workflows an onboarding run starts. They are keyed by the source slug and id with `drop`
   * concurrency and keep running for a while after their parent is cancelled, so a new run for
   * the source is dropped at its first sub-workflow until they have stopped.
   */
  private readonly subWorkflowExecutionServices: Array<{
    service: WorkflowExecutionService;
    concurrencyKeyPrefix: string;
  }>;
  private readonly telemetry: EbtTelemetryClient;
  private readonly logger: Logger;
  private readonly getSourcesClient: (request: KibanaRequest) => Promise<SourcesClient>;
  private readonly releaseExtractionQuota?: (args: { date: string }) => Promise<void>;
  /**
   * A cancelled run stays active until it winds down, so every later cancel for the source lists
   * it again. Remembering the runs already released keeps each unit from being given back twice.
   * Per process: another node can still release a run once more, which only allows one extra run.
   */
  private readonly releasedExtractionRunIds = new Set<string>();

  constructor({
    managementApi,
    telemetry,
    logger,
    getSourcesClient,
    releaseExtractionQuota,
  }: {
    managementApi: WorkflowsServerPluginSetup['management'];
    telemetry: EbtTelemetryClient;
    logger: Logger;
    getSourcesClient: (request: KibanaRequest) => Promise<SourcesClient>;
    /** Gives one `ki_extraction` unit of the given UTC day (`YYYY-MM-DD`) back to the daily limit. */
    releaseExtractionQuota?: (args: { date: string }) => Promise<void>;
  }) {
    this.workflowExecutionService = new WorkflowExecutionService({
      managementApi,
      workflowId: SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID,
      workflowSpaceId: GLOBAL_WORKFLOW_SPACE_ID,
    });
    this.subWorkflowExecutionServices = [
      {
        workflowId: SIGNIFICANT_EVENTS_KI_FEATURES_IDENTIFICATION_WORKFLOW_ID,
        concurrencyKeyPrefix: FEATURES_IDENTIFICATION_CONCURRENCY_KEY_PREFIX,
      },
      {
        workflowId: SIGNIFICANT_EVENTS_KI_QUERIES_GENERATION_WORKFLOW_ID,
        concurrencyKeyPrefix: QUERIES_GENERATION_CONCURRENCY_KEY_PREFIX,
      },
      {
        workflowId: SIGNIFICANT_EVENTS_KI_VISUALIZATIONS_GENERATION_WORKFLOW_ID,
        concurrencyKeyPrefix: VISUALIZATIONS_GENERATION_CONCURRENCY_KEY_PREFIX,
      },
    ].map(({ workflowId, concurrencyKeyPrefix }) => ({
      service: new WorkflowExecutionService({
        managementApi,
        workflowId,
        workflowSpaceId: GLOBAL_WORKFLOW_SPACE_ID,
      }),
      concurrencyKeyPrefix,
    }));
    this.telemetry = telemetry;
    this.logger = logger;
    this.getSourcesClient = getSourcesClient;
    this.releaseExtractionQuota = releaseExtractionQuota;
  }

  /**
   * Triggers a new onboarding workflow execution for a source.
   * Fetches the managed workflow definition from the global space and
   * runs it in the space of the request with the provided inputs.
   *
   * @throws If the managed onboarding workflow definition is not found.
   */
  async run({
    inputs,
    request,
  }: {
    inputs: SignificantEventsKIsOnboardingInputs;
    request: KibanaRequest;
  }): Promise<{ executionId: string }> {
    const { source } = await (await this.getSourcesClient(request)).get(inputs.sourceId);
    if (inputs.sourceRevision && inputs.sourceRevision !== source.esql_updated_at) {
      throw new StatusError('Source query changed before onboarding could be scheduled', 409);
    }
    const sourceSlug = source.slug;
    const executionId = await this.workflowExecutionService.execute({
      executionSpaceId: request.spaceId,
      inputs: toWorkflowInputPayload({
        inputs,
        sourceSlug,
        sourceRevision: source.esql_updated_at,
        sourceType: source.type,
      }),
      request,
    });

    trackTelemetryBestEffort({
      logger: this.logger,
      description: 'onboarding scheduled telemetry',
      track: () =>
        this.telemetry.trackOnboardingScheduled(
          {
            source_id: inputs.sourceId,
            workflow_execution_id: executionId,
            execution_id: executionId,
            workflow_id: SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID,
            space_id: request.spaceId,
            skip_features: inputs.features.skip,
            skip_queries: inputs.queries.skip,
          },
          request
        ),
    });

    return { executionId };
  }

  /**
   * Returns the onboarding status for a source by looking up its most recent
   * workflow execution via the concurrency group key.
   *
   * For completed executions a second fetch retrieves the full execution
   * context so output counts can be included in the result.
   */
  async getStatus({
    sourceId,
    sourceSlug,
    queryUpdatedAt,
    request,
  }: {
    sourceId: string;
    sourceSlug?: string;
    /**
     * The source's `esql_updated_at`, set at creation and moved on every query change. Runs that
     * started earlier ran another query.
     */
    queryUpdatedAt?: string;
    request: KibanaRequest;
  }): Promise<KIsOnboardingStatusResult> {
    const slug = await this.resolveSourceSlug({ sourceId, sourceSlug, request });
    const result = await this.workflowExecutionService.getStatus({
      request,
      spaceId: request.spaceId,
      queryParams: {
        concurrencyGroupKey: buildConcurrencyKey({ sourceId, sourceSlug: slug }),
        statuses: EXECUTED_STATUSES,
      },
      ignoreStartedBefore: queryUpdatedAt,
    });

    if (result.status === SignificantEventsWorkflowStatus.Canceled) {
      const cancellation = await this.getCancellation({ executionId: result.executionId, request });
      return cancellation ? { ...result, cancellation } : result;
    }
    if (result.status !== SignificantEventsWorkflowStatus.Completed) {
      return result;
    }

    const output = await this.getOutput({ executionId: result.executionId, request });
    const { features, queries, keepAlive } = parseWorkflowOutput(output ?? {});
    return { ...result, features, queries, keepAlive };
  }

  private async getOutput({
    executionId,
    request,
  }: {
    executionId: string;
    request: KibanaRequest;
  }): Promise<Partial<OnboardingWorkflowOutputContext> | null> {
    const fullExecution = await this.workflowExecutionService.getExecution({
      request,
      id: executionId,
      spaceId: request.spaceId,
      options: { omitStepExecutions: true },
    });
    return fullExecution && readOnboardingOutput(fullExecution);
  }

  private async getCancellation(args: {
    executionId: string;
    request: KibanaRequest;
  }): Promise<SignificantEventsWorkflowCancellation | undefined> {
    try {
      const output = await this.getOutput(args);
      if (!output) {
        this.logger.debug(
          `Onboarding execution ${args.executionId} not found or not readable; omitting cancellation details`
        );
        return undefined;
      }
      const { reason: code, detail } = output;
      return isOnboardingBlockerCode(code)
        ? { code, ...(typeof detail === 'string' && { reason: detail }) }
        : undefined;
    } catch (error) {
      this.logger.debug(
        `Could not read cancellation details for onboarding execution ${args.executionId}: ${error instanceof Error ? error.message : String(error)}`
      );
      return undefined;
    }
  }

  /**
   * Returns a lightweight status summary for many sources in one query, keyed
   * by source id.
   *
   * Collapses all onboarding executions via {@link getRecentExecutions} and
   * filters to the requested slugs in memory (the management API can't filter
   * by a set of concurrency keys). Sources with no execution map to
   * `NotStarted`. Unlike {@link getStatus}, the completed output is omitted.
   */
  async getStatuses({
    sources,
    request,
  }: {
    /**
     * `esql_updated_at`, when set, drops runs that started before the current query.
     */
    sources: Array<{ id: string; slug: string; esql_updated_at?: string }>;
    request: KibanaRequest;
  }): Promise<Record<string, SignificantEventsWorkflowStatusResult>> {
    if (sources.length === 0) {
      return {};
    }

    const statuses: Record<string, SignificantEventsWorkflowStatusResult> = {};
    const sourcesById = new Map<string, { id: string; esql_updated_at?: string }>();

    for (const { id, esql_updated_at: queryUpdatedAt } of sources) {
      sourcesById.set(id, { id, esql_updated_at: queryUpdatedAt });
      statuses[id] = {
        status: SignificantEventsWorkflowStatus.NotStarted,
        executionId: null,
      };
    }

    const executions = await this.getRecentExecutions(request);
    const blockerExecutionIds = new Set<string>();

    for (const execution of executions) {
      if (execution.concurrencyGroupKey === undefined) {
        continue;
      }
      const identity = parseSourceFromConcurrencyKey(execution.concurrencyGroupKey);
      const source = identity === null ? undefined : sourcesById.get(identity.sourceId);
      if (
        source === undefined ||
        (source.esql_updated_at !== undefined && isStartedBefore(execution, source.esql_updated_at))
      ) {
        continue;
      }
      statuses[source.id] = WorkflowExecutionService.toStatusResult({
        execution,
        workflowId: SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID,
      });
      if (
        execution.status === ExecutionStatus.CANCELLED &&
        isOnboardingBlockerCode(execution.cancellationReason)
      ) {
        blockerExecutionIds.add(execution.id);
      }
    }

    const cancelled = Object.entries(statuses).flatMap(([sourceId, status]) =>
      status.status === SignificantEventsWorkflowStatus.Canceled &&
      blockerExecutionIds.has(status.executionId)
        ? [{ sourceId, status }]
        : []
    );
    for (const batch of chunk(cancelled, CANCELLATION_FETCH_CONCURRENCY)) {
      await Promise.all(
        batch.map(async ({ sourceId, status }) => {
          const cancellation = await this.getCancellation({
            executionId: status.executionId,
            request,
          });
          if (cancellation) {
            statuses[sourceId] = { ...status, cancellation };
          }
        })
      );
    }

    return statuses;
  }

  /**
   * Cancels all non-terminal onboarding executions for a source.
   * Newer terminal duplicates do not hide an active execution.
   *
   * @returns The ID of the canceled execution, or `null` if nothing was running.
   */
  async cancel({
    sourceId,
    sourceSlug,
    request,
  }: {
    sourceId: string;
    sourceSlug?: string;
    request: KibanaRequest;
  }): Promise<string | null> {
    const slug = await this.resolveSourceSlug({ sourceId, sourceSlug, request });
    return this.cancelBySource({ sourceId, sourceSlug: slug, request });
  }

  /**
   * Cancels all non-terminal onboarding executions for a source, then the sub-workflow executions
   * they started. Unlike {@link cancel} it needs no catalog lookup, so it also works for sources
   * that were already deleted.
   *
   * Cancelling the parent leaves its running sub-workflow to wind down on its own, which can take
   * a while; cancelling it directly asks it to stop right away.
   */
  async cancelBySource({
    sourceId,
    sourceSlug,
    request,
  }: ISourceRunIdentity & { request: KibanaRequest }): Promise<string | null> {
    const { executions: cancelled, failures } =
      await this.workflowExecutionService.cancelActiveExecutions({
        spaceId: request.spaceId,
        request,
        concurrencyGroupKey: buildConcurrencyKey({ sourceId, sourceSlug }),
      });
    // Before the sub-workflow cancels, and before a cancel failure is thrown: the engine can fail
    // after it marked the run, and a retry no longer lists a run that has since ended cancelled, so
    // the unit would never be released.
    await this.releaseConsumedExtractions({ executions: cancelled, request });
    if (failures.length > 0) {
      // One failure keeps its own type. Several travel together so that a retryable one in front
      // cannot hide a real failure behind it. The message lists them because a log line prints
      // only the message.
      if (failures.length === 1) {
        throw failures[0];
      }
      const causes = failures
        .map((failure) => (failure instanceof Error ? failure.message : String(failure)))
        .join('; ');
      throw new AggregateError(failures, `Failed to cancel several executions: ${causes}`);
    }
    await Promise.all(
      this.subWorkflowExecutionServices.map(({ service, concurrencyKeyPrefix }) =>
        service.cancelActive({
          spaceId: request.spaceId,
          request,
          concurrencyGroupKey: `${concurrencyKeyPrefix}${formatSourceIdentity({
            sourceId,
            sourceSlug,
          })}`,
        })
      )
    );
    return cancelled[0]?.id ?? null;
  }

  /** Remembers a released run, and returns false when it was already released. */
  private markExtractionReleased(executionId: string): boolean {
    if (this.releasedExtractionRunIds.has(executionId)) {
      return false;
    }
    this.releasedExtractionRunIds.add(executionId);
    if (this.releasedExtractionRunIds.size > MAX_REMEMBERED_RELEASED_RUNS) {
      // A set iterates in insertion order, so this drops the oldest run.
      const [oldest] = this.releasedExtractionRunIds;
      this.releasedExtractionRunIds.delete(oldest);
    }
    return true;
  }

  /**
   * Gives back the `ki_extraction` unit of each cancelled run that consumed one, on the day it was
   * consumed. A run consumed one when its budget step was allowed: a denied run, or one cancelled
   * before reaching that step, took nothing. A failed release is logged and not thrown, because the
   * cancel already happened and the cost is a source waiting for the next day's limit.
   */
  private async releaseConsumedExtractions({
    executions,
    request,
  }: {
    executions: WorkflowExecutionListItemDto[];
    request: KibanaRequest;
  }): Promise<void> {
    const { releaseExtractionQuota } = this;
    if (!releaseExtractionQuota) {
      return;
    }
    await Promise.all(
      executions.map(async ({ id }) => {
        let marked = false;
        let released = false;
        try {
          const execution = await this.workflowExecutionService.getExecution({
            request,
            id,
            spaceId: request.spaceId,
            options: { includeOutput: true },
          });
          const days =
            execution && isCancelledOrGoing(execution) ? getConsumedExtractionDays(execution) : [];
          // Checked and marked with no await in between, so two calls cannot both release a run.
          // A run with nothing to release stays unmarked: a repeat cancel may find its step done.
          marked = days.length > 0 && this.markExtractionReleased(id);
          if (!marked) {
            return;
          }
          await Promise.all(
            days.map(async (date) => {
              await releaseExtractionQuota({ date });
              released = true;
            })
          );
        } catch (error) {
          // Only the call that marked the run may unmark it, and only while nothing was given
          // back: an earlier call may have released it, and a retry would then release it twice.
          if (marked && !released) {
            this.releasedExtractionRunIds.delete(id);
          }
          this.logger.warn(
            `Could not release the knowledge indicators extraction unit of cancelled execution ${id}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      })
    );
  }

  /**
   * Waits until no onboarding or sub-workflow execution of the source is running, and returns
   * whether it got there before the timeout. Cancelling asks the sub-workflows to stop, but they
   * wind down on their own and keep holding their `drop` concurrency slot meanwhile, so a run
   * scheduled right after a cancel would have that step skipped.
   */
  async waitForSourceRunsToStop({
    sourceId,
    request,
    timeoutMs = CANCEL_WAIT_TIMEOUT_MS,
    pollIntervalMs = CANCEL_WAIT_POLL_INTERVAL_MS,
  }: {
    sourceId: string;
    request: KibanaRequest;
    timeoutMs?: number;
    pollIntervalMs?: number;
  }): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const executions = await this.getNonTerminalExecutions({ request });
      const stillRunning = executions.some(
        ({ concurrencyGroupKey }) =>
          concurrencyGroupKey !== undefined &&
          parseSourceFromKiConcurrencyKey(concurrencyGroupKey)?.sourceId === sourceId
      );
      if (!stillRunning) {
        return true;
      }
      if (Date.now() >= deadline) {
        return false;
      }
      await delay(pollIntervalMs);
    }
  }

  /**
   * Returns the non-terminal onboarding and sub-workflow executions of the request space. A
   * sub-workflow still running after its onboarding was cancelled counts: it holds the source's
   * concurrency slot, so a new run could not start yet.
   */
  async getNonTerminalExecutions({
    request,
  }: {
    request: KibanaRequest;
  }): Promise<WorkflowExecutionListItemDto[]> {
    const services = [
      this.workflowExecutionService,
      ...this.subWorkflowExecutionServices.map(({ service }) => service),
    ];
    const pages = await Promise.all(
      services.map((service) =>
        service.getExecutions(
          { statuses: [...NonTerminalExecutionStatuses], size: MAX_SOURCES_PER_QUERY },
          request.spaceId,
          request
        )
      )
    );
    return pages.flatMap(({ results }) => results);
  }

  /**
   * Cancels every non-terminal onboarding execution of the request space.
   * Used during teardown of the continuous KI onboarding workflow.
   *
   * @returns The number of executions that were canceled.
   */
  async cancelAllRunning({ request }: { request: KibanaRequest }): Promise<number> {
    const { results } = await this.workflowExecutionService.getExecutions(
      { statuses: [...NonTerminalExecutionStatuses], size: MAX_SOURCES_PER_QUERY },
      request.spaceId,
      request
    );

    if (results.length === 0) {
      return 0;
    }

    await Promise.all(
      results.map((result) =>
        this.workflowExecutionService.cancelExecution({
          id: result.id,
          spaceId: request.spaceId,
          request,
        })
      )
    );

    return results.length;
  }

  /**
   * Returns the latest onboarding execution per source, collapsed by
   * concurrency group key. At most {@link MAX_SOURCES_PER_QUERY} sources
   * are returned (one execution each), sorted by createdAt date descending.
   *
   * We sort by createdAt (not finishedAt) so the most recently *started*
   * execution wins per source: a currently running execution has no
   * finishedAt, and sorting by finishedAt would hide it behind an older
   * completed run, breaking the "already running" classification.
   *
   * Skipped executions are left out, so a duplicate dropped by the concurrency limit neither hides
   * the run that executed nor counts as an onboarding attempt in the eligibility check.
   */
  async getRecentExecutions(request: KibanaRequest): Promise<WorkflowExecutionListItemDto[]> {
    const { results } = await this.workflowExecutionService.getExecutions(
      {
        statuses: EXECUTED_STATUSES,
        size: MAX_SOURCES_PER_QUERY,
        sortField: 'createdAt',
        sortOrder: 'desc',
        collapse: 'concurrencyGroupKey',
      },
      request.spaceId,
      request
    );

    return results;
  }

  /**
   * Returns the newest onboarding execution for one source that actually ran. A `skipped` one was
   * dropped by the concurrency limit while another run held the slot, so it would hide that run.
   */
  async getLatestExecution({
    sourceId,
    sourceSlug,
    request,
  }: ISourceRunIdentity & { request: KibanaRequest }): Promise<
    WorkflowExecutionListItemDto | undefined
  > {
    const { results } = await this.workflowExecutionService.getExecutions(
      {
        concurrencyGroupKey: buildConcurrencyKey({ sourceId, sourceSlug }),
        statuses: EXECUTED_STATUSES,
        size: 1,
        sortField: 'createdAt',
        sortOrder: 'desc',
      },
      request.spaceId,
      request
    );
    return results[0];
  }

  /**
   * Whether an execution ran both onboarding steps. The Sources page bulk actions start runs that
   * only identify features or only generate queries on the same workflow, so a run being the
   * newest of a source does not mean the source was fully onboarded. A run without readable inputs
   * does not count. The execution list leaves the inputs out, hence the single read.
   */
  async isFullOnboardingRun({
    id,
    request,
  }: {
    id: string;
    request: KibanaRequest;
  }): Promise<boolean> {
    const execution = await this.workflowExecutionService.getExecution({
      request,
      id,
      spaceId: request.spaceId,
    });
    return hasBothStepsEnabled(execution?.context?.inputs);
  }

  private async resolveSourceSlug({
    sourceId,
    sourceSlug,
    request,
  }: {
    sourceId: string;
    sourceSlug?: string;
    request: KibanaRequest;
  }): Promise<string> {
    if (sourceSlug !== undefined) {
      return sourceSlug;
    }
    const sourcesClient = await this.getSourcesClient(request);
    const { source } = await sourcesClient.get(sourceId);
    return source.slug;
  }
}
