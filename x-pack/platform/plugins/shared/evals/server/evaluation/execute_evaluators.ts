/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidTraceId } from '@opentelemetry/api';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { EvaluationSubject, EvaluateResponse, Model } from '@kbn/evals-common';
import type { BoundInferenceClient, InferenceCallbacks } from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { Logger } from '@kbn/logging';
import { z } from '@kbn/zod/v4';
import { mapWithConcurrency } from '@kbn/evals-runner';
import { withEvaluatorNameBaggage } from '../evaluators/evaluator_tracing_context';
import { formatEvidenceSchemaIssues } from '../evaluators/evidence/schema_issues';
import { createTraceAccessor } from '../evaluators/trace_accessor';
import type { EvidenceRound } from '../evaluators/evidence/types';
import type { EvaluatorDefinition, TraceAccessor } from '../evaluators/types';
import { resolveConnectorModel } from '../lib/resolve_connector_model';
import { withEvalsJudgeChildSpan } from '../task_providers/tracing';
import { EvaluationExecutionError } from './evaluation_execution_error';
import { createModelUsageTally, MAX_ERROR_MESSAGE_LENGTH } from './model_usage_tally';
import { executeMultiTurnEvaluators } from './execute_multi_turn';
import { readRoundFromTrace } from './read_round_from_trace';

/** Max evaluators graded in parallel for one trace; bounds concurrent judge-model calls. */
export const EVALUATOR_CONCURRENCY = 4;

export interface ResolvedEvaluator {
  definition: EvaluatorDefinition;
  connectorId?: string;
}

/** A round the caller already holds, graded as is. */
export interface InMemoryEvidence {
  round: EvidenceRound;
  referenceData?: Record<string, unknown>;
}

/**
 * Checks `reference_data` against each evaluator's schema, so a mismatch is refused before any
 * evaluator runs. Evaluators without a schema get it as passed.
 */
const parseReferenceData = (
  evaluators: ResolvedEvaluator[],
  referenceData: Record<string, unknown> | undefined
): Map<EvaluatorDefinition, Record<string, unknown> | undefined> => {
  const parsedByDefinition = new Map<EvaluatorDefinition, Record<string, unknown> | undefined>();
  for (const { definition } of evaluators) {
    if (!definition.referenceDataSchema) {
      parsedByDefinition.set(definition, referenceData);
      continue;
    }

    const parsed = definition.referenceDataSchema.safeParse(referenceData);
    if (!parsed.success) {
      throw new EvaluationExecutionError(
        `Invalid reference_data for evaluator "${definition.name}": ${z.prettifyError(
          parsed.error
        )}`,
        'badRequest'
      );
    }
    parsedByDefinition.set(definition, parsed.data as Record<string, unknown>);
  }
  return parsedByDefinition;
};

interface ExecuteEvaluatorsBaseOptions {
  /** Binds the judge's inference client and resolves its connector's model. */
  request: KibanaRequest;
  evaluators: ResolvedEvaluator[];
  logger: Logger;
  getInferenceStart?: () => Promise<InferenceServerStart>;
}

/** Grades the round reconstructed from a trace, once the trace has finished exporting. */
interface TraceSubjectOptions extends ExecuteEvaluatorsBaseOptions {
  subject: EvaluationSubject;
  /**
   * Identity the trace and log documents are read under. Callers that let the requester
   * choose both the trace and the prompt must pass `asCurrentUser`, because the judge's
   * explanation can quote back whatever it was shown.
   */
  traceReader: ElasticsearchClient;
  evidence?: never;
}

/** Grades in-memory evidence. No trace is read, so evaluators that need one fail. */
interface InMemoryEvidenceOptions extends ExecuteEvaluatorsBaseOptions {
  evidence: InMemoryEvidence;
  subject?: never;
  traceReader?: never;
}

export type ExecuteEvaluatorsOptions = TraceSubjectOptions | InMemoryEvidenceOptions;

export type EvaluateResult = EvaluateResponse['results'][number];

export interface RunEvaluatorParams extends ResolvedEvaluator {
  round: EvidenceRound;
  conversation?: EvidenceRound[];
  traceAccessor?: TraceAccessor;
  referenceData?: Record<string, unknown>;
}

export interface EvaluatorRunner {
  runEvaluator(params: RunEvaluatorParams): Promise<EvaluateResult>;
  describeEvaluator(
    definition: EvaluatorDefinition,
    connectorId?: string
  ): Promise<EvaluateResult['evaluator']>;
}

/**
 * Runs evaluators against evidence, sharing the inference start contract and resolved judge
 * models across every evaluator and turn of one request.
 */
