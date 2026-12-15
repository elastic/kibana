/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidTraceId } from '@opentelemetry/api';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  EvaluateResponse,
  EvaluatorScope,
  MultiTurnEvaluationSubject,
  Transcript,
  TranscriptTurn,
} from '@kbn/evals-common';
import {
  combineTurnValues,
  deriveScoreName,
  mapWithConcurrency,
  resolveExpected,
  resolveScopeConfig,
  selectTurns,
  type ResolvedScopeConfig,
  type TurnValueCombine,
} from '@kbn/evals-runner';
import type { Logger } from '@kbn/logging';
import { z } from '@kbn/zod/v4';
import type { EvidenceRound } from '../evaluators/evidence/types';
import { createTraceAccessor } from '../evaluators/trace_accessor';
import type { TraceAccessor } from '../evaluators/types';
import { EvaluationExecutionError } from './evaluation_execution_error';
import type { EvaluateResult, EvaluatorRunner, ResolvedEvaluator } from './execute_evaluators';
import { readRoundFromTrace } from './read_round_from_trace';

/** Max evaluators graded in parallel; each may grade several turns. */
const EVALUATOR_CONCURRENCY = 4;
/** Max turns one evaluator grades in parallel. */
const TURN_CONCURRENCY = 2;

type ResultScore = NonNullable<EvaluateResult['scores']>[number];
type ResultTurn = NonNullable<EvaluateResult['turns']>[number];
type ResultUsage = NonNullable<EvaluateResult['usage']>;

interface TurnEvidence {
  round: EvidenceRound;
  /** One part per trace of the turn; a turn resumed after a prompt has several. */
  parts: Array<{ round: EvidenceRound; traceAccessor: TraceAccessor }>;
  traceAccessor: TraceAccessor;
}

const EMPTY_ROUND: EvidenceRound = { input: { message: '' }, steps: [], response: { message: '' } };

/** The question comes from the turn's first trace and the reply from its last. */
export const mergeRounds = (rounds: EvidenceRound[]): EvidenceRound => ({
  input: rounds.find(({ input }) => input.message.trim())?.input ?? EMPTY_ROUND.input,
  steps: rounds.flatMap(({ steps }) => steps),
  response:
    [...rounds].reverse().find(({ response }) => response.message.trim())?.response ??
    EMPTY_ROUND.response,
});

const mergeUsage = (usages: Array<ResultUsage | undefined>): ResultUsage | undefined => {
  const present = usages.filter((usage): usage is ResultUsage => Boolean(usage));
  if (present.length === 0) return undefined;
  const sum = (pick: (usage: ResultUsage) => number | undefined) =>
    present.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
  return {
    input_tokens: sum(({ input_tokens: value }) => value),
    output_tokens: sum(({ output_tokens: value }) => value),
    llm_calls: sum(({ llm_calls: value }) => value),
    llm_calls_without_usage: sum(({ llm_calls_without_usage: value }) => value),
    calls: present.flatMap(({ calls }) => calls),
  };
};

/** The subject's turns as a transcript, so the shared scope rules can select from it. */
export const toTranscript = (subject: MultiTurnEvaluationSubject): Transcript => {
  const statusById = new Map(
    (subject.transcript?.conversations ?? []).flatMap(({ turns }) =>
      turns.map(({ id, status }) => [id, status] as const)
    )
  );
  const conversations: Transcript['conversations'] = [];
  subject.turns.forEach(
    ({ turn_id: id, conversation_id: conversationId, trace_ids: traceIds }, index) => {
      let conversation = conversations.at(-1);
      if (conversation?.id !== conversationId) {
        conversation = { id: conversationId, turns: [] };
        conversations.push(conversation);
      }
      const turn: TranscriptTurn = {
        id,
        index,
        conversation_id: conversationId,
        message: '',
        trace_ids: traceIds,
        status: statusById.get(id) ?? 'completed',
      };
      conversation.turns.push(turn);
    }
  );
  const failure = subject.transcript?.failure;
  return { conversations, ...(failure ? { failure } : {}) };
};

/**
 * Builds what an evaluator reads from `reference_data` for a scope: the example's reference
 * data with `expected` set to the answer for that scope and turn, using the same rules as the
 * executor.
 */
const createReferenceDataResolver = (subject: MultiTurnEvaluationSubject) => {
  const { expected: _exampleExpected, ...exampleReferenceData } = subject.reference_data ?? {};
  const turnReferenceData = new Map(
    subject.turns.map(({ turn_id: id, reference_data: referenceData }) => [id, referenceData ?? {}])
  );
  const exampleOutput = {
    ...(subject.reference_data ?? {}),
    turns: subject.turns
      .filter(({ reference_data: referenceData }) => referenceData && 'expected' in referenceData)
      .map(({ turn_id: id, reference_data: referenceData }) => ({
        id,
        expected: referenceData?.expected,
      })),
  };

  return (scope: EvaluatorScope, turnId?: string): Record<string, unknown> => {
    const { expected: _turnExpected, ...turnData } =
      (turnId !== undefined ? turnReferenceData.get(turnId) : undefined) ?? {};
    const expected = resolveExpected({ output: exampleOutput, scope, turnId });
    return {
      ...exampleReferenceData,
      ...turnData,
      ...(expected !== null && expected !== undefined ? { expected } : {}),
    };
  };
};

