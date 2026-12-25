/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { getTimeZoneFromSettings } from '@kbn/es-query';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { getEsQueryConfig } from '@kbn/data-plugin/public';
import { mapEsqlResponseToDatatable } from '@kbn/data-plugin/common';
import type { DatatableColumn } from '@kbn/expressions-plugin/public';
import { getDocId, type DataTableRecord } from '@kbn/discover-utils';
import type { EsqlSource } from '@kbn/data-source';
import type { SearchResponseWarning } from '@kbn/search-response-warnings';
import { getColumnsWithHighlights, type ESQLColumnsWithHighlights } from '@kbn/esql-utils';
import { lastValueFrom, tap } from 'rxjs';
import moment from 'moment';
import type { RecordsFetchResponse } from '../../types';
import type { FetchEsqlParams } from './types';

/** Minimum time between two intermediate snapshots, so a fast stream doesn't re-render the grid per batch */
const SNAPSHOT_INTERVAL_MS = 100;

export interface EsqlStreamSnapshot {
  /** Every record received so far */
  records: DataTableRecord[];
  dataSource?: EsqlSource;
}

/**
 * Streaming counterpart of `fetchEsql`. Rows are converted batch by batch and accumulated;
 * `onSnapshot` receives the records so far (throttled) while the stream is running, and the
 * returned promise resolves with the complete result once the footer arrives, in the same shape
 * as `fetchEsql`.
 */
