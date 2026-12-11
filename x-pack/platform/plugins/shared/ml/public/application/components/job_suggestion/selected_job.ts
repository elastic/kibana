/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import { Storage } from '@kbn/kibana-utils-plugin/public';

const STORAGE_KEY = 'ml.discoverADManagement.selectedJobs';
// Bounds what is kept in the browser. The index patterns which had a job selected least recently are forgotten first.
const MAX_STORED_INDEX_PATTERNS = 20;

/** The id of the selected job, for each index pattern which has one. */
type SelectedJobs = Record<string, string>;

const isSelectedJobs = (value: unknown): value is SelectedJobs =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((jobId) => typeof jobId === 'string');

const readSelectedJobs = (): SelectedJobs => {
  try {
    const stored = new Storage(window.localStorage).get(STORAGE_KEY);
    return isSelectedJobs(stored) ? stored : {};
  } catch {
    return {};
  }
};

const writeSelectedJobs = (selectedJobs: SelectedJobs) => {
  try {
    new Storage(window.localStorage).set(STORAGE_KEY, selectedJobs);
  } catch {
    // The selection is kept for the page without the browser's storage
  }
};

const selectedJobIds = new Map<string, BehaviorSubject<string | undefined>>();

/**
 * The anomaly detection job which is selected for the index pattern, which is the one whose results
 * are shown on the Discover chart, or undefined when there is none. It is remembered by the browser.
 */
export const getSelectedJobId$ = (indexPattern: string): BehaviorSubject<string | undefined> => {
  const existing = selectedJobIds.get(indexPattern);
  if (existing) {
    return existing;
  }
  const selectedJobId$ = new BehaviorSubject<string | undefined>(readSelectedJobs()[indexPattern]);
  selectedJobIds.set(indexPattern, selectedJobId$);
  return selectedJobId$;
};

/** Selects the job for the index pattern, or no job when the id is undefined. */
export const setSelectedJobId = (indexPattern: string, jobId: string | undefined): void => {
  const { [indexPattern]: _previous, ...others } = readSelectedJobs();
  const selectedJobs = jobId ? { ...others, [indexPattern]: jobId } : others;
  writeSelectedJobs(
    Object.fromEntries(Object.entries(selectedJobs).slice(-MAX_STORED_INDEX_PATTERNS))
  );
  getSelectedJobId$(indexPattern).next(jobId);
};

const SHOW_ANOMALIES_STORAGE_KEY = 'ml.discoverADManagement.showAnomalies';

/** Whether the anomalies are shown, for each index pattern for which they are hidden. */
type HiddenAnomalies = Record<string, boolean>;

const isHiddenAnomalies = (value: unknown): value is HiddenAnomalies =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((hidden) => typeof hidden === 'boolean');

const readHiddenAnomalies = (): HiddenAnomalies => {
  try {
    const stored = new Storage(window.localStorage).get(SHOW_ANOMALIES_STORAGE_KEY);
    return isHiddenAnomalies(stored) ? stored : {};
  } catch {
    return {};
  }
};

const showAnomaliesSubjects = new Map<string, BehaviorSubject<boolean>>();

/**
 * Whether the anomalies of the selected job are shown on the Discover chart for the index pattern, which
 * they are by default. Hiding them does not deselect the job. It is remembered by the browser.
 */
export const getShowAnomalies$ = (indexPattern: string): BehaviorSubject<boolean> => {
  const existing = showAnomaliesSubjects.get(indexPattern);
  if (existing) {
    return existing;
  }
  const showAnomalies$ = new BehaviorSubject<boolean>(!readHiddenAnomalies()[indexPattern]);
  showAnomaliesSubjects.set(indexPattern, showAnomalies$);
  return showAnomalies$;
};

/** Shows or hides the anomalies of the selected job on the chart for the index pattern. */
export const setShowAnomalies = (indexPattern: string, show: boolean): void => {
  // Only the index patterns for which they are hidden are kept, as showing them is the default
  const { [indexPattern]: _previous, ...others } = readHiddenAnomalies();
  const hidden = show ? others : { ...others, [indexPattern]: true };
  try {
    new Storage(window.localStorage).set(
      SHOW_ANOMALIES_STORAGE_KEY,
      Object.fromEntries(Object.entries(hidden).slice(-MAX_STORED_INDEX_PATTERNS))
    );
  } catch {
    // The choice is kept for the page without the browser's storage
  }
  getShowAnomalies$(indexPattern).next(show);
};

const resultsRefreshes = new Map<string, BehaviorSubject<number>>();

/**
 * Counts the times the results of the selected job have been asked to be loaded again for the index
 * pattern, such as while the job runs. Each change loads the anomalies on the chart again.
 */
export const getResultsRefresh$ = (indexPattern: string): BehaviorSubject<number> => {
  const existing = resultsRefreshes.get(indexPattern);
  if (existing) {
    return existing;
  }
  const refresh$ = new BehaviorSubject<number>(0);
  resultsRefreshes.set(indexPattern, refresh$);
  return refresh$;
};

/** Loads the anomalies of the selected job on the chart again, for the index pattern. */
export const refreshResults = (indexPattern: string): void => {
  const refresh$ = getResultsRefresh$(indexPattern);
  refresh$.next(refresh$.getValue() + 1);
};

const AUTO_APPLY_JOB_QUERY_STORAGE_KEY = 'ml.discoverADManagement.autoApplyJobQuery';

const readAutoApplyJobQuery = (): boolean => {
  try {
    return new Storage(window.localStorage).get(AUTO_APPLY_JOB_QUERY_STORAGE_KEY) === true;
  } catch {
    return false;
  }
};

let autoApplyJobQuery$: BehaviorSubject<boolean> | undefined;

/**
 * Whether the query of a job's datafeed is applied to Discover when the job is selected, which it
 * isn't by default. It is the same for every index pattern, and is remembered by the browser.
 */
export const getAutoApplyJobQuery$ = (): BehaviorSubject<boolean> => {
  if (!autoApplyJobQuery$) {
    autoApplyJobQuery$ = new BehaviorSubject<boolean>(readAutoApplyJobQuery());
  }
  return autoApplyJobQuery$;
};

/** Turns applying the query of a job to Discover when it is selected on or off. */
export const setAutoApplyJobQuery = (autoApply: boolean): void => {
  try {
    new Storage(window.localStorage).set(AUTO_APPLY_JOB_QUERY_STORAGE_KEY, autoApply);
  } catch {
    // The choice is kept for the page without the browser's storage
  }
  getAutoApplyJobQuery$().next(autoApply);
};
