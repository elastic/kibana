/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
import type { SomeDevLog } from '@kbn/some-dev-log';
import {
  API_VERSIONS,
  EVALS_EVALUATE_URL,
  EvaluateResponse,
  type EvaluateRequestBodyInput,
  type Direction,
  type EvaluatorScope,
  type EvaluatorScopeConfig,
  type Model,
  type Transcript,
} from '@kbn/evals-common';
import { getTranscriptTurns } from '@kbn/evals-runner';
import type {
  EvaluationResult,
  Evaluator,
  EvaluatorKind,
  EvaluatorParams,
  Example,
  TaskOutput,
  TurnEvaluationResult,
} from '../types';

export type MapContextFn<TOutput = TaskOutput> = (params: EvaluatorParams<Example, TOutput>) => {
  trace_id: string;
  reference_data?: Record<string, unknown>;
};

const defaultMapContext: MapContextFn = ({ output, expected }) => ({
  trace_id: (output as Record<string, unknown>)?.traceId as string,
  reference_data: expected as Record<string, unknown> | undefined,
});

const VERSIONED_HEADERS = { 'elastic-api-version': API_VERSIONS.internal.v1 };

type EvaluationScore = NonNullable<EvaluateResponse['results'][number]['scores']>[number];

interface ScoreSelector {
  name: string;
  pickScore: (scores?: EvaluationScore[]) => EvaluationScore | undefined;
  describe: string;
}

/** `key` matches the score's `name` in the API response; `evaluatorName` is the name it's reported under. */
export interface SubScore {
  key: string;
  evaluatorName: string;
}

export interface EvaluatorConfig {
  name: string;
  kind: EvaluatorKind;
  /**
   * Whether a higher score is an improvement (`maximize`), a lower score is
   * an improvement (`minimize`), or the score cannot be compared across arms
   * at all (`neutral`).
   */
  direction: Direction;
  version?: string;
  connectorId?: string;
  /** When set, the evaluator is composite: one output evaluator is produced per sub-score. */
  subScores?: SubScore[];
  /**
   * What the evaluator grades in multi-turn examples by default, matching its definition in
   * Kibana: `summed` for trace metrics such as latency, else the final turn.
   */
  defaultScope?: EvaluatorScope;
}

const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Builds the multi-turn subject for a transcript. Turns without a trace can't be read by
 * Kibana, so they are left out. Turn steps are dropped from the transcript copy, since
 * Kibana reads them from the traces.
 */
const toMultiTurnSubject = (
  transcript: Transcript,
  expected: unknown,
  scope: EvaluatorScopeConfig
): EvaluateRequestBodyInput['subject'] | undefined => {
  const { turns: expectedTurns, ...exampleReferenceData } = isRecord(expected) ? expected : {};
  const expectedByTurn = new Map(
    (Array.isArray(expectedTurns) ? expectedTurns : [])
      .filter(isRecord)
      .map(({ id, expected: turnExpected }) => [id, turnExpected])
  );
  const turns = getTranscriptTurns(transcript).flatMap((turn) => {
    const traceIds = turn.trace_ids.filter((traceId) => TRACE_ID_PATTERN.test(traceId));
    if (traceIds.length === 0) return [];
    return [
      {
        turn_id: turn.id,
        conversation_id: turn.conversation_id,
        trace_ids: traceIds.slice(0, 20),
        ...(expectedByTurn.has(turn.id)
          ? { reference_data: { expected: expectedByTurn.get(turn.id) } }
          : {}),
      },
    ];
  });
  if (turns.length === 0) return undefined;
  return {
    mode: 'multi-turn',
    turns,
    ...(Object.keys(exampleReferenceData).length > 0
      ? { reference_data: exampleReferenceData }
      : {}),
    scope,
    transcript: {
      ...transcript,
      conversations: transcript.conversations.map((conversation) => ({
        ...conversation,
        turns: conversation.turns.map(({ steps, ...turn }) => turn),
      })),
    },
  };
};

const getResponseData = (response: unknown): unknown => {
  if (typeof response === 'object' && response !== null && 'data' in response) {
    return (response as { data: unknown }).data;
  }
  return response;
};

export class EvaluatorApiClient {
  constructor(
    private readonly kbnClient: KbnClient,
    private readonly log: SomeDevLog
  ) {}

  async evaluate(body: EvaluateRequestBodyInput): Promise<EvaluateResponse> {
    const response = await this.kbnClient.request({
      path: EVALS_EVALUATE_URL,
      method: 'POST',
      body,
      headers: VERSIONED_HEADERS,
    });
    return EvaluateResponse.parse(getResponseData(response));
  }

