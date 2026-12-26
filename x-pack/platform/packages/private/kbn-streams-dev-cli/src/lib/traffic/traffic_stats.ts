/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_RESPONSE_STATUS, isAccepted } from './http_sender';
import type { Signal } from './sources';

/** What happened to the items of one signal sent to one source. */
export interface SignalStats {
  sourceId: string;
  signal: Signal;
  /** Items per HTTP status the ingest collector answered with. */
  itemsByStatus: Map<number, number>;
  /** Accepted items that were made unindexable on purpose, bound for the failure store. */
  unindexable: number;
  /** Example error per failing status, to explain it in the summary. */
  errorsByStatus: Map<number, string>;
  /** Accepted, indexable items per case of the fields file. */
  itemsByCase: Map<string, number>;
}

const STATUS_MEANINGS: Readonly<Record<number, string>> = {
  [NO_RESPONSE_STATUS]: 'no response',
  400: 'malformed',
  401: 'unauthenticated',
  403: 'forbidden',
  429: 'throttled',
  503: 'unavailable',
};

/** What the collector counts for each signal: the unit of the numbers in a summary. */
export const SIGNAL_ITEMS: Readonly<Record<Signal, string>> = {
  logs: 'log records',
  metrics: 'metric data points',
  traces: 'spans',
  docs: 'documents',
};

/** Tallies send results per source and signal, for the periodic and final summaries. */
export class TrafficStats {
  private readonly bySignal = new Map<string, SignalStats>();

  public record(
    sourceId: string,
    signal: Signal,
    status: number,
    items: number,
    error?: string
  ): void {
    if (items === 0) {
      return;
    }
    const stats = this.statsOf(sourceId, signal);
    stats.itemsByStatus.set(status, (stats.itemsByStatus.get(status) ?? 0) + items);
    if (error && !stats.errorsByStatus.has(status)) {
      stats.errorsByStatus.set(status, error);
    }
  }

  public recordUnindexable(sourceId: string, signal: Signal, items: number): void {
    if (items > 0) {
      this.statsOf(sourceId, signal).unindexable += items;
    }
  }

  /** Counts accepted items by the case of the fields file they were made for. */
  public recordCases(sourceId: string, signal: Signal, cases: ReadonlyMap<string, number>): void {
    for (const [caseName, items] of cases) {
      const { itemsByCase } = this.statsOf(sourceId, signal);
      itemsByCase.set(caseName, (itemsByCase.get(caseName) ?? 0) + items);
    }
  }

  /** Items the collector accepted, across sources and signals. */
  public get acceptedItems(): number {
    return [...this.bySignal.values()]
      .flatMap(({ itemsByStatus }) => [...itemsByStatus.entries()])
      .reduce((total, [status, items]) => total + (isAccepted(status) ? items : 0), 0);
  }

  /** Items no answer came back for: connection refused, or a request that timed out. */
  public get unansweredItems(): number {
    return [...this.bySignal.values()].reduce(
      (total, { itemsByStatus }) => total + (itemsByStatus.get(NO_RESPONSE_STATUS) ?? 0),
      0
    );
  }

  /**
   * One line per source and signal, `shop-telemetry spans: 1200 accepted (200)`, followed by
   * one for its cases when a fields file defines any.
   */
  public format(): string[] {
    return [...this.bySignal.values()].flatMap((stats) => {
      const statuses = [...stats.itemsByStatus.entries()]
        .sort(([a], [b]) => a - b)
        .map(([status, items]) => {
          const meaning = isAccepted(status) ? 'accepted' : (STATUS_MEANINGS[status] ?? 'refused');
          const error = stats.errorsByStatus.get(status);
          return `${items} ${meaning} (${status || 'network'})${error ? ` "${error}"` : ''}`;
        });
      const unindexable =
        stats.unindexable > 0 ? `, of which ${stats.unindexable} bound for the failure store` : '';
      const subject = `${stats.sourceId} ${SIGNAL_ITEMS[stats.signal]}`;
      const cases = [...stats.itemsByCase.entries()].map(([name, items]) => `${name} ${items}`);
      return [
        `${subject}: ${statuses.join(', ')}${unindexable}`,
        ...(cases.length > 0 ? [`${subject} by case: ${cases.join(', ')}`] : []),
      ];
    });
  }

  private statsOf(sourceId: string, signal: Signal): SignalStats {
    const key = `${sourceId}/${signal}`;
    let stats = this.bySignal.get(key);
    if (!stats) {
      stats = {
        sourceId,
        signal,
        itemsByStatus: new Map(),
        unindexable: 0,
        errorsByStatus: new Map(),
        itemsByCase: new Map(),
      };
      this.bySignal.set(key, stats);
    }
    return stats;
  }
}
