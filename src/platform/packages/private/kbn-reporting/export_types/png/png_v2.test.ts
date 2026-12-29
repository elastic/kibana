/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';
import type { Writable } from 'stream';

import { coreMock, elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { CancellationToken } from '@kbn/reporting-common';
import type { LocatorParams } from '@kbn/reporting-common/types';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { JobParamsPNGV2, TaskPayloadPNGV2 } from '@kbn/reporting-export-types-png-common';
import { createMockConfigSchema } from '@kbn/reporting-mocks-server';
import { cryptoFactory } from '@kbn/reporting-server';
import { createMockScreenshottingStart } from '@kbn/screenshotting-plugin/server/mock';
import type { CaptureResult } from '@kbn/screenshotting-plugin/server/screenshots';
import { PngExportType } from '.';
import { DEFAULT_PNG_DIMENSIONS } from './png_v2';
import type { FakeRawRequest, KibanaRequest } from '@kbn/core/server';

let content: string;
let mockPngExportType: PngExportType;
let stream: jest.Mocked<Writable>;

const cancellationToken = new CancellationToken();
const taskInstanceFields = { startedAt: null, retryAt: null };
const mockLogger = loggingSystemMock.createLogger();

const mockEncryptionKey = 'abcabcsecuresecret';
const encryptHeaders = async (headers: Record<string, string>) => {
  const crypto = cryptoFactory(mockEncryptionKey);
  return await crypto.encrypt(headers);
};

const fakeRawRequest: FakeRawRequest = {
  headers: {
    authorization: `ApiKey skdjtq4u543yt3rhewrh`,
  },
};

let encryptedHeaders: string;

const screenshottingMock = createMockScreenshottingStart();
const getScreenshotsSpy = jest.spyOn(screenshottingMock, 'getScreenshots');
const testContent = 'raw string from get_screenhots';
const getBasePayload = (baseObj: unknown) => baseObj as TaskPayloadPNGV2;

beforeEach(async () => {
  content = '';
  stream = { write: jest.fn((chunk) => (content += chunk)) } as unknown as typeof stream;

  const configType = createMockConfigSchema({ encryptionKey: mockEncryptionKey });
  const context = coreMock.createPluginInitializerContext(configType);

  const mockCoreSetup = coreMock.createSetup();
  const mockCoreStart = coreMock.createStart();

  encryptedHeaders = await encryptHeaders({});

  mockPngExportType = new PngExportType(mockCoreSetup, configType, mockLogger, context);
  mockPngExportType.setup({});
  mockPngExportType.start({
    esClient: elasticsearchServiceMock.createClusterClient(),
    savedObjects: mockCoreStart.savedObjects,
    uiSettings: mockCoreStart.uiSettings,
    screenshotting: screenshottingMock,
    licensing: licensingMock.createStart(),
  });

  getScreenshotsSpy.mockImplementation((opts) => {
    const { logger } = opts;
    logger?.get('screenshotting');
    return Rx.of({
      metrics: { cpu: 0 },
      results: [{ screenshots: [{ data: Buffer.from(testContent) }] }] as CaptureResult['results'],
    });
  });
});

test(`passes browserTimezone to getScreenshots`, async () => {
  const browserTimezone = 'UTC';
  await mockPngExportType.runTask({
    jobId: 'pngJobId',
    request: fakeRawRequest as unknown as KibanaRequest,
    payload: getBasePayload({
      forceNow: 'test',
      layout: { dimensions: {} },
      locatorParams: [],
      browserTimezone,
      headers: encryptedHeaders,
    }),
    taskInstanceFields,
    cancellationToken,
    stream,
  });

  expect(getScreenshotsSpy).toHaveBeenCalledWith(
    expect.objectContaining({ browserTimezone: 'UTC' })
  );
});

test(`returns content_type of application/png`, async () => {
  const { content_type: contentType } = await mockPngExportType.runTask({
    jobId: 'pngJobId',
    request: fakeRawRequest as unknown as KibanaRequest,
    payload: getBasePayload({
      layout: { dimensions: {} },
      locatorParams: [{ version: 'test', id: 'test' }] as LocatorParams[],
      headers: encryptedHeaders,
    }),
    taskInstanceFields,
    cancellationToken,
    stream,
  });
  expect(contentType).toBe('image/png');
});

test(`returns buffer content base64 encoded`, async () => {
  await mockPngExportType.runTask({
    jobId: 'pngJobId',
    request: fakeRawRequest as unknown as KibanaRequest,
    payload: getBasePayload({
      layout: { dimensions: {} },
      locatorParams: [{ version: 'test', id: 'test' }] as LocatorParams[],
      headers: encryptedHeaders,
    }),
    taskInstanceFields,
    cancellationToken,
    stream,
  });

  expect(content).toEqual(testContent);
});

test(`screenshotting plugin uses the logger provided by the PNG export-type`, async () => {
  const logSpy = jest.spyOn(mockLogger, 'get');

  await mockPngExportType.runTask({
    jobId: 'pngJobId',
    request: fakeRawRequest as unknown as KibanaRequest,
    payload: getBasePayload({
      layout: { dimensions: {} },
      locatorParams: [{ version: 'test', id: 'test' }] as LocatorParams[],
      headers: encryptedHeaders,
    }),
    taskInstanceFields,
    cancellationToken,
    stream,
  });

  expect(logSpy).toHaveBeenCalledWith('screenshotting');
});

describe('layout dimensions', () => {
  const runWithLayout = (layout: unknown) =>
    mockPngExportType.runTask({
      jobId: 'pngJobId',
      request: fakeRawRequest as unknown as KibanaRequest,
      payload: getBasePayload({
        layout,
        locatorParams: [{ version: 'test', id: 'test' }] as LocatorParams[],
        headers: encryptedHeaders,
      }),
      taskInstanceFields,
      cancellationToken,
      stream,
    });

  test(`captures at the job's own dimensions when it has them`, async () => {
    await runWithLayout({ dimensions: { width: 800, height: 600 } });

    expect(getScreenshotsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        layout: expect.objectContaining({
          id: 'preserve_layout',
          dimensions: { width: 800, height: 600 },
        }),
      })
    );
  });

  test.each([
    ['a layout without dimensions', { id: 'preserve_layout' }],
    ['no layout', undefined],
  ])(`falls back to the default dimensions for %s, with a warning`, async (_label, layout) => {
    const warnSpy = jest.spyOn(mockLogger, 'warn');

    const { content_type: contentType } = await runWithLayout(layout);

    expect(contentType).toBe('image/png');
    expect(getScreenshotsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        layout: expect.objectContaining({
          id: 'preserve_layout',
          dimensions: DEFAULT_PNG_DIMENSIONS,
        }),
      })
    );
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/no layout dimensions/));
  });
});

