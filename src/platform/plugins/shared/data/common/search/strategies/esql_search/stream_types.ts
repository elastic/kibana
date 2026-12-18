/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface EsqlStreamColumn {
  name: string;
  type: string;
}

/** First line of the stream. With `drop_null_columns`, `allColumns` lists every column. */
export interface EsqlStreamColumnsEvent {
  type: 'columns';
  columns: EsqlStreamColumn[];
  allColumns?: EsqlStreamColumn[];
  /** Only sent when more pages can be read: the id to continue with `GET /_query/stream/{id}` */
  streamId?: string;
}

/** The rows read together from the stream: each row is its own NDJSON line (a bare array). */
export interface EsqlStreamValuesEvent {
  type: 'values';
  values: unknown[][];
}

/** Last line of the stream. It is the source of truth for success, never the HTTP status. */
export interface EsqlStreamFooterEvent {
  type: 'footer';
  status: number;
  took: number;
  isPartial: boolean;
  /** Whether every row of the result was sent */
  complete?: boolean;
  /** Offset to continue reading the stored result from */
  nextOffset?: number;
  warnings: string[];
  stats: Record<string, number>;
}

export type EsqlStreamEvent =
  | EsqlStreamColumnsEvent
  | EsqlStreamValuesEvent
  | EsqlStreamFooterEvent;

/** Error reported by Elasticsearch in the footer of the stream. */
export class EsqlStreamError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly errorType?: string
  ) {
    super(message);
    this.name = 'EsqlStreamError';
  }
}