const COMBINE_DESCRIPTIONS: Record<TurnValueCombine, string> = {
  sum: 'Sum',
  mean: 'Average',
  min: 'Lowest',
};

const combineTurnScores = (
  turns: ResultTurn[],
  method: TurnValueCombine,
  scopeMetadata: Record<string, unknown>
): ResultScore[] => {
  const template = turns.find(({ scores }) => scores?.length)?.scores ?? [];
  return template.map(({ name, direction }) => {
    const values = turns.map(
      ({ scores }) => scores?.find((score) => score.name === name)?.score ?? null
    );
    const score = combineTurnValues(values, method);
    const scored = values.filter((value) => typeof value === 'number').length;
    return {
      name,
      score,
      ...(score === null ? { label: scored > 0 ? 'incomplete' : 'unavailable' } : {}),
      explanation: `${COMBINE_DESCRIPTIONS[method]} of ${scored} of ${turns.length} turn scores`,
      metadata: {
        scope: scopeMetadata,
        turns: turns.map(({ turn_id: turnId, scores }) => ({
          turn_id: turnId,
          score: scores?.find((entry) => entry.name === name)?.score ?? null,
        })),
      },
      ...(direction ? { direction } : {}),
    };
  });
};

/** Adds up the scores of the traces of one turn, by score name. */
const sumParts = (results: EvaluateResult[]): EvaluateResult => {
  const failed = results.find(({ status }) => status === 'error');
  if (failed) return failed;
  const [first] = results;
  const usage = mergeUsage(results.map((result) => result.usage));
  return {
    ...first,
    ...(usage ? { usage } : {}),
    scores: (first.scores ?? []).map((score) => {
      const values = results.map(
        ({ scores }) => scores?.find((entry) => entry.name === score.name)?.score ?? null
      );
      const total = combineTurnValues(values, 'sum');
      return total === null
        ? { ...score, score: null, label: 'unavailable' }
        : { ...score, score: total };
    }),
  };
};

/**
 * Grades a multi-turn subject. Each evaluator grades at the request's scope, or its own
 * default: the final turn, every turn summed, each turn combined, or the whole conversation.
 * The scope and the name its scores are stored under come back with each result, and turn
 * results come back for the per-turn scopes, so clients write the same documents the
 * executor writes.
 */