  /** Converts configs into {@link Evaluator}s, batching all configs into one API call per trace. */
  toEvaluators(
    configs: EvaluatorConfig[],
    options: { mapContext?: MapContextFn } = {}
  ): Evaluator[] {
    const { mapContext } = options;
    const evaluationsByTrace = new Map<string, Promise<EvaluateResponse>>();

    const evaluateForTrace = (params: EvaluatorParams<Example, TaskOutput>) => {
      const mapped = (mapContext ?? defaultMapContext)(params);
      const traceId = mapped.trace_id;
      const existing = evaluationsByTrace.get(traceId);
      if (existing) {
        return existing;
      }

      const evaluation = this.evaluate({
        subject: {
          mode: 'single-turn',
          traces: [mapped],
        },
        evaluators: configs.map(({ name, version, connectorId }) => ({
          name,
          version,
          connector_id: connectorId,
        })),
      });
      evaluationsByTrace.set(traceId, evaluation);
      return evaluation;
    };

    const evaluationsByTranscript = new WeakMap<
      Transcript,
      Map<string, Promise<EvaluateResponse>>
    >();
    const evaluateForTranscript = (
      transcript: Transcript,
      subject: NonNullable<ReturnType<typeof toMultiTurnSubject>>,
      scope: EvaluatorScopeConfig
    ) => {
      const byScope =
        evaluationsByTranscript.get(transcript) ?? new Map<string, Promise<EvaluateResponse>>();
      evaluationsByTranscript.set(transcript, byScope);
      const key = JSON.stringify(scope);
      const existing = byScope.get(key);
      if (existing) {
        return existing;
      }
      const evaluation = this.evaluate({
        subject,
        evaluators: configs.map(({ name, version, connectorId }) => ({
          name,
          version,
          connector_id: connectorId,
        })),
      });
      byScope.set(key, evaluation);
      return evaluation;
    };

    return configs.flatMap((config) => {
      let resolvedModel: Model | undefined;
      let resolvedVersion = config.version;

      const outputs: ScoreSelector[] = config.subScores
        ? config.subScores.map(({ key, evaluatorName }) => ({
            name: evaluatorName,
            pickScore: (scores) => scores?.find((entry) => entry.name === key),
            describe: `sub-score "${key}"`,
          }))
        : [
            {
              name: config.name,
              pickScore: (scores) => scores?.[0],
              describe: 'score',
            },
          ];

      const toResult = (score: EvaluationScore): EvaluationResult => ({
        score: score.score,
        label: score.label,
        explanation: score.explanation,
        metadata: score.metadata,
      });

      return outputs.map(({ name, pickScore, describe }) => ({
        name,
        kind: config.kind,
        direction: config.direction,
        ...(config.defaultScope ? { defaultScope: config.defaultScope } : {}),
        getModel: () => resolvedModel,
        getVersion: () => resolvedVersion,
        evaluateTranscript: async ({ transcript, expected, scope }) => {
          const subject = toMultiTurnSubject(transcript, expected, scope);
          if (!subject) {
            return {
              result: {
                score: null,
                label: 'unavailable',
                explanation: 'No turn of the transcript has a trace',
              },
            };
          }
          try {
            const response = await evaluateForTranscript(transcript, subject, scope);
            const item = response.results.find((entry) => entry.evaluator.name === config.name);
            if (!item) {
              throw new Error(`No evaluation result returned for "${config.name}"`);
            }
            resolvedModel = item.evaluator.model ?? resolvedModel;
            resolvedVersion = item.evaluator.version;
            if (item.status === 'error') {
              throw new Error(item.error?.message ?? `Evaluator "${config.name}" failed`);
            }
            const score = pickScore(item.scores);
            if (!score) {
              throw new Error(`No ${describe} returned for "${config.name}"`);
            }
            const traceIdsByTurn = new Map(
              getTranscriptTurns(transcript).map(({ id, trace_ids: traceIds }) => [id, traceIds])
            );
            const turnResults = item.turns?.map((turn): TurnEvaluationResult => {
              const turnScore = pickScore(turn.scores);
              return {
                conversationId: turn.conversation_id,
                turnId: turn.turn_id,
                turnIndex: turn.turn_index,
                traceIds: traceIdsByTurn.get(turn.turn_id) ?? [],
                result: turnScore
                  ? toResult(turnScore)
                  : {
                      score: null,
                      label: 'error',
                      explanation: turn.error?.message ?? `No ${describe} for this turn`,
                    },
              };
            });
            return { result: toResult(score), ...(turnResults ? { turnResults } : {}) };
          } catch (error) {
            this.log.error(`Failed to execute evaluator "${config.name}" ${describe}: ${error}`);
            throw error;
          }
        },
        evaluate: async (params) => {
          try {
            const result = await evaluateForTrace(params);
            const item = result.results.find((entry) => entry.evaluator.name === config.name);
            if (!item) {
              throw new Error(`No evaluation result returned for "${config.name}"`);
            }
            resolvedModel = item.evaluator.model ?? resolvedModel;
            resolvedVersion = item.evaluator.version;
            if (item.status === 'error') {
              throw new Error(item.error?.message ?? `Evaluator "${config.name}" failed`);
            }
            const score = pickScore(item.scores);
            if (!score) {
              throw new Error(`No ${describe} returned for "${config.name}"`);
            }
            return {
              score: score.score,
              label: score.label,
              explanation: score.explanation,
              metadata: score.metadata,
            };
          } catch (error) {
            this.log.error(`Failed to execute evaluator "${config.name}" ${describe}: ${error}`);
            throw error;
          }
        },
      }));
    });
  }
}
