/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UnitPreviewOtlpItem,
  UnitPreviewRecordStepResult,
  UnitPreviewSimulateProblem,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
  UnitPreviewSimulatedRecord,
  UnitPreviewStepResult,
} from '@kbn/streams-plugin/common';
import { cloneDeep } from 'lodash';
import { PIPELINE_ENTRY, readEntryIds, readRoutes } from '../unit_pipeline';

// What the fixture client answers to `simulate`. The answer is built from the request, as the
// service builds it: one step per processor of the node that is asked for, one result per record
// that is sent, and the output after the step `output_at` names. So a story or a test that sends
// another list of processors, or selects one, gets the answer that belongs to it.
//
// Every step adds one attribute to a record. The first step also overwrites the record's first
// attribute, or removes it in the `removedField` scenario, so that a record has an added, a
// changed and a removed field to show.

/**
 * What the fixture client answers to `simulate`.
 * - `changed`: every step changes every record.
 * - `skipped`: the first step is skipped for some records and leaves others unchanged.
 * - `stepFailed`: the first step fails on some records, which continue.
 * - `batchDropped`: the first step fails on some records and their batch is dropped.
 * - `dropped`: the first step drops some records.
 * - `removedField`: the first step removes a field.
 * - `firstVersion`: `stepFailed` as the first version of the service answers it, without the
 *   operation and the processor of a problem.
 * - `truncated`: the answer reached its size limit, so the later records have no output.
 * - `outputTooLarge`: the first step makes some records too large to keep. They have no output,
 *   and it is not known what the steps did with them.
 * - `noOutput`: `changed` as a service that does not give the output yet answers it: no record
 *   has an output, no step has fields, and nothing was cut.
 * - `rejectedDraft`: the draft does not compile, with a diagnostic on the node's first processor.
 * - `busy`: a 429 on the first call, then `changed`. `alwaysBusy`: a 429 on every call.
 * - `slow`: `changed`, after a delay.
 * - The others are the errors of the route, one per status.
 */
export type SimulateFixtureScenario =
  | 'changed'
  | 'skipped'
  | 'stepFailed'
  | 'batchDropped'
  | 'dropped'
  | 'removedField'
  | 'firstVersion'
  | 'truncated'
  | 'outputTooLarge'
  | 'noOutput'
  | 'rejectedDraft'
  | 'refused'
  | 'tooLarge'
  | 'busy'
  | 'alwaysBusy'
  | 'notAvailable'
  | 'failed'
  | 'slow';

export const SIMULATE_FAILED_PREFIX = 'Failed to simulate the pipeline preview';

/** The value the first step of the fixture writes over a record's first attribute. */
export const FIXTURE_REDACTED_VALUE = 'REDACTED';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstObject = (value: unknown): Record<string, unknown> | undefined =>
  Array.isArray(value) && isObject(value[0]) ? value[0] : undefined;

/** The ids of the processors of the node, as the draft lists them. */
export const readNodeProcessorIds = ({
  unit,
  node,
}: Pick<UnitPreviewSimulateRequest, 'unit' | 'node'>): string[] => {
  const pipeline = unit.pipelines.find(({ id }) => id === node.pipeline);
  if (!pipeline) {
    return [];
  }
  return node.route === undefined
    ? readEntryIds(pipeline.config, PIPELINE_ENTRY.processors)
    : [...(readRoutes(pipeline.config)[node.route]?.processors ?? [])];
};

/** The log record or the span of an item, which is where the steps of the fixture write. */
const readInnerItem = (
  otlp: UnitPreviewOtlpItem,
  isSpan: boolean
): Record<string, unknown> | undefined => {
  if (isSpan) {
    return firstObject(firstObject(firstObject(otlp.resourceSpans)?.scopeSpans)?.spans);
  }
  return firstObject(firstObject(firstObject(otlp.resourceLogs)?.scopeLogs)?.logRecords);
};

const readAttributes = (item: Record<string, unknown>): Array<Record<string, unknown>> =>
  Array.isArray(item.attributes) ? item.attributes.filter(isObject) : [];

const attributePath = (isSpan: boolean, key: string): string =>
  `${isSpan ? 'span' : 'log'}.attributes["${key}"]`;

const stepAttributeKey = (step: number): string => `preview.step_${step + 1}`;

/** What one step of the fixture does to a record that it changes. */
const applyStep = (
  item: Record<string, unknown>,
  step: number,
  processorId: string,
  removesField: boolean
): void => {
  const attributes = readAttributes(item);
  const [first, ...rest] = attributes;
  const kept =
    step !== 0 || !first
      ? attributes
      : removesField
        ? rest
        : [{ ...first, value: { stringValue: FIXTURE_REDACTED_VALUE } }, ...rest];
  item.attributes = [...kept, { key: stepAttributeKey(step), value: { stringValue: processorId } }];
};

/** The paths one step of the fixture reports as added or changed. */
const stepFields = (
  sample: UnitPreviewOtlpItem | undefined,
  isSpan: boolean,
  step: number,
  removesField: boolean
): string[] => {
  const inner = sample ? readInnerItem(sample, isSpan) : undefined;
  const firstKey = inner ? readAttributes(inner)[0]?.key : undefined;
  return [
    ...(step === 0 && !removesField && typeof firstKey === 'string'
      ? [attributePath(isSpan, firstKey)]
      : []),
    attributePath(isSpan, stepAttributeKey(step)),
  ];
};

type ProblemTemplate = Omit<UnitPreviewSimulateProblem, 'count' | 'step'>;

const PARSE_PROBLEM: ProblemTemplate = {
  operation: 0,
  effect: 'continued',
  message: 'ParseJSON(log.body): invalid character "G" looking for beginning of value',
};

