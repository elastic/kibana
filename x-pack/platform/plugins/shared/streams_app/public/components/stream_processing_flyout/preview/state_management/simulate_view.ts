/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitPreviewRecord } from '@kbn/streams-plugin/common';
import type { FlattenableSignal } from '../../../../services/unit_preview/flatten_otlp';
import {
  locateDiagnostics,
  type LocatedDiagnostics,
} from '../../../../services/unit_preview/preview_node';
import {
  pairRecords,
  summarizeSteps,
  type RecordPair,
  type StepSummary,
} from '../../../../services/unit_preview/simulate_results';
import {
  isSameSimulateRequest,
  toStepOfKey,
} from '../../../../services/unit_preview/simulate_target';
import {
  PREVIEW_FAILURE_KIND,
  type PreviewFailure,
} from '../../../../services/unit_preview_client/preview_failure';
import {
  SIMULATE_MODE,
  type SimulateMode,
  type SimulateResult,
  type UnitSimulateContext,
} from './unit_simulate_machine';

/** The answer that is on screen, read against the records it is shown with. */
export interface SimulateViewResult extends SimulateResult {
  /** Each sampled record with what the answer says about it, in the order of the sample. */
  pairs: RecordPair[];
  /**
   * What each processor did, by the key it was simulated under. Empty when the steps of the
   * answer cannot be told apart: no counts are better than those of another processor.
   */
  stepsByKey: Record<string, StepSummary>;
}

/** What the flyout shows of `simulate`. */
export interface SimulateView {
  /**
   * The last answer for the records on screen. It is kept while a newer call is waited for, so
   * it is not always the answer of what is asked for now.
   */
  result: SimulateViewResult | undefined;
  /** A call is waited for, or will be made when the typing pauses. */
  isRunning: boolean;
  /**
   * `result` stays from before and nothing newer is on its way: the editor holds something that
   * cannot be simulated, or the call for it failed.
   */
  isKept: boolean;
  /** Why what is asked for now has no answer. */
  failure: PreviewFailure | undefined;
  /**
   * The diagnostics of a failure that says the draft does not compile, split by whether they
   * point into the node or elsewhere in the unit that was sent.
   */
  diagnostics: LocatedDiagnostics | undefined;
  mode: SimulateMode;
  /** The answer that stopped the call for this page: `simulate` is not available. */
  sessionStopped: PreviewFailure | undefined;
}

/** The view before anything was asked for. */
export const NO_SIMULATE_VIEW: SimulateView = {
  result: undefined,
  isRunning: false,
  isKept: false,
  failure: undefined,
  diagnostics: undefined,
  mode: SIMULATE_MODE.list,
  sessionStopped: undefined,
};

// The view is built again whenever the machine changes, mostly with the answer it already
// showed. The table takes new rows for new pairs, so the same answer gives the same pairs.
const viewResults = new WeakMap<
  SimulateResult,
  { sampled: UnitPreviewRecord[]; result: SimulateViewResult }
>();

const buildViewResult = (
  { request, response }: SimulateResult,
  sampled: UnitPreviewRecord[]
): SimulateViewResult => {
  const summaries = summarizeSteps(response, request.target.stepIds);
  const stepsByKey: Record<string, StepSummary> = {};
  for (const key of summaries ? request.keys : []) {
    const step = toStepOfKey(request, key);
    const summary = step === undefined ? undefined : summaries?.[step];
    if (summary) {
      stepsByKey[key] = summary;
    }
  }
  return { request, response, pairs: pairRecords(sampled, response), stepsByKey };
};

const toViewResult = (shown: SimulateResult, sampled: UnitPreviewRecord[]): SimulateViewResult => {
  const cached = viewResults.get(shown);
  if (cached?.sampled === sampled) {
    return cached.result;
  }
  const result = buildViewResult(shown, sampled);
  viewResults.set(shown, { sampled, result });
  return result;
};

/**
 * What to show of the machine for a signal and its sampled records. An answer is only shown with
 * the records it was asked for, and not at all when there is nothing to simulate any more.
 */
export const toSimulateView = ({
  context,
  isRunning,
  signal,
  sampled,
}: {
  context: Pick<UnitSimulateContext, 'wanted' | 'mode' | 'results' | 'failure' | 'sessionStopped'>;
  isRunning: boolean;
  signal: FlattenableSignal | undefined;
  /** The records on screen, as `sample` returned them. */
  sampled: UnitPreviewRecord[] | undefined;
}): SimulateView => {
  const { wanted, mode, failure, sessionStopped } = context;
  const shown = signal ? context.results[signal]?.shown : undefined;
  const result =
    wanted && shown && sampled && shown.request.sampled === sampled
      ? toViewResult(shown, sampled)
      : undefined;
  const isCurrent =
    result !== undefined &&
    wanted !== undefined &&
    (result.request === wanted || isSameSimulateRequest(result.request, wanted));
  return {
    result,
    isRunning,
    isKept: result !== undefined && !isRunning && (mode === SIMULATE_MODE.hold || !isCurrent),
    failure,
    diagnostics:
      failure?.kind === PREVIEW_FAILURE_KIND.rejectedDraft && wanted
        ? locateDiagnostics(failure.diagnostics, wanted.target)
        : undefined,
    mode,
    sessionStopped,
  };
};
