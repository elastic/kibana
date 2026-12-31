/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getErrorMessage } from '../../errors/get_error_message';
import { DETECTION_GROUNDING_FAILURE } from '../../error_messages';
import type { FallbackReason, TriagerResult } from '../../../../common/detection_triage';
import { isLogsRef } from '../../../../common/detection_triager_answer';
import type { ActivityRecord } from '../../../../common/activity';
import type { TriagerActivityContext } from '../../../../common/triager_replay';
import type { CircuitBreaker } from './circuit_breaker';
import { buildTemplate } from './template';
import type { TriagerBudget, TriagerSettings } from './triager_policy';
import { validateAnswer } from './validate_answer';
import type { ValidationContext } from './validate_answer';
import type {
  AgentRunOutput,
  ToolStepSummary,
  TriageBatch,
  TriageCandidate,
  TriageCase,
  TriagerAgentRunner,
} from './types';

/** What the runner needs, passed in so nothing is module state. */
export interface RunTriagerDeps {
  triagerUnavailableNote?: string;
  /** Reserves a durable daily slot for callers that enforce a budget across ticks. */
  reserveCall?: () => Promise<boolean>;
  triager?: {
    runner: TriagerAgentRunner;
    /** Installs the agent in the space and waits until it is searchable. */
    ensureAgent: (spaceId: string) => Promise<void>;
  };
  settings: TriagerSettings;
  budget: TriagerBudget;
  breaker: CircuitBreaker;
  activity: { record(entry: ActivityRecord, context: TriagerActivityContext): void };
  logger: { error(message: string): void };
  now: () => number;
}

export interface RunTriagerParams {
  spaceId: string;
  /** The batches `planBatches` chose, in order; calls run one after another. */
  batches: TriageBatch[];
  /** The candidates `planBatches` left beyond capacity; each gets the template with reason `budget`. */
  templated: readonly TriageCandidate[];
  /** The case behind each candidate of `batches` and `templated`, by `caseId`. */
  cases: ReadonlyMap<string, TriageCase>;
  /** When the run must be done, in epoch milliseconds; absent means no time limit. */
  deadline?: number;
  /** A caller without a deadline can wait for Agent Builder to finish under its own limits. */
  timeoutPolicy?: 'agent' | 'configured';
}

const ANSWER_ARRAY_KEY = 'answers';

interface RunState {
  readonly results: Map<string, TriagerResult>;
}

const getStopReason = ({
  spaceId,
  deps: { breaker, budget, now },
  deadline,
  timeoutMs,
}: {
  spaceId: string;
  deps: Pick<RunTriagerDeps, 'breaker' | 'budget' | 'now'>;
  deadline?: number;
  timeoutMs: number;
}): FallbackReason | undefined => {
  if (breaker.isOpen({ spaceId, now: now() })) {
    return 'circuit_open';
  }
  const outOfTime = deadline !== undefined && now() + timeoutMs > deadline;
  return outOfTime ? 'budget' : budget.check();
};

/** A run that throws is an error result, so one bad call never ends the run. */
const runSafely = async (run: () => Promise<AgentRunOutput>): Promise<AgentRunOutput> => {
  try {
    return await run();
  } catch (error) {
    return { status: 'error', message: getErrorMessage(error) };
  }
};

const collect = (candidates: readonly TriageCandidate[], { results }: RunState): TriagerResult[] =>
  candidates.flatMap(({ caseId }) => {
    const result = results.get(caseId);
    return result ? [result] : [];
  });

