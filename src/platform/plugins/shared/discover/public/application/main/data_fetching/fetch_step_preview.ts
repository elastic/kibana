/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TimeRange } from '@kbn/es-query';
import {
  getStepColumnChanges,
  getStepPreviewQuery,
  type StepPreviewRequest,
} from '@kbn/esql-browser';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { appendLimitToQuery, type QueryStep } from '@kbn/esql-utils';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import type { BehaviorSubject } from 'rxjs';
import type { DiscoverServices } from '../../../build_services';
import type { ScopedProfilesManager } from '../../../context_awareness';
import type { RecordsFetchResponse } from '../../types';
import { createEsqlSource } from './create_esql_source';
import { fetchEsql } from './fetch_esql';

/** What a step runs with besides its query, the same as the results of the tab. */
export interface StepPreviewContext {
  timeRange?: TimeRange;
  timeRangeAbsolute?: TimeRange;
  esqlVariables?: ESQLControlVariable[];
  esqlApproximation: boolean;
}

/** The step preview of a tab. It only lives in memory, so it is not in the URL or a saved session. */
export interface StepPreviewState {
  request: StepPreviewRequest;
  context: StepPreviewContext;
  isLoading: boolean;
  abortController: AbortController;
  result?: Pick<RecordsFetchResponse, 'records' | 'dataSource'> & {
    /** The columns the step adds, when they are known. */
    addedColumns: string[];
  };
  error?: Error;
}

export interface StepPreviewDependencies {
  services: DiscoverServices;
  scopedProfilesManager: ScopedProfilesManager;
}

const toError = (caught: unknown): Error =>
  caught instanceof Error ? caught : new Error(String(caught));

/** Runs the query of a step with its own request adapter, so the statistics of the tab stay. */
const fetchStep = async ({
  step,
  esql,
  context: { timeRange, timeRangeAbsolute, esqlVariables, esqlApproximation },
  abortSignal,
  services,
  scopedProfilesManager,
}: StepPreviewDependencies & {
  step: QueryStep;
  esql: string;
  context: StepPreviewContext;
  abortSignal: AbortSignal;
}): Promise<RecordsFetchResponse> => {
  // The query in the editor can read from other sources than the query that ran last.
  const esqlSource = await createEsqlSource({
    esql: step.query,
    http: services.http,
    projectRoutingFallback: services.cps?.cpsManager?.getProjectRouting(),
    timeRange,
    esqlVariables,
  });
  abortSignal.throwIfAborted();

  return fetchEsql({
    query: { esql },
    esqlSource,
    abortSignal,
    inspectorAdapters: { requests: new RequestAdapter() },
    data: services.data,
    uiSettings: services.uiSettings,
    scopedProfilesManager,
    timeRange: timeRangeAbsolute,
    esqlVariables,
    esqlApproximation,
  });
};

/** Runs the active step of a request and publishes its progress. It cancels the preview before it. */
export const runStepPreview = async ({
  request,
  context,
  stepPreview$,
  ...dependencies
}: StepPreviewDependencies & {
  request: StepPreviewRequest;
  context: StepPreviewContext;
  stepPreview$: BehaviorSubject<StepPreviewState | undefined>;
}): Promise<void> => {
  const { steps, activeIndex } = request;
  const step = steps[activeIndex];
  const previous = stepPreview$.getValue();
  previous?.abortController.abort();

  const abortController = new AbortController();
  const { signal: abortSignal } = abortController;
  const base = { request, context, abortController };
  // The rows of the step before stay in place until the new ones arrive.
  stepPreview$.next({ ...base, isLoading: true, result: previous?.result });

  try {
    const [{ records, dataSource }, columnChanges] = await Promise.all([
      fetchStep({
        step,
        esql: getStepPreviewQuery(step),
        context,
        abortSignal,
        ...dependencies,
      }),
      getStepColumnChanges(steps, activeIndex).catch(() => undefined),
    ]);
    if (!abortSignal.aborted) {
      stepPreview$.next({
        ...base,
        isLoading: false,
        result: { records, dataSource, addedColumns: columnChanges?.added ?? [] },
      });
    }
  } catch (caught) {
    if (!abortSignal.aborted) {
      stepPreview$.next({ ...base, isLoading: false, error: toError(caught) });
    }
  }
};

/** Closes the step preview of a tab and cancels its request. */
export const closeStepPreview = (
  stepPreview$: BehaviorSubject<StepPreviewState | undefined>
): void => {
  const preview = stepPreview$.getValue();
  if (preview) {
    preview.abortController.abort();
    stepPreview$.next(undefined);
  }
};

/**
 * Finds the last step that still has rows, for a query that returns none. It checks the middle step
 * and halves the range every time, so a query with 8 steps takes 3 requests. It returns the first step
 * when that one has no rows either.
 */
export const findLastStepWithRows = async ({
  steps,
  context,
  abortSignal,
  ...dependencies
}: StepPreviewDependencies & {
  steps: readonly QueryStep[];
  context: StepPreviewContext;
  abortSignal: AbortSignal;
}): Promise<number> => {
  let lastWithRows = -1;
  let firstWithoutRows = steps.length - 1;

  while (firstWithoutRows - lastWithRows > 1) {
    const middle = Math.floor((lastWithRows + firstWithoutRows) / 2);
    const step = steps[middle];
    const { records } = await fetchStep({
      step,
      esql: appendLimitToQuery(step.query, 1),
      context,
      abortSignal,
      ...dependencies,
    });
    if (records.length > 0) {
      lastWithRows = middle;
    } else {
      firstWithoutRows = middle;
    }
  }
  return Math.max(lastWithRows, 0);
};
