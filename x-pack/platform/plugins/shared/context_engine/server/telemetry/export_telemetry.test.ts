/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Readable } from 'stream';
import { finished } from 'stream';
import { gunzipSync } from 'zlib';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import { toSnapshotStream, type AiIndexExport, type AiIndexExportItem } from '../ai_indices/export';
import { startExportTelemetry } from './export_telemetry';

describe('export telemetry', () => {
  let analyticsService: { reportAiIndexExport: jest.Mock };
  const logger = loggingSystemMock.createLogger();

  const snapshotOf = (items: AsyncGenerator<AiIndexExportItem>, managed = false) => ({
    asOf: '2026-12-08T09:00:00.000Z',
    items,
    managed,
  });

  async function* yielding(items: AiIndexExportItem[]): AsyncGenerator<AiIndexExportItem> {
    yield* items;
  }

  const toStream = (snapshot: AiIndexExport) => toSnapshotStream('flights', snapshot, logger);

  /** Resolves once the stream has ended or been destroyed, and the report that follows has run. */
  const closed = (stream: Readable) =>
    new Promise<void>((resolve) => finished(stream, () => setImmediate(resolve)));

  const read = async (stream: Readable): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  };

  beforeEach(() => {
    analyticsService = { reportAiIndexExport: jest.fn() };
  });

  it('reports a whole export once its response has ended, with what it wrote', async () => {
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });
    const stream = telemetry.measure(
      snapshotOf(yielding([{ id: 'a', content: 'First' }, { id: 'b' }]), true),
      toStream
    );
    expect(analyticsService.reportAiIndexExport).not.toHaveBeenCalled();

    const file = await read(stream);
    await closed(stream);

    // The response is the file the export wrote, unchanged.
    const lines = gunzipSync(file).toString('utf8').trimEnd().split('\n');
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { snapshot: { ai_index: 'flights', as_of: '2026-12-08T09:00:00.000Z' } },
      { id: 'a', content: 'First' },
      { id: 'b' },
      { end: { items: 2 } },
    ]);
    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          managed: true,
          outcome: 'success',
          totalMs: expect.any(Number),
          itemsWritten: 2,
          bytesWritten: file.length,
        },
      ],
    ]);
  });

  it('reports a read that fails halfway as a failure, with the error type and not its message', async () => {
    async function* failingLater(): AsyncGenerator<AiIndexExportItem> {
      yield { id: 'a' };
      throw Object.assign(new Error('shard [3] of a hidden index failed'), {
        name: 'ResponseError',
      });
    }
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });
    const stream = telemetry.measure(snapshotOf(failingLater()), toStream);

    await expect(read(stream)).rejects.toThrow('shard [3]');
    await closed(stream);

    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          managed: false,
          outcome: 'failure',
          errorType: 'ResponseError',
          totalMs: expect.any(Number),
          itemsWritten: 1,
          bytesWritten: expect.any(Number),
        },
      ],
    ]);
  });

  it('reports a response its reader closed early as aborted, and stops the read', async () => {
    let stopped = false;
    async function* endless(): AsyncGenerator<AiIndexExportItem> {
      try {
        for (let i = 0; ; i++) {
          yield { id: `item-${i}`, content: 'x'.repeat(1024) };
        }
      } finally {
        stopped = true;
      }
    }
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });
    const stream = telemetry.measure(snapshotOf(endless()), toStream);

    // The reader takes the start of the file and goes away, as the HTTP server does on a disconnect.
    await new Promise<void>((resolve) => stream.once('data', () => resolve()));
    stream.destroy();
    await closed(stream);

    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          managed: false,
          outcome: 'aborted',
          totalMs: expect.any(Number),
          itemsWritten: expect.any(Number),
          bytesWritten: expect.any(Number),
        },
      ],
    ]);
    const [[{ itemsWritten, bytesWritten }]] = analyticsService.reportAiIndexExport.mock.calls;
    expect(itemsWritten).toBeGreaterThan(0);
    expect(bytesWritten).toBeGreaterThan(0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(stopped).toBe(true);
  });

  it('reports an export that failed before its response started, without counts', () => {
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });

    telemetry.failed(new AiIndexNotFoundError('flights'));

    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          outcome: 'failure',
          errorType: 'AiIndexNotFoundError',
          totalMs: expect.any(Number),
        },
      ],
    ]);
  });

  it('reports a request that was aborted before its response started as aborted', () => {
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });

    telemetry.failed(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));

    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [{ aiIndexId: 'flights', outcome: 'aborted', totalMs: expect.any(Number) }],
    ]);
  });

  it('reports one export once', async () => {
    const telemetry = startExportTelemetry({ analyticsService, aiIndexId: 'flights' });
    const stream = telemetry.measure(snapshotOf(yielding([])), toStream);
    await read(stream);
    await closed(stream);

    telemetry.failed(new Error('late'));

    expect(analyticsService.reportAiIndexExport).toHaveBeenCalledTimes(1);
    expect(analyticsService.reportAiIndexExport.mock.calls[0][0]).toMatchObject({
      outcome: 'success',
      itemsWritten: 0,
    });
  });
});
