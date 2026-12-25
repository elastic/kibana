/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Observable } from 'rxjs';
import type {
  EsqlStreamColumn,
  EsqlStreamEvent,
  EsqlStreamFooterEvent,
} from '../../../common/search/strategies/esql_search/stream_types';
import { EsqlStreamError } from '../../../common/search/strategies/esql_search/stream_types';

interface RawLine {
  columns?: EsqlStreamColumn[];
  all_columns?: EsqlStreamColumn[];
  stream_id?: string;
  values?: unknown[][];
  status?: number;
  took?: number;
  is_partial?: boolean;
  complete?: boolean;
  next_offset?: number;
  warnings?: string[];
  error?: { type?: string; reason?: string };
  [stat: string]: unknown;
}

const FOOTER_KEYS = new Set([
  'status',
  'took',
  'is_partial',
  'complete',
  'next_offset',
  'warnings',
  'error',
]);

const toEvent = (line: RawLine): EsqlStreamEvent | EsqlStreamError => {
  if (typeof line.status === 'number') {
    if (line.error) {
      return new EsqlStreamError(
        line.error.reason ?? 'ES|QL stream failed',
        line.status,
        line.error.type
      );
    }
    const stats: Record<string, number> = {};
    Object.entries(line).forEach(([key, value]) => {
      if (!FOOTER_KEYS.has(key) && typeof value === 'number') stats[key] = value;
    });
    const footer: EsqlStreamFooterEvent = {
      type: 'footer',
      status: line.status,
      took: line.took ?? 0,
      isPartial: line.is_partial ?? false,
      complete: line.complete,
      nextOffset: line.next_offset,
      warnings: line.warnings ?? [],
      stats,
    };
    return footer;
  }
  return {
    type: 'columns',
    columns: line.columns ?? [],
    allColumns: line.all_columns,
    streamId: line.stream_id,
  };
};

/**
 * Reads an ES|QL NDJSON body (columns line, values lines, footer line) and emits one event per
 * line. An error footer, or a body that ends without a footer, errors the observable: a missing
 * footer means the stream was cut and the result is incomplete.
 */
export const esqlNdjsonToEvents = (body: ReadableStream<Uint8Array>): Observable<EsqlStreamEvent> =>
  new Observable<EsqlStreamEvent>((subscriber) => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    let sawFooter = false;

    // Rows are bare-array lines. Those read together are emitted as one `values` event.
    let rows: unknown[][] = [];
    const flushRows = () => {
      if (rows.length === 0) return;
      subscriber.next({ type: 'values', values: rows });
      rows = [];
    };

    // Returns false when the stream must stop (footer reached or error emitted).
    const handleLine = (text: string): boolean => {
      if (!text.trim()) return true;
      let parsed: RawLine | unknown[];
      try {
        parsed = JSON.parse(text);
      } catch (e) {
        flushRows();
        subscriber.error(new Error('Failed to parse an ES|QL stream line'));
        return false;
      }
      if (Array.isArray(parsed)) {
        rows.push(parsed);
        return true;
      }
      flushRows();
      const event = toEvent(parsed);
      if (event instanceof EsqlStreamError) {
        subscriber.error(event);
        return false;
      }
      subscriber.next(event);
      if (event.type === 'footer') {
        sawFooter = true;
        subscriber.complete();
        return false;
      }
      return true;
    };

    const pump = async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          buffered += decoder.decode();
          if (buffered && !handleLine(buffered)) return;
          flushRows();
          if (!sawFooter) {
            subscriber.error(new Error('The ES|QL stream ended without a footer'));
          }
          return;
        }
        buffered += decoder.decode(value, { stream: true });
        const lines = buffered.split('\n');
        buffered = lines.pop() ?? '';
        for (const text of lines) {
          if (!handleLine(text)) return;
        }
        flushRows();
      }
    };

    pump().catch((e) => subscriber.error(e));

    return () => {
      reader.cancel().catch(() => {});
    };
  });