const getAnswerById = (answers: unknown): Map<string, unknown> => {
  const byId = new Map<string, unknown>();
  const list = isRecord(answers) ? answers[ANSWER_ARRAY_KEY] : undefined;
  for (const answer of Array.isArray(list) ? list : []) {
    if (
      isRecord(answer) &&
      typeof answer.detection_id === 'string' &&
      !byId.has(answer.detection_id)
    ) {
      byId.set(answer.detection_id, answer);
    }
  }
  return byId;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Shares log refs across the batch and resolves case-local refs through explicit evidence aliases. */
const getCitations = (
  { triagerCase, candidate }: TriageCase,
  toolSteps: readonly ToolStepSummary[],
  batchSize: number
): Pick<ValidationContext, 'scopedRefs' | 'batchRefs' | 'renames'> => {
  const origins = new Map<string, Set<string | undefined>>();
  for (const { caseId, refs } of toolSteps) {
    for (const ref of refs) {
      const seen = origins.get(ref) ?? new Set();
      seen.add(caseId);
      origins.set(ref, seen);
    }
  }
  const batchRefs = new Set([...origins.keys()].filter(isLogsRef));
  const own = (step: ToolStepSummary) =>
    step.caseId === candidate.caseId || (step.caseId === undefined && batchSize === 1);
  const scopedRefs = new Set(toolSteps.filter(own).flatMap(({ refs }) => refs));
  const renames = new Map<string, string>();
  const ownRefs = new Set(scopedRefs);
  for (const { id, same_as: sameAs } of triagerCase.evidence) {
    if (sameAs === undefined) {
      continue;
    }
    const originalPrefix = `${sameAs.evidence_id}-`;
    for (const step of toolSteps.filter(({ caseId }) => caseId === sameAs.detection_id)) {
      for (const ref of step.refs.filter((candidateRef) =>
        candidateRef.startsWith(originalPrefix)
      )) {
        const renamed = `${id}-${ref.slice(originalPrefix.length)}`;
        scopedRefs.add(renamed);
        // A ref this case's own calls returned is never rewritten, and the first item that
        // repeats an original's ref keeps it.
        if (ownRefs.has(ref) || renames.has(ref) || origins.get(ref)?.size !== 1) {
          continue;
        }
        renames.set(ref, renamed);
      }
    }
  }
  return { scopedRefs, batchRefs, renames };
};

/**
 * Asks the triager for each batch in order, validates its answers, and gives the template to every
 * case it cannot answer, with a typed reason and the template text. A failed call never throws: it
 * ends in a template result. It throws only on a caller bug, a candidate with no case. The results
 * are in the order of the batches, then the templated candidates.
 *
 * The triage step enforces the strategy cap after deciding whether an event opens.
 * A superseded candidate has no result: the caller leaves it untriaged.
 *
 * A custom workflow step may take over this orchestration.
 */
export const runTriager = async (
  { spaceId, batches, templated, cases, deadline, timeoutPolicy }: RunTriagerParams,
  deps: RunTriagerDeps
): Promise<TriagerResult[]> => {
  const { triager, budget, breaker, activity, logger, now } = deps;
  const settings = deps.settings.get(spaceId);
  const ordered = [...batches.flat(), ...templated];
  const missing = ordered.find(({ caseId }) => !cases.has(caseId));
  if (missing) {
    throw new Error(`runTriager has no case for candidate ${missing.caseId}`);
  }

  const state: RunState = { results: new Map() };
  const getCase = (caseId: string): TriageCase => {
    const found = cases.get(caseId);
    if (!found) {
      throw new Error(`runTriager has no case for candidate ${caseId}`);
    }
    return found;
  };

  const useTemplate = (caseId: string, reason: FallbackReason, note?: string): void => {
    const { candidate, triagerCase, baseline } = getCase(caseId);
    const template = buildTemplate({ triagerCase, baseline });
    state.results.set(caseId, { caseId, template, severity: template.severity, reason });
    if (reason === 'budget' || reason === 'daily_cap') {
      activity.record(
        {
          step: 'cap',
          action: reason === 'budget' ? 'triager_call_cap' : 'new_event_cap',
          message: `${caseId} was capped (${reason})`,
          strategy: candidate.strategyId,
          signal_group_hash: candidate.groupHash,
        },
        { caseId, reason }
      );
    }
    activity.record(
      {
        step: 'triager',
        action: 'template_fallback',
        message: `${caseId} got the template (${reason})${note ? `: ${note}` : ''}`,
        strategy: candidate.strategyId,
        signal_group_hash: candidate.groupHash,
      },
      { caseId, reason }
    );
  };

  const templateAll = (candidates: readonly TriageCandidate[], reason: FallbackReason): void =>
    candidates.forEach(({ caseId }) => useTemplate(caseId, reason));

  if (settings.mode === 'template') {
    templateAll(ordered, 'mode');
    return collect(ordered, state);
  }

  if (!triager) {
    batches
      .flat()
      .forEach(({ caseId }) =>
        useTemplate(
          caseId,
          'agent_error',
          deps.triagerUnavailableNote ?? 'Agent Builder is unavailable for triage.'
        )
      );
    templateAll(templated, 'budget');
    return collect(ordered, state);
  }

  const stop = () => getStopReason({ spaceId, deps, deadline, timeoutMs: settings.timeoutMs });
  const timeoutMs =
    timeoutPolicy === 'agent' && deadline === undefined ? undefined : settings.timeoutMs;
  let agentReady = false;
  for (const batch of batches) {
    const stopReason = stop();
    if (stopReason) {
      templateAll(batch, stopReason);
      continue;
    }
    if (!agentReady) {
      try {
        await triager.ensureAgent(spaceId);
        agentReady = true;
      } catch {
        batch.forEach(({ caseId }) =>
          useTemplate(
            caseId,
            'agent_error',
            'Could not prepare the detection triager. Check the Kibana server log.'
          )
        );
        breaker.recordFailure({ spaceId, now: now() });
        continue;
      }
      const reasonAfterInstall = stop();
      if (reasonAfterInstall) {
        templateAll(batch, reasonAfterInstall);
        continue;
      }
    }

    let reserved = true;
    if (deps.reserveCall && budget.remaining() > 0) {
      try {
        reserved = await deps.reserveCall();
      } catch (error) {
        logger.error(`Could not reserve a triager call: ${getErrorMessage(error)}`);
        templateAll(batch, 'agent_error');
        continue;
      }
    }
    if (!reserved || !budget.tryConsume()) {
      templateAll(batch, 'budget');
      continue;
    }
    const batchCases = batch.map(({ caseId }) => getCase(caseId));
    const startedAt = now();
    const output = await runSafely(() => triager.runner.run({ cases: batchCases, timeoutMs }));
    const { instructionsVersion, usage, tools } = output;
    activity.record(
      {
        step: 'triager',
        action: 'call',
        message: `triager call for ${batch.length} cases: ${output.status}`,
        count: batch.length,
        ...(instructionsVersion && {
          notes: [
            `Effective instructions: ${instructionsVersion.effective}`,
            `Shipped instructions: ${instructionsVersion.shipped}`,
          ],
        }),
        ...(usage && {
          cost: {
            model: usage.model ?? 'unknown',
            prompt_tokens: usage.promptTokens,
            cached_tokens: usage.cachedTokens,
            completion_tokens: usage.completionTokens,
          },
        }),
      },
      {
        batch: {
          caseIds: batch.map(({ caseId }) => caseId),
          status: output.status,
          ...(output.status === 'error' &&
            output.groundingFailure && {
              groundingFailure: output.groundingFailure,
            }),
          elapsedMs: Math.max(0, now() - startedAt),
          modelCalls: usage?.modelCalls,
          lastCallInputTokens: usage?.lastCallInputTokens,
          tools,
        },
      }
    );
    if (output.status !== 'completed') {
      // Only a verified plan mismatch is specific to the batch.
      if (output.status !== 'error' || output.groundingFailure !== 'plan_mismatch') {
        breaker.recordFailure({ spaceId, now: now() });
      }
      if (output.status === 'error' && output.groundingFailure) {
        batch.forEach(({ caseId }) =>
          useTemplate(
            caseId,
            'agent_error',
            `${DETECTION_GROUNDING_FAILURE} Check the Kibana server log.`
          )
        );
      } else if (output.status === 'error') {
        logger.error(`Detection triager failed in space [${spaceId}]: ${output.message}`);
        batch.forEach(({ caseId }) =>
          useTemplate(caseId, 'agent_error', 'Check the Kibana server log.')
        );
      } else {
        templateAll(batch, 'timeout');
      }
      continue;
    }
    breaker.recordSuccess(spaceId);

    const answers = getAnswerById(output.answers);
    batch.forEach((candidate, index) => {
      const triageCase = getCase(candidate.caseId);
      const rawAnswer = answers.get(candidate.caseId);
      if (rawAnswer === undefined) {
        useTemplate(candidate.caseId, 'invalid_answer', 'the answer has no entry for the case');
        return;
      }
      const earlier = batch.slice(0, index).map(({ caseId }) => caseId);
      const {
        candidates: eventCandidates,
        closed_event: closedEvent,
        kind,
      } = triageCase.triagerCase;
      const candidateEventIds = new Set((eventCandidates ?? []).map(({ event }) => event.id));
      if (kind === 'new_episode' && closedEvent) {
        candidateEventIds.add(closedEvent.id);
      }
      const validation = validateAnswer({
        answer: rawAnswer,
        context: {
          caseId: candidate.caseId,
          earlierCaseIds: new Set(earlier),
          candidateEventIds,
          evidenceIds: new Set(triageCase.triagerCase.evidence.map(({ id }) => id)),
          ...getCitations(triageCase, output.toolSteps, batch.length),
        },
      });
      if (!validation.valid) {
        useTemplate(candidate.caseId, 'invalid_answer', validation.reason);
        return;
      }
      const { answer } = validation;
      const target = answer.join_event_id;
      if (target !== undefined && state.results.get(target)?.template) {
        useTemplate(
          candidate.caseId,
          'invalid_answer',
          `it joins ${target}, which got the template`
        );
        return;
      }
      if (
        target !== undefined &&
        earlier.includes(target) &&
        state.results
          .get(target)
          ?.answer?.verdicts.some(
            ({ evidence_id: id, verdict }) => id === 'E1' && verdict === 'refutes'
          )
      ) {
        useTemplate(
          candidate.caseId,
          'invalid_answer',
          `it joins ${target}, which refuted its signal`
        );
        return;
      }
      state.results.set(candidate.caseId, {
        caseId: candidate.caseId,
        answer,
        severity: answer.severity,
      });
      activity.record(
        {
          step: 'triager',
          action: 'answered',
          message: `the triager answered ${candidate.caseId}`,
          strategy: candidate.strategyId,
          signal_group_hash: candidate.groupHash,
          triager: {
            case_kind: triageCase.triagerCase.kind,
            instructions_version: instructionsVersion?.effective,
            shipped_instructions_version: instructionsVersion?.shipped,
            answer,
            corrections: validation.corrections,
          },
        },
        { caseId: candidate.caseId }
      );
    });
  }

  templateAll(templated, 'budget');
  return collect(ordered, state);
};