export const executeMultiTurnEvaluators = async ({
  subject,
  evaluators,
  traceReader,
  logger,
  runner,
}: {
  subject: MultiTurnEvaluationSubject;
  evaluators: ResolvedEvaluator[];
  traceReader: ElasticsearchClient;
  logger: Logger;
  runner: EvaluatorRunner;
}): Promise<EvaluateResponse['results']> => {
  for (const { trace_ids: traceIds } of subject.turns) {
    if (!traceIds.every((traceId) => isValidTraceId(traceId))) {
      throw new EvaluationExecutionError(
        'Invalid trace_id: must be a 32-character hex string',
        'badRequest'
      );
    }
  }

  const profile = subject.instrumentation?.profile ?? 'elastic-inference';
  const transcript = toTranscript(subject);
  const subjectTurnById = new Map(subject.turns.map((turn) => [turn.turn_id, turn]));
  const resolveReferenceData = createReferenceDataResolver(subject);

  const roundsByTrace = new Map<
    string,
    Promise<{ round: EvidenceRound; traceAccessor: TraceAccessor }>
  >();
  const readTrace = (traceId: string) => {
    let read = roundsByTrace.get(traceId);
    if (!read) {
      const traceAccessor = createTraceAccessor({ traceId, esClient: traceReader });
      read = readRoundFromTrace({ traceAccessor, profile, logger }).then((round) => ({
        round,
        traceAccessor,
      }));
      roundsByTrace.set(traceId, read);
    }
    return read;
  };
  const readTurn = async (turnId: string): Promise<TurnEvidence> => {
    const turn = subjectTurnById.get(turnId);
    if (!turn) {
      throw new EvaluationExecutionError(`Turn "${turnId}" is not in the subject`, 'badRequest');
    }
    const parts = await Promise.all(turn.trace_ids.map(readTrace));
    return {
      round: mergeRounds(parts.map(({ round }) => round)),
      parts,
      traceAccessor: parts[parts.length - 1].traceAccessor,
    };
  };
  /** Earlier turns that can't be read are shown empty rather than failing the grade. */
  const readConversation = (turnIds: string[]) =>
    Promise.all(
      turnIds.map((id) =>
        readTurn(id).then(
          ({ round }) => round,
          () => EMPTY_ROUND
        )
      )
    );

  const allTurnIds = subject.turns.map(({ turn_id: id }) => id);

  const runWithReferenceData = async (
    evaluator: ResolvedEvaluator,
    params: { round: EvidenceRound; traceAccessor: TraceAccessor; conversation: EvidenceRound[] },
    referenceData: Record<string, unknown>
  ): Promise<EvaluateResult> => {
    const { definition, connectorId } = evaluator;
    const parsed = definition.referenceDataSchema?.safeParse(referenceData);
    if (parsed && !parsed.success) {
      return {
        status: 'error',
        evaluator: await runner.describeEvaluator(definition, connectorId),
        error: {
          code: 'reference_data_invalid',
          message: `Invalid reference_data for evaluator "${definition.name}": ${z.prettifyError(
            parsed.error
          )}`,
        },
      };
    }
    return runner.runEvaluator({
      ...evaluator,
      ...params,
      referenceData: parsed ? (parsed.data as Record<string, unknown>) : referenceData,
    });
  };

  const gradeTurn = async (
    evaluator: ResolvedEvaluator,
    turn: TranscriptTurn,
    config: ResolvedScopeConfig
  ): Promise<EvaluateResult> => {
    let evidence: TurnEvidence;
    try {
      evidence = await readTurn(turn.id);
    } catch (error) {
      if (!(error instanceof EvaluationExecutionError) || error.responseType !== 'notFound') {
        throw error;
      }
      return {
        status: 'error',
        evaluator: await runner.describeEvaluator(evaluator.definition, evaluator.connectorId),
        error: { code: 'trace_not_ready', message: error.message },
      };
    }
    const conversation = await readConversation(allTurnIds.slice(0, turn.index + 1));
    const referenceData = resolveReferenceData(config.scope, turn.id);
    // Trace metrics measure one trace at a time, so a turn spanning several adds them up.
    if (evaluator.definition.defaultScope === 'summed' && evidence.parts.length > 1) {
      return sumParts(
        await Promise.all(
          evidence.parts.map(({ round, traceAccessor }) =>
            runWithReferenceData(evaluator, { round, traceAccessor, conversation }, referenceData)
          )
        )
      );
    }
    return runWithReferenceData(
      evaluator,
      { round: evidence.round, traceAccessor: evidence.traceAccessor, conversation },
      referenceData
    );
  };

  const gradeEvaluator = async (evaluator: ResolvedEvaluator): Promise<EvaluateResult> => {
    const { definition } = evaluator;
    const config = resolveScopeConfig({
      defaultScope: definition.defaultScope,
      override: subject.scope,
    });
    const method: TurnValueCombine = config.scope === 'summed' ? 'sum' : config.combine;
    const scope = {
      scope: config.scope,
      ...(config.scope === 'summed' || config.scope === 'turn' ? { combine: method } : {}),
      ...(config.turnIds ? { turn_ids: config.turnIds } : {}),
      name: deriveScoreName({
        evaluatorName: definition.name,
        defaultScope: definition.defaultScope,
        config,
      }),
    };

    let turns: TranscriptTurn[];
    try {
      turns = selectTurns(transcript, config);
    } catch (error) {
      throw new EvaluationExecutionError((error as Error).message, 'badRequest');
    }

    // A failed run has no final turn or complete conversation to grade.
    if (turns.length === 0) {
      const { failure } = transcript;
      return {
        status: 'error',
        evaluator: await runner.describeEvaluator(definition, evaluator.connectorId),
        error: {
          code: 'evidence_unmet',
          message: failure
            ? `The run failed during ${failure.phase} before its final turn completed`
            : 'The run did not complete its final turn',
        },
        scope,
      };
    }

    if (config.scope === 'conversation') {
      const evidence = await readTurn(allTurnIds[allTurnIds.length - 1]);
      const result = await runWithReferenceData(
        evaluator,
        {
          round: evidence.round,
          traceAccessor: evidence.traceAccessor,
          conversation: await readConversation(allTurnIds),
        },
        resolveReferenceData('conversation')
      );
      return { ...result, scope };
    }

    if (config.scope === 'final_turn') {
      return { ...(await gradeTurn(evaluator, turns[0], config)), scope };
    }

    const turnResults = await mapWithConcurrency(
      turns,
      async (turn): Promise<{ turn: ResultTurn; result: EvaluateResult }> => {
        const result = await gradeTurn(evaluator, turn, config);
        return {
          result,
          turn: {
            turn_id: turn.id,
            conversation_id: turn.conversation_id,
            turn_index: turn.index,
            status: result.status,
            ...(result.scores ? { scores: result.scores } : {}),
            ...(result.error ? { error: result.error } : {}),
          },
        };
      },
      { concurrency: TURN_CONCURRENCY }
    );

    const resultTurns = turnResults.map(({ turn }) => turn);
    const succeeded = turnResults.find(({ result }) => result.status === 'ok');
    const usage = mergeUsage(turnResults.map(({ result }) => result.usage));
    const [first] = turnResults;
    return {
      status: succeeded ? 'ok' : 'error',
      evaluator: (succeeded ?? first).result.evaluator,
      ...(succeeded
        ? { scores: combineTurnScores(resultTurns, method, { ...scope }) }
        : { error: first.result.error }),
      ...(usage ? { usage } : {}),
      scope,
      turns: resultTurns,
    };
  };

  return mapWithConcurrency(evaluators, gradeEvaluator, { concurrency: EVALUATOR_CONCURRENCY });
};
