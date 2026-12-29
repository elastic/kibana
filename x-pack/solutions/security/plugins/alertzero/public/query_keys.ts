/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';
import type { QueueFilters, QueueState } from './pages/investigations/queue_state';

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
  /**
   * The investigations work queue. Under the Agentic Investigations plugin's own investigations
   * root (`investigationQueryKeys.all`, which it does not export), so its invalidations after a
   * change made in the details flyout reach the queue too.
   */
  investigationsQueue: {
    all: ['agenticInvestigations', 'investigations', 'alertzeroQueue'] as const,
    list: (state: QueueState, currentUserUid?: string) =>
      [...queryKeys.investigationsQueue.all, 'list', state, currentUserUid ?? null] as const,
    facets: (filters: QueueFilters, currentUserUid?: string) =>
      [...queryKeys.investigationsQueue.all, 'facets', filters, currentUserUid ?? null] as const,
    histogram: (filters: QueueFilters, currentUserUid?: string, buckets?: number) =>
      [
        ...queryKeys.investigationsQueue.all,
        'histogram',
        filters,
        currentUserUid ?? null,
        buckets ?? null,
      ] as const,
  },
  /** The viewing user's saved views of the investigations work queue. */
  investigationViews: {
    all: ['alertzero', 'investigation-views'] as const,
    list: () => [...queryKeys.investigationViews.all, 'list'] as const,
  },
  currentUser: {
    all: ['alertzero', 'current-user'] as const,
    get: () => [...queryKeys.currentUser.all, 'get'] as const,
  },
  /** Fleet's integration package catalog behind "Add data". Not space-scoped. */
  fleetPackages: {
    all: ['alertzero', 'fleet-packages'] as const,
    list: () => [...queryKeys.fleetPackages.all, 'list'] as const,
  },
  elasticsearchConfig: {
    all: ['alertzero', 'elasticsearch-config'] as const,
  },
};
