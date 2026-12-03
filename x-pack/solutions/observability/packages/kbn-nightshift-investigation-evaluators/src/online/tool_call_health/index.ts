/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EvaluatorResult,
  RegisteredEvaluatorDefinition,
  ToolCallEvidence,
} from '@kbn/evals-plugin/server';
import { renderToolCalls, roundEvidenceSchema } from '../../utils/render_round';
import { capExplanation, runJudge } from '../../utils/run_judge';
import { escapeRegExp, type AgentText } from './agent_text';
import { attributeFailures, failureTags, type AttributedFailure } from './attribute_failures';
import {
  detectFailures,
  FAILURE_CAUSES,
  type DetectedFailure,
  type FailureCause,
  type SubjectKind,
} from './failure_causes';
import {
  MAX_SUMMARY_CHARS,
  TOOL_CALL_HEALTH_TOOL_NAME,
  toolCallHealthOutputSchema,
  toolCallHealthPrompt,
  type ToolCallHealthOutput,
} from './prompt';

/**
 * Each argument and result is cut to this many characters (its start and end), enough to see
 * whether a call failed or came back empty. Backtested against the full results on 30 offline
 * investigations: the same calls were flagged, at about half the prompt size.
 */
const MAX_FIELD_CHARS = 2_000;

/** Failures named in the explanation; the tags count every one. */
const MAX_GUIDANCE_NOTES = 2;

type Score = EvaluatorResult['scores'][number];

/** Valid, unique call numbers that exist, in order; numbers in `excluded` are skipped. */
const toCallNumbers = (
  numbers: readonly number[],
  callCount: number,
  excluded: ReadonlySet<number> = new Set()
): number[] =>
  [
    ...new Set(
      numbers.filter(
        (number) =>
          Number.isInteger(number) && number >= 1 && number <= callCount && !excluded.has(number)
      )
    ),
  ].sort((a, b) => a - b);

/** The model's short summary of the most important calls, or the call numbers when it wrote none. */
const explain = (calls: number[], summary: string | undefined, noun: string): string => {
  if (calls.length === 0) {
    return `No ${noun} tool calls.`;
  }
  const text = summary?.trim().slice(0, MAX_SUMMARY_CHARS);
  return capExplanation(text || `calls ${calls.join(', ')}`);
};

const callsScore = (
  name: string,
  noun: string,
  calls: number[],
  summary: string | undefined,
  callCount: number
): Score => ({
  name,
  // Many failures point at the agent or sandbox setup, so the count is the signal; the
  // explanation only summarizes the most important calls.
  score: calls.length,
  // The total makes counts comparable between a round of 10 calls and one of 150.
  label: `${calls.length}/${callCount}`,
  explanation: explain(calls, summary, noun),
});

const KNOWN_CAUSES: ReadonlySet<string> = new Set(FAILURE_CAUSES);

const SUBJECT_KINDS: Partial<Record<FailureCause, SubjectKind>> = {
  unresolved_reference: 'variable',
  command_not_found: 'command',
  missing_path: 'path',
  query_error: 'query_word',
};

const argumentStrings = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(argumentStrings);
};

/**
 * Whether the call's arguments name `name` whole: `/workspace/wiki` is in `/workspace/wiki/a.md`
 * but not in `/workspace/wiki-old`. A variable has to be referenced, as `$VAR` or looked up by
 * name as in `os.getenv("VAR")`, so `VAR` is in `$VAR-v2` but not in `$VAR_V2`, a file called
 * `VAR-backup` or `cat "VAR"`.
 */
