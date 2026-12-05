/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailRange, TrailRunGroup } from '@kbn/alertzero-common';
import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';

/** Absent without a filter, so an unfiltered key stays the prefix of every filtered one. */
const entitySegment = (entity?: string | null) => (entity ? [entity] : []);

export const queryKeys = {
  /**
   * AlertZero-specific views over the shared proposals data.
   * Keys share the platform root so that the platform's invalidateQueries
   * on approve/dismiss sweeps these up without AlertZero needing its own mutations.
   */
  proposals: {
    chartsSummaryAll: () => [...platformQueryKeys.proposals.all, 'charts-summary'] as const,
    chartsSummary: (windowHours: number, bucketMinutes: number) =>
      [...queryKeys.proposals.chartsSummaryAll(), windowHours, bucketMinutes] as const,
    /**
     * No offset in the key: one entry holds every page Show more has appended. The Impact
     * entity filter is a trailing segment, so the key without it is a prefix of every variant.
     */
    byCategory: (category: string, entity?: string | null) =>
      [
        ...platformQueryKeys.proposals.all,
        'by-category',
        category,
        ...entitySegment(entity),
      ] as const,
    closed: (entity?: string | null) =>
      [...platformQueryKeys.proposals.all, 'closed', ...entitySegment(entity)] as const,
    /** `size: 0` reads, so a collapsed accordion knows its size without its rows. */
    byCategoryCount: (category: string, entity?: string | null) =>
      [
        ...platformQueryKeys.proposals.all,
        'by-category-count',
        category,
        ...entitySegment(entity),
      ] as const,
    closedCount: (entity?: string | null) =>
      [...platformQueryKeys.proposals.all, 'closed-count', ...entitySegment(entity)] as const,
  },
  watches: {
    all: ['alertzero', 'watches'] as const,
    list: () => [...queryKeys.watches.all, 'list'] as const,
    detail: (watchId: string | undefined) => [...queryKeys.watches.all, 'detail', watchId] as const,
  },
  /** Alert triage trails: the run list, the range summary and one resolved trail. */
  trails: {
    all: ['alertzero', 'trails'] as const,
    /** The verdict is a trailing segment, so the unfiltered key is the prefix of every filtered one. */
    list: (range: TrailRange, page: number, perPage: number, verdict?: TrailRunGroup) =>
      [...queryKeys.trails.all, 'list', range, page, perPage, ...entitySegment(verdict)] as const,
    summary: (range: TrailRange) => [...queryKeys.trails.all, 'summary', range] as const,
    byBatch: (batchExecutionId: string | undefined, focusAlertId: string | undefined) =>
      [...queryKeys.trails.all, 'batch', batchExecutionId, focusAlertId] as const,
    byAlert: (alertId: string | undefined) => [...queryKeys.trails.all, 'alert', alertId] as const,
  },
  /** Live registered Workers, including settings and revision. */
  workers: {
    all: ['alertzero', 'workers'] as const,
    list: () => [...queryKeys.workers.all, 'list'] as const,
  },
  /** Hunt Watch threat-intel supply status for the current space. */
  huntThreatIntelSupply: {
    all: ['alertzero', 'hunt-threat-intel-supply'] as const,
    status: () => [...queryKeys.huntThreatIntelSupply.all, 'status'] as const,
  },
  /** Hunt worker index coverage for the current space. */
  huntWorkerIndexCoverage: {
    all: ['alertzero', 'hunt-worker-index-coverage'] as const,
    coverage: () => [...queryKeys.huntWorkerIndexCoverage.all, 'coverage'] as const,
  },
  workerDependencies: {
    alertAnalysisSetting: (spaceBasePath: string, cachedValue: boolean) =>
      [
        'alertzero',
        'workerDependencies',
        spaceBasePath,
        'alertAnalysisSetting',
        cachedValue,
      ] as const,
    alertAnalysisWorkflow: (spaceBasePath: string) =>
      ['alertzero', 'workerDependencies', spaceBasePath, 'alertAnalysisWorkflow'] as const,
    defendPolicies: (spaceBasePath: string) =>
      ['alertzero', 'workerDependencies', spaceBasePath, 'defendPolicies'] as const,
    threatReportWorkflows: (spaceBasePath: string) =>
      ['alertzero', 'workerDependencies', spaceBasePath, 'threatReportWorkflows'] as const,
  },
  /** Global skill catalog. */
  skills: {
    all: ['alertzero', 'skills'] as const,
    list: () => [...queryKeys.skills.all, 'list'] as const,
  },
  currentUser: {
    all: ['alertzero', 'current-user'] as const,
    get: () => [...queryKeys.currentUser.all, 'get'] as const,
  },
};
