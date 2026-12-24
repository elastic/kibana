/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { ScreenshotModePluginSetup } from '@kbn/screenshot-mode-plugin/server';
import type { ConfigType } from '@kbn/screenshotting-server';
import type * as puppeteer from 'puppeteer';
import type { Size } from '../../../common/layout';
import { PreserveLayout } from '../../layouts/preserve_layout';
import { HeadlessChromiumDriver } from './driver';

describe('chromium driver', () => {
  let mockConfig: ConfigType;
  let mockLogger: Logger;
  let mockScreenshotModeSetup: ScreenshotModePluginSetup;
  let mockPage: puppeteer.Page;

  const mockBasePath = '/kibanaTest1';

  beforeEach(() => {
    mockLogger = { debug: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as Logger;
    mockLogger.get = () => mockLogger;

    mockConfig = {
      enabled: true,
      networkPolicy: {
        enabled: false,
        rules: [],
      },
      browser: {
        autoDownload: false,
        chromium: { proxy: { enabled: false } },
      },
      capture: {
        timeouts: {
          openUrl: 60000,
          waitForElements: 60000,
          renderComplete: 60000,
        },
        zoom: 2,
      },
      poolSize: 1,
    };

    mockPage = {
      screenshot: jest.fn().mockResolvedValue(`you won't believe this one weird screenshot`),
      evaluate: jest.fn(),
    } as unknown as puppeteer.Page;

    mockScreenshotModeSetup = {
      setScreenshotContext: jest.fn(),
      setScreenshotModeEnabled: jest.fn(),
      isScreenshotMode: jest.fn(),
    };
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('return screenshot with preserve layout option', async () => {
    const driver = new HeadlessChromiumDriver(
      mockScreenshotModeSetup,
      mockConfig,
      mockBasePath,
      mockPage
    );

    const result = await driver.screenshot({
      elementPosition: {
        boundingClientRect: { top: 200, left: 10, height: 10, width: 100 },
        scroll: { x: 100, y: 300 },
      },
      layout: new PreserveLayout({ width: 16, height: 16 }),
    });

    expect(result).toEqual(Buffer.from(`you won't believe this one weird screenshot`, 'base64'));
  });

  it('add error to screenshot contents', async () => {
    const driver = new HeadlessChromiumDriver(
      mockScreenshotModeSetup,
      mockConfig,
      mockBasePath,
      mockPage
    );

    // @ts-expect-error spy on non-public class method
    const testSpy = jest.spyOn(driver, 'injectScreenshottingErrorHeader');

    const result = await driver.screenshot({
      elementPosition: {
        boundingClientRect: { top: 200, left: 10, height: 10, width: 100 },
        scroll: { x: 100, y: 300 },
      },
      layout: new PreserveLayout({} as Size),
      error: new Error(`Here's the fake error!`),
    });

    expect(testSpy.mock.lastCall).toMatchInlineSnapshot(`
      Array [
        [Error: Here's the fake error!],
        "[data-shared-items-container]",
      ]
    `);
    expect(result).toEqual(Buffer.from(`you won't believe this one weird screenshot`, 'base64'));
  });

  it('sets the PDF image size', async () => {
    const driver = new HeadlessChromiumDriver(
      mockScreenshotModeSetup,
      mockConfig,
      mockBasePath,
      mockPage
    );

    const layout = new PreserveLayout({} as Size);

    const testSpy = jest.spyOn(layout, 'setPdfImageSize');

    await driver.screenshot({
      elementPosition: {
        boundingClientRect: { top: 200, left: 10, height: 10, width: 100 },
        scroll: { x: 100, y: 300 },
      },
      layout,
    });

    expect(testSpy).toHaveBeenCalledTimes(1);
    expect(testSpy).toHaveBeenCalledWith({ height: 10, width: 100 });
  });

  describe('browser exit', () => {
    beforeEach(() => {
      // Puppeteer keeps reporting the page as open when the browser dies
      mockPage.isClosed = jest.fn().mockReturnValue(false);
    });

    const createDriver = () =>
      new HeadlessChromiumDriver(mockScreenshotModeSetup, mockConfig, mockBasePath, mockPage);

    it('reports the page as open while the browser is running', () => {
      expect(createDriver().isPageOpen()).toBe(true);
    });

    it('reports the page as closed once the browser exits', () => {
      const driver = createDriver();

      driver.onBrowserExit(new Error('browser exited'));

      expect(driver.isPageOpen()).toBe(false);
    });

    it('emits the first exit error only', () => {
      const driver = createDriver();
      const exitErrors: Error[] = [];
      driver.browserExit$.subscribe((error) => exitErrors.push(error));

      const firstError = new Error('page crashed');
      driver.onBrowserExit(firstError);
      driver.onBrowserExit(new Error('browser disconnected'));

      expect(exitErrors).toEqual([firstError]);
    });

    it('does not report an exit once Kibana closes the browser itself', () => {
      const driver = createDriver();
      const exitErrors: Error[] = [];
      driver.browserExit$.subscribe((error) => exitErrors.push(error));

      driver.onIntentionalClose();
      driver.onBrowserExit(new Error('browser disconnected'));

      expect(exitErrors).toEqual([]);
      expect(driver.isClosedIntentionally()).toBe(true);
    });

    it('reports the page as closed once Kibana starts closing the browser itself', () => {
      const driver = createDriver();

      // the browser has not disconnected yet
      driver.onIntentionalClose();

      expect(driver.isPageOpen()).toBe(false);
    });
  });
});
