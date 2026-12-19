/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BehaviorSubject } from 'rxjs';
import { constructCascadeQuery, type SkippedAggregateFilter } from '@kbn/esql-utils';
import type { TimeRange } from '@kbn/es-query';
import type { CascadeQueryArgs } from '@kbn/esql-utils/src/utils/cascaded_documents_helpers';
import { apm } from '@elastic/apm-rum';
import { i18n } from '@kbn/i18n';
import { isEqual } from 'lodash';
import type { DataTableRecord } from '@kbn/discover-utils';
import { RequestAdapter } from '@kbn/inspector-plugin/public';
import type { DataSource } from '@kbn/data-source';
import type { DiscoverServices } from '../../../build_services';
import { getFindPatternsRowQuery } from '../components/find_patterns/find_patterns_query';
import { fetchEsql } from './fetch_esql';
import type { ScopedProfilesManager } from '../../../context_awareness';

export interface FetchCascadedDocumentsParams extends CascadeQueryArgs {
  nodeId: string;
  timeRange: TimeRange | undefined;
  esqlApproximation: boolean;
}

export interface CascadedDocumentsStateManager {
  getIsActiveInstance(): boolean;
  getCascadedDocuments(nodeId: string): DataTableRecord[] | undefined;
  setCascadedDocuments(
    nodeId: string,
    records: DataTableRecord[],
    skippedAggregateFilters?: SkippedAggregateFilter[]
  ): void;
}

export class CascadedDocumentsFetcher {
  private readonly abortControllers: Map<string, AbortController> = new Map();
  private readonly requestAdapter = new RequestAdapter();

  constructor(
    private readonly services: DiscoverServices,
    private readonly scopedProfilesManager: ScopedProfilesManager,
    private readonly stateManager: CascadedDocumentsStateManager,
    private readonly currentDataSource$: BehaviorSubject<DataSource | undefined>,
    private readonly cascadedLeafDataSource$: BehaviorSubject<DataSource | undefined>
  ) {}

  getRequestAdapter(): RequestAdapter {
    return this.requestAdapter;
  }

  async fetchCascadedDocuments({
    nodeId,
    nodeType,
    nodePath,
    nodePathMap,
    nodeAggregatedValues,
    query,
    esqlVariables,
    dataView,
    timeRange,
    esqlApproximation,
    operationConfiguration,
  }: FetchCascadedDocumentsParams) {
    this.cancelFetch(nodeId);

    const existingRecords = this.stateManager.getCascadedDocuments(nodeId);

    if (existingRecords) {
      return existingRecords;
    }

    const abortController = new AbortController();

    this.abortControllers.set(nodeId, abortController);

    let records: DataTableRecord[] = [];

    try {
      const skippedAggregateFilters: SkippedAggregateFilter[] = [];

      const cascadeQuery =
        getFindPatternsRowQuery({ query, nodeType, nodePath, nodePathMap }) ??
        constructCascadeQuery({
          query,
          esqlVariables,
          dataView,
          nodeType,
          nodePath,
          nodePathMap,
          nodeAggregatedValues,
          operationConfiguration: {
            onAggregateFilterSkipped: (skipped) => {
              skippedAggregateFilters.push(skipped);
            },
            maxAggregateFilterValues: operationConfiguration?.maxAggregateFilterValues,
          },
        });

      if (!cascadeQuery) {
        // maybe track the inputted query, to learn about the kind of queries that bug
        apm.captureError(new Error('Failed to construct cascade query'));
        return [];
      }

      const currentEsqlSource = this.currentDataSource$.getValue();

      if (currentEsqlSource?.kind !== 'esql') {
        return [];
      }

      const { records: fetchedRecords, dataSource: leafDataSource } = await fetchEsql({
        query: cascadeQuery,
        esqlVariables,
        esqlSource: currentEsqlSource,
        data: this.services.data,
        uiSettings: this.services.uiSettings,
        abortSignal: abortController.signal,
        timeRange,
        scopedProfilesManager: this.scopedProfilesManager,
        inspectorAdapters: { requests: this.requestAdapter },
        esqlApproximation,
        inspectorConfig: {
          title: i18n.translate('discover.dataCascade.inspector.cascadeQueryTitle', {
            defaultMessage: 'Cascade Row Data Query',
          }),
          description: i18n.translate('discover.dataCascade.inspector.cascadeQueryDescription', {
            defaultMessage:
              'This request queries Elasticsearch to fetch the documents matching the value of the expanded cascade row.',
          }),
        },
      });

      records = fetchedRecords;

      // The leaf query drops STATS, so its columns differ from the parent source. All leaves share
      // them, so the leaf source is only replaced when they change.
      if (
        leafDataSource &&
        !isEqual(this.cascadedLeafDataSource$.getValue()?.getColumns(), leafDataSource.getColumns())
      ) {
        this.cascadedLeafDataSource$.next(leafDataSource);
      }

      this.stateManager.setCascadedDocuments(nodeId, records, skippedAggregateFilters);
      skippedAggregateFilters.forEach((skipped) =>
        operationConfiguration?.onAggregateFilterSkipped?.(skipped)
      );
    } finally {
      this.abortControllers.delete(nodeId);
    }

    return records;
  }

  cancelFetch(nodeId: string) {
    if (!this.stateManager.getIsActiveInstance()) {
      return;
    }

    const abortController = this.abortControllers.get(nodeId);

    if (abortController) {
      abortController.abort();
      this.abortControllers.delete(nodeId);
    }
  }

  cancelAllFetches() {
    this.abortControllers.forEach((abortController) => abortController.abort());
    this.abortControllers.clear();
  }
}
