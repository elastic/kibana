/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Transform, finished, pipeline, type Readable } from 'stream';
import type { AiIndexExport } from '../ai_indices/export';
import type { ContextEngineAnalyticsService } from './analytics_service';
import { errorTypeForTelemetry, isAbortError } from './error_utils';
import type { ContextEngineOutcome } from './events';

export interface ExportTelemetry {
  /** The export failed before a response started. */
  failed(error: unknown): void;
  /**
   * Counts the items and bytes of the response `toStream` builds, and reports the export once that
   * response ends or is cut short. Returns the stream to answer with.
   */
  measure(
    snapshot: AiIndexExport & { managed?: boolean },
    toStream: (snapshot: AiIndexExport) => Readable
  ): Readable;
}

/** A reader that goes away destroys the response before its end. */
const isPrematureClose = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ERR_STREAM_PREMATURE_CLOSE';

const outcomeOf = (error: unknown): { outcome: ContextEngineOutcome; errorType?: string } => {
  if (error === undefined || error === null) {
    return { outcome: 'success' };
  }
  if (isPrematureClose(error) || isAbortError(error)) {
    return { outcome: 'aborted' };
  }
  return { outcome: 'failure', errorType: errorTypeForTelemetry(error) };
};

async function* counting<T>(items: AsyncGenerator<T>, onItem: () => void): AsyncGenerator<T> {
  for await (const item of items) {
    onItem();
    yield item;
  }
}

/**
 * Reports one event for one export of an AI index. An export answers before it has read the whole
 * AI index, so its outcome is only known when the response stream ends: this watches that stream.
 */
export const startExportTelemetry = ({
  analyticsService,
  aiIndexId,
}: {
  analyticsService: Pick<ContextEngineAnalyticsService, 'reportAiIndexExport'>;
  aiIndexId: string;
}): ExportTelemetry => {
  const startedAt = Date.now();
  let reported = false;
  const report = (
    error: unknown,
    written: { managed?: boolean; itemsWritten?: number; bytesWritten?: number } = {}
  ) => {
    if (reported) {
      return;
    }
    reported = true;
    analyticsService.reportAiIndexExport({
      aiIndexId,
      totalMs: Date.now() - startedAt,
      ...written,
      ...outcomeOf(error),
    });
  };

  return {
    failed: (error) => report(error),

    measure: ({ managed, ...snapshot }, toStream) => {
      let itemsWritten = 0;
      let bytesWritten = 0;
      const source = toStream({
        ...snapshot,
        items: counting(snapshot.items, () => {
          itemsWritten += 1;
        }),
      });
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          bytesWritten += chunk.length;
          done(null, chunk);
        },
      });
      // A failed read reaches the response through here, and a response that is closed early
      // stops the read.
      pipeline(source, meter, () => {});
      finished(meter, (error) => report(error, { managed, itemsWritten, bytesWritten }));
      return meter;
    },
  };
};