const namesInArguments = (
  step: ToolCallEvidence | undefined,
  name: string,
  kind: SubjectKind
): boolean => {
  const word = escapeRegExp(name);
  const whole =
    kind === 'variable'
      ? new RegExp(
          `\\$\\{?${word}(?![A-Za-z0-9_])|(?:getenv|environ|env|ENV)(?:\\.get)?\\s*[([]\\s*(["'])${word}\\1|printenv\\s+(["']?)${word}\\2(?![A-Za-z0-9_])`
        )
      : new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_.-])`);
  return argumentStrings(step?.arguments).some((text) => whole.test(text));
};

/**
 * The model's cause for each failed call the rules didn't explain. A subject the call's arguments
 * don't name is dropped, so a made-up name can't be traced to our text.
 */
const modelFailures = (
  causes: ToolCallHealthOutput['failure_causes'],
  failed: readonly number[],
  explained: ReadonlySet<number>,
  steps: readonly ToolCallEvidence[]
): DetectedFailure[] => {
  const seen = new Set<number>();
  return (causes ?? []).flatMap(({ call, cause, subject }) => {
    if (
      !failed.includes(call) ||
      explained.has(call) ||
      seen.has(call) ||
      !KNOWN_CAUSES.has(cause)
    ) {
      return [];
    }
    seen.add(call);
    const name = subject?.trim().replace(/^\$\{?|\}$/g, '');
    const subjectKind = SUBJECT_KINDS[cause as FailureCause];
    const inCall = name && subjectKind && namesInArguments(steps[call - 1], name, subjectKind);
    return [
      {
        call,
        cause: cause as FailureCause,
        ...(inCall && subjectKind ? { subject: name, subjectKind } : {}),
      },
    ];
  });
};

/** What our own guidance got wrong, or warned about in vain, for the explanation. */
const guidanceNotes = (failures: readonly AttributedFailure[]): string[] => {
  const seen = new Set<string>();
  return failures.flatMap(({ call, subject, source, foundIn, silent }) => {
    if (!subject || seen.has(subject)) return [];
    if (source === 'our_text') {
      seen.add(subject);
      const hidden = silent ? ', hidden by a fallback' : '';
      return [
        `call ${call} used \`${subject}\` from ${foundIn[0]}, which the sandbox lacked${hidden}`,
      ];
    }
    if (source === 'our_warning') {
      seen.add(subject);
      return [`call ${call} tripped on \`${subject}\` despite the warning in ${foundIn[0]}`];
    }
    return [];
  });
};

export const createToolCallHealthJudge = (
  agentText: readonly AgentText[]
): RegisteredEvaluatorDefinition => ({
  name: 'nightshift_tool_call_health',
  version: '1.1.0',
  kind: 'llm',
  direction: 'minimize',
  description:
    'Reference-free: how many tool calls of a nightshift investigation failed and how many returned no data, counting a "successful" response that did not achieve the call\'s purpose. Tags the failed calls with their causes and whether our own guidance led to them.',
  evidenceSchema: roundEvidenceSchema,
  async evaluate({ round, inferenceClient }) {
    if (!inferenceClient) {
      throw new Error('Inference client is required for the nightshift_tool_call_health judge');
    }

    const callCount = round.steps.length;
    if (callCount === 0) {
      return { scores: [], notApplicable: { reason: 'The investigation made no tool calls.' } };
    }
    const { text, omitted } = renderToolCalls(round, { maxFieldChars: MAX_FIELD_CHARS });
    if (omitted > 0) {
      return {
        scores: [],
        notApplicable: {
          reason: `${omitted} of ${callCount} tool calls did not fit the judge's context, so a count of failed or empty calls would miss them.`,
        },
      };
    }

    const output = await runJudge({
      inferenceClient,
      prompt: toolCallHealthPrompt,
      input: { question: round.input.message, toolCalls: text },
      toolName: TOOL_CALL_HEALTH_TOOL_NAME,
      outputSchema: toolCallHealthOutputSchema,
    });

    const failed = toCallNumbers(output.failed_calls, callCount);
    // A call is failed or empty, never both.
    const empty = toCallNumbers(output.empty_calls, callCount, new Set(failed));

    // The rules read exit codes and error bodies; the model explains the failed calls they miss
    // or only found a generic error for. The count stays the model's, while the rules also catch
    // a name a fallback hid. A generic error in a call the model didn't count, such as a `grep`
    // that matched nothing, isn't a failure.
    const detected = detectFailures(round.steps).filter(
      ({ call, cause }) => cause !== 'other_error' || failed.includes(call)
    );
    const explained = new Set(
      detected
        .filter(({ cause, silent }) => cause !== 'other_error' && !silent)
        .map(({ call }) => call)
    );
    const fromModel = modelFailures(output.failure_causes, failed, explained, round.steps);
    const modelCalls = new Set(fromModel.map(({ call }) => call));
    const failures = attributeFailures(
      [
        ...detected.filter(({ call, cause }) => cause !== 'other_error' || !modelCalls.has(call)),
        ...fromModel,
      ],
      round.steps,
      agentText
    );
    const tags = failureTags(failures);
    const notes = guidanceNotes(failures).slice(0, MAX_GUIDANCE_NOTES);

    const failedScore = callsScore(
      'tool_calls_failed',
      'failed',
      failed,
      output.failed_summary,
      callCount
    );

    return {
      scores: [
        {
          ...failedScore,
          ...(notes.length > 0
            ? {
                explanation: capExplanation(
                  `Our guidance: ${notes.join('; ')}. ${failedScore.explanation}`
                ),
              }
            : {}),
          ...(tags.length > 0 ? { metadata: { tags } } : {}),
        },
        callsScore('tool_calls_empty', 'no-data', empty, output.empty_summary, callCount),
      ],
    };
  },
});