const createEvaluatorRunner = ({
  request,
  logger,
  getInferenceStart,
}: ExecuteEvaluatorsBaseOptions): EvaluatorRunner => {
  let inferenceStartPromise: Promise<InferenceServerStart> | undefined;
  const getInference = (): Promise<InferenceServerStart> | undefined => {
    if (!getInferenceStart) {
      logger.error('Inference start contract is not configured');
      return undefined;
    }
    inferenceStartPromise ??= getInferenceStart();
    return inferenceStartPromise;
  };

  // One client per evaluator run, so its callbacks count only that evaluator's model calls.
  const getInferenceClient = (
    connectorId: string,
    callbacks: InferenceCallbacks
  ): Promise<BoundInferenceClient> | undefined =>
    getInference()?.then((inference) =>
      inference.getClient({ request, bindTo: { connectorId }, callbacks })
    );

  const modelByConnectorId = new Map<string, Promise<Model | undefined>>();
  const getModel = (connectorId: string): Promise<Model | undefined> | undefined => {
    const cachedModel = modelByConnectorId.get(connectorId);
    if (cachedModel) {
      return cachedModel;
    }

    const inferencePromise = getInference();
    if (!inferencePromise) {
      return undefined;
    }

    const model = inferencePromise.then((inference) =>
      resolveConnectorModel({ connectorId, inference, request, logger })
    );
    modelByConnectorId.set(connectorId, model);
    return model;
  };

  const describeEvaluator = async (
    definition: EvaluatorDefinition,
    connectorId?: string
  ): Promise<EvaluateResult['evaluator']> => {
    const base = {
      name: definition.name,
      version: definition.version,
      kind: definition.kind,
      direction: definition.direction,
    };
    if (definition.kind !== 'llm' || !connectorId) {
      return base;
    }
    const model = await getModel(connectorId);
    return model ? { ...base, model } : base;
  };

  const runEvaluator = async ({
    definition,
    connectorId,
    round,
    conversation,
    traceAccessor,
    referenceData,
  }: RunEvaluatorParams): Promise<EvaluateResult> => {
    if (definition.evidenceSchema) {
      const evidenceParsed = definition.evidenceSchema.safeParse(round);
      if (!evidenceParsed.success) {
        return {
          status: 'error',
          evaluator: await describeEvaluator(definition, connectorId),
          error: {
            code: 'evidence_unmet',
            message: `Evaluator evidence requirements not met: ${formatEvidenceSchemaIssues(
              evidenceParsed.error
            )}`,
          },
        };
      }
    }

    const usageTally = createModelUsageTally();
    const withUsage = (result: EvaluateResult) => {
      const usage = usageTally.getUsage();
      return usage ? { ...result, usage } : result;
    };

    try {
      const inferenceClient =
        definition.kind === 'llm' && connectorId
          ? await getInferenceClient(connectorId, usageTally.callbacks)
          : undefined;
      const evaluate = () =>
        definition.evaluate({
          trace: traceAccessor,
          round,
          ...(conversation ? { conversation } : {}),
          referenceData,
          inferenceClient,
          log: logger,
        });
      // Only LLM judges make model calls; naming their span keeps the `chat <model>` rows
      // under each judge identifiable in the trace.
      const result = await withEvaluatorNameBaggage(definition.name, () =>
        definition.kind === 'llm' ? withEvalsJudgeChildSpan(definition.name, evaluate) : evaluate()
      );

      if (result.notApplicable) {
        return withUsage({
          status: 'error',
          evaluator: await describeEvaluator(definition, connectorId),
          error: {
            code: 'not_applicable',
            message: `Evaluator not applicable: ${result.notApplicable.reason}`,
          },
        });
      }

      return withUsage({
        status: 'ok',
        evaluator: await describeEvaluator(definition, connectorId),
        scores: result.scores,
      });
    } catch (error) {
      const errorDetail = error instanceof Error ? (error.stack ?? error.message) : String(error);
      logger.error(`Failed to execute evaluator "${definition.name}": ${errorDetail}`);
      return withUsage({
        status: 'error',
        evaluator: await describeEvaluator(definition, connectorId),
        error: {
          message: (error instanceof Error ? error.message : String(error)).slice(
            0,
            MAX_ERROR_MESSAGE_LENGTH
          ),
        },
      });
    }
  };

  return { runEvaluator, describeEvaluator };
};

export const executeEvaluators = async (
  options: ExecuteEvaluatorsOptions
): Promise<EvaluateResponse['results']> => {
  const { evaluators, logger } = options;

  for (const { definition, connectorId } of evaluators) {
    if (definition.kind === 'llm' && !connectorId) {
      throw new EvaluationExecutionError(
        `connector_id is required for llm evaluator "${definition.name}"`,
        'badRequest'
      );
    }
  }

  if (options.subject?.mode === 'multi-turn' && options.traceReader) {
    return executeMultiTurnEvaluators({
      subject: options.subject,
      evaluators,
      traceReader: options.traceReader,
      logger,
      runner: createEvaluatorRunner(options),
    });
  }

  let referenceData: Record<string, unknown> | undefined;
  // Deferred so every input is validated before a trace is polled, which can take seconds.
  let readRound: () => Promise<{ round: EvidenceRound; traceAccessor?: TraceAccessor }>;
  if (options.evidence) {
    const { round } = options.evidence;
    ({ referenceData } = options.evidence);
    readRound = async () => ({ round });
  } else {
    const { subject, traceReader } = options;
    if (subject.mode === 'multi-turn') {
      throw new EvaluationExecutionError('A multi-turn subject needs a trace reader', 'badRequest');
    }
    const [{ trace_id: traceId, reference_data: traceReferenceData }] = subject.traces;
    if (!isValidTraceId(traceId)) {
      throw new EvaluationExecutionError(
        'Invalid trace_id: must be a 32-character hex string',
        'badRequest'
      );
    }
    referenceData = traceReferenceData;
    const traceAccessor = createTraceAccessor({ traceId, esClient: traceReader });
    const profile = subject.instrumentation?.profile ?? 'elastic-inference';
    readRound = async () => ({
      round: await readRoundFromTrace({ traceAccessor, profile, logger }),
      traceAccessor,
    });
  }

  const parsedReferenceData = parseReferenceData(evaluators, referenceData);

  const { round, traceAccessor } = await readRound();
  const runner = createEvaluatorRunner(options);

  return mapWithConcurrency(
    evaluators,
    ({ definition, connectorId }) =>
      runner.runEvaluator({
        definition,
        connectorId,
        round,
        traceAccessor,
        referenceData: parsedReferenceData.get(definition),
      }),
    { concurrency: EVALUATOR_CONCURRENCY }
  );
};