export async function fetchEsqlStream(
  {
    query,
    inputQuery,
    filters,
    timeRange,
    esqlSource,
    abortSignal,
    inspectorAdapters,
    data,
    uiSettings,
    scopedProfilesManager,
    esqlVariables,
    searchSessionId,
    projectRouting,
    esqlApproximation,
    maxRows,
    continuation,
    inspectorConfig,
  }: FetchEsqlParams,
  onSnapshot?: (snapshot: EsqlStreamSnapshot) => void
): Promise<RecordsFetchResponse> {
  const { dateFormatTZ } = getEsQueryConfig(uiSettings);
  const effectiveTimeRange = timeRange ?? data.query.timefilter.timefilter.getAbsoluteTime();
  const responseTime = moment().format('YYYY-MM-DD_HH_mm_ss');

  let inlineHighlights: ESQLColumnsWithHighlights | undefined;
  let columns: DatatableColumn[] = [];
  let rawColumns: Array<{ name: string; type: string }> = [];
  let allColumns: Array<{ name: string; type: string }> | undefined;
  let dataSource = esqlSource;
  let footerWarnings: string[] = [];
  let streamId: string | undefined = continuation?.streamId;
  let nextOffset: number | undefined;
  let complete = true;
  let approximationApplied: boolean | undefined;
  let records: DataTableRecord[] = [];
  let lastSnapshotAt = 0;
  let snapshotTimer: ReturnType<typeof setTimeout> | undefined;

  const emitSnapshot = () => {
    snapshotTimer = undefined;
    lastSnapshotAt = Date.now();
    dataSource = esqlSourceWithColumns(esqlSource, columns);
    onSnapshot?.({ records, dataSource });
  };

  // Leading and trailing throttle: the first batch is shown right away, and the batches received
  // while waiting are shown when the interval ends, not dropped until the next one arrives.
  const scheduleSnapshot = () => {
    if (!onSnapshot || snapshotTimer !== undefined) return;
    const wait = SNAPSHOT_INTERVAL_MS - (Date.now() - lastSnapshotAt);
    if (wait <= 0) {
      emitSnapshot();
    } else {
      snapshotTimer = setTimeout(emitSnapshot, wait);
    }
  };

  const toRecords = (values: unknown[][]): DataTableRecord[] => {
    const {
      columns: batchColumns,
      rows,
      meta,
    } = mapEsqlResponseToDatatable(
      { columns: rawColumns, all_columns: allColumns, values } as never,
      { query: query.esql, timeRange: effectiveTimeRange, esqlVariables }
    );
    if (meta?.approximationApplied !== undefined) approximationApplied = meta.approximationApplied;
    if (columns.length === 0) {
      columns = batchColumns;
      try {
        inlineHighlights = getColumnsWithHighlights(
          query.esql,
          columns.map(({ name }) => name)
        );
      } catch (_e) {
        inlineHighlights = undefined;
      }
    }
    const hasInlineHighlights = Object.keys(inlineHighlights ?? {}).length > 0;
    const offset = (continuation?.startIndex ?? 0) + records.length;
    return rows.map((row, idx) => {
      const raw = hasInlineHighlights ? { ...row, inline_highlights: inlineHighlights } : row;
      const record: DataTableRecord = {
        id: row._index && row._id ? getDocId(row) : `${offset + idx + 1}@${responseTime}`,
        raw,
        flattened: row,
      };
      return scopedProfilesManager.resolveDocumentProfile({ record });
    });
  };

  try {
    await lastValueFrom(
      data.search
        .esqlStream(
          {
            query: query.esql,
            timeZone: dateFormatTZ ? getTimeZoneFromSettings(dateFormatTZ) : 'UTC',
            locale: i18n.getLocale(),
            kibanaQueryContext: {
              timeRange: effectiveTimeRange,
              timeField: esqlSource?.timeFieldName,
              kibanaFilters: filters,
              kqlQuery: inputQuery,
              esqlVariables,
            },
            approximation: esqlApproximation,
            projectRouting,
            dropNullColumns: true,
            maxRows,
            streamId: continuation?.streamId,
            offset: continuation?.offset,
            includeExecutionMetadata: true,
            columnMetadata: true,
          },
          {
            abortSignal,
            sessionId: searchSessionId,
            inspector: {
              adapter: inspectorAdapters.requests ?? new RequestAdapter(),
              title:
                inspectorConfig?.title ??
                i18n.translate('discover.inspectorEsqlRequestTitle', {
                  defaultMessage: 'Table',
                }),
              description:
                inspectorConfig?.description ??
                i18n.translate('discover.inspectorEsqlRequestDescription', {
                  defaultMessage:
                    'This request queries Elasticsearch to fetch results for the table.',
                }),
            },
          }
        )
        .pipe(
          tap((event) => {
            if (event.type === 'columns') {
              rawColumns = event.columns;
              allColumns = event.allColumns;
              streamId = event.streamId ?? streamId;
              return;
            }
            if (event.type === 'footer') {
              footerWarnings = event.warnings;
              complete = event.complete ?? true;
              nextOffset = event.nextOffset;
              return;
            }
            const batch = toRecords(event.values);
            if (batch.length === 0) return;
            // a new array per batch, but the records already built are reused
            records = [...records, ...batch];
            scheduleSnapshot();
          })
        )
    );
  } catch (err) {
    throw new Error(err.message);
  } finally {
    // the complete result is returned below, a pending snapshot would only be stale
    clearTimeout(snapshotTimer);
  }

  const adapter = inspectorAdapters.requests;
  const interceptedWarnings: SearchResponseWarning[] = [];
  if (adapter) {
    data.search.showWarnings(adapter, (warning) => {
      interceptedWarnings.push(warning);
      return true; // suppress the default behaviour
    });
  }

  return {
    records,
    dataSource: esqlSourceWithColumns(esqlSource, columns),
    interceptedWarnings,
    esqlHeaderWarning: footerWarnings.length ? footerWarnings.join('; ') : undefined,
    approximationApplied,
    esqlStream: { streamId, nextOffset, complete },
  };
}

/** Copies table nullability onto the LIMIT 0 source. An empty table keeps the original source. */
function esqlSourceWithColumns(
  esqlSource: EsqlSource | undefined,
  columns: DatatableColumn[]
): EsqlSource | undefined {
  if (!esqlSource || columns.length === 0) {
    return esqlSource;
  }
  return esqlSource.withColumns(columns);
}