const CONVERT_PROBLEM: ProblemTemplate = {
  operation: 1,
  effect: 'continued',
  message: 'Int(log.attributes["duration_ms"]): cannot convert "12.5" to an integer',
};

const BATCH_PROBLEM: ProblemTemplate = {
  operation: 0,
  effect: 'batch_dropped',
  message: 'ParseJSON(log.body): unexpected end of JSON input',
};

interface StepOutcome {
  result: UnitPreviewStepResult;
  problem?: ProblemTemplate;
}

const CHANGED: StepOutcome = { result: 'changed' };

/** What a step does with a record that reaches it. Only the first step differs by scenario. */
const outcomeOf = (
  scenario: SimulateFixtureScenario,
  recordIndex: number,
  step: number
): StepOutcome => {
  if (step !== 0) {
    return CHANGED;
  }
  switch (scenario) {
    case 'skipped':
      return recordIndex % 3 === 0
        ? { result: 'skipped' }
        : recordIndex % 3 === 1
          ? { result: 'unchanged' }
          : CHANGED;
    case 'stepFailed':
    case 'firstVersion':
      return recordIndex % 4 === 1
        ? { result: 'failed', problem: recordIndex % 8 === 1 ? PARSE_PROBLEM : CONVERT_PROBLEM }
        : CHANGED;
    case 'batchDropped':
      return recordIndex % 5 === 2 ? { result: 'failed', problem: BATCH_PROBLEM } : CHANGED;
    case 'dropped':
      return recordIndex % 3 === 0 ? { result: 'dropped' } : CHANGED;
    case 'outputTooLarge':
      return recordIndex % 4 === 2 ? { result: 'too_large' } : CHANGED;
    default:
      return CHANGED;
  }
};

/** Whether the record goes no further than the step that had this outcome. */
const stopsRecord = ({ result, problem }: StepOutcome): boolean =>
  result === 'dropped' || problem?.effect === 'batch_dropped';

/**
 * The answer of the service for a request, in a scenario that answers. The steps are the
 * processors of the node in the draft that was sent, by position.
 */
export const createSimulateFixtureResponse = (
  scenario: SimulateFixtureScenario,
  request: UnitPreviewSimulateRequest
): UnitPreviewSimulateResponse => {
  const processorIds = readNodeProcessorIds(request);
  const isSpan = request.signal === 'traces';
  const removesField = scenario === 'removedField';
  const reportsOrigin = scenario !== 'firstVersion';
  // The step whose output is returned: the one that is asked for, or the last one.
  const outputStep = Math.min(
    request.output_at?.step ?? processorIds.length - 1,
    processorIds.length - 1
  );
  const hasOutput = scenario !== 'noOutput';
  const cutFrom =
    scenario === 'truncated' ? Math.ceil(request.records.length / 2) : hasOutput ? Infinity : 0;

  const problems: UnitPreviewSimulateProblem[] = [];
  const problemIndexes = new Map<ProblemTemplate, number>();
  const countProblem = (template: ProblemTemplate, step: number): number => {
    const known = problemIndexes.get(template);
    if (known !== undefined) {
      problems[known].count++;
      return known;
    }
    const { operation, ...rest } = template;
    problemIndexes.set(template, problems.length);
    problems.push({
      step,
      ...(reportsOrigin ? { processor: processorIds[step], operation } : {}),
      ...rest,
      count: 1,
    });
    return problems.length - 1;
  };

  const records = request.records.map(({ id, otlp }, recordIndex): UnitPreviewSimulatedRecord => {
    const output = cloneDeep(otlp);
    const inner = readInnerItem(output, isSpan);
    const steps: UnitPreviewRecordStepResult[] = [];
    let stoppedAt: number | undefined;
    let isTooLarge = false;

    processorIds.forEach((processorId, step) => {
      if (stoppedAt !== undefined) {
        steps.push({ result: 'not_run' });
        return;
      }
      // The steps after one whose output was too large to keep have no input to compare with.
      if (isTooLarge) {
        steps.push({ result: 'too_large' });
        return;
      }
      const outcome = outcomeOf(scenario, recordIndex, step);
      steps.push({
        result: outcome.result,
        ...(outcome.problem ? { problems: [countProblem(outcome.problem, step)] } : {}),
      });
      if (outcome.result === 'too_large') {
        isTooLarge = true;
      } else if (stopsRecord(outcome)) {
        stoppedAt = step;
      } else if (outcome.result === 'changed' && inner && step <= outputStep) {
        applyStep(inner, step, processorId, removesField);
      }
    });

    if (recordIndex >= cutFrom || isTooLarge) {
      return { id, steps };
    }
    return {
      id,
      steps,
      output: stoppedAt !== undefined && stoppedAt <= outputStep ? [] : [output],
    };
  });

  const steps = processorIds.map((processor, index) => ({
    index,
    processor,
    fields: hasOutput ? stepFields(request.records[0]?.otlp, isSpan, index, removesField) : [],
  }));

  return {
    problems,
    steps,
    detected_fields: [...new Set(steps.slice(0, outputStep + 1).flatMap(({ fields }) => fields))],
    records,
    // Also when the output of one record was too large, as the service answers.
    truncated: hasOutput && records.some(({ output }) => output === undefined),
  };
};

/** Where the `rejectedDraft` scenario points: the node's first processor in the draft as sent. */
export const rejectedDraftPath = (request: UnitPreviewSimulateRequest): string => {
  const [firstId] = readNodeProcessorIds(request);
  const index = (request.unit.processors ?? []).findIndex(({ id }) => id === firstId);
  return `/processors/${Math.max(index, 0)}/config/0`;
};