describe('createJob locatorParams', () => {
  const locator = { id: 'DASHBOARD_APP_LOCATOR', version: '9.7.0', params: { dashboardId: 'd1' } };
  const createJob = (locatorParams: unknown) =>
    mockPngExportType.createJob({
      browserTimezone: 'UTC',
      layout: { id: 'preserve_layout' },
      objectType: 'dashboard',
      title: 'test',
      version: '9.7.0',
      locatorParams,
    } as unknown as JobParamsPNGV2);

  test('wraps a single locator in the stored array', async () => {
    expect((await createJob(locator)).locatorParams).toEqual([locator]);
  });

  /** API callers send PNG v2 an array as PDF v2 takes; stored as-is it never opens the page. */
  test('accepts a one-item locator array as that locator', async () => {
    expect((await createJob([locator])).locatorParams).toEqual([locator]);
  });

  test.each([
    ['missing', undefined],
    ['an empty array', []],
    ['an array of two', [locator, locator]],
    ['a nested array', [[locator]]],
    ['a locator without an id', { params: {} }],
    ['a locator without params', { id: 'DASHBOARD_APP_LOCATOR' }],
    ['a string', 'DASHBOARD_APP_LOCATOR'],
  ])('rejects locatorParams that are %s with a 400', async (_label, locatorParams) => {
    await expect(createJob(locatorParams)).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 400 },
    });
  });
});
