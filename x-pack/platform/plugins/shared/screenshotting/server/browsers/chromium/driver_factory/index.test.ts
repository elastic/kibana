/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type { ScreenshotModePluginSetup } from '@kbn/screenshot-mode-plugin/server';
import type { ConfigType } from '@kbn/screenshotting-server';
import * as puppeteer from 'puppeteer';
import * as Rx from 'rxjs';
import { mergeMap, take } from 'rxjs';
import { EventEmitter } from 'events';
import { request } from 'http';
import { PassThrough } from 'stream';
import { DEFAULT_VIEWPORT, HeadlessChromiumDriverFactory } from '.';
import { errors } from '../../../../common';

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

jest.mock('puppeteer');

describe('HeadlessChromiumDriverFactory', () => {
  const path = 'path/to/headless_shell';
  const config = {
    networkPolicy: { enabled: true, rules: [{ allow: true }] },
    browser: {
      chromium: {
        proxy: {},
      },
    },
  } as ConfigType;
  let logger: Logger;
  let screenshotMode: ScreenshotModePluginSetup;
  let factory: HeadlessChromiumDriverFactory;
  let mockBrowser: puppeteer.Browser;

  beforeEach(async () => {
    logger = loggerMock.create();

    screenshotMode = {} as unknown as ScreenshotModePluginSetup;

    let pageClosed = false;

    mockBrowser = {
      newPage: jest.fn().mockResolvedValue({
        target: jest.fn(() => ({
          createCDPSession: jest.fn().mockResolvedValue({
            send: jest.fn(),
          }),
        })),
        emulateTimezone: jest.fn(),
        setDefaultTimeout: jest.fn(),
        isClosed: jest.fn(() => {
          return pageClosed;
        }),
      }),
      close: jest.fn(() => {
        pageClosed = true;
      }),
      process: jest.fn(),
    } as unknown as puppeteer.Browser;
    jest.spyOn(puppeteer, 'launch').mockResolvedValue(mockBrowser);

    factory = new HeadlessChromiumDriverFactory(screenshotMode, config, logger, path, '');
    jest.spyOn(factory, 'getBrowserLogger').mockReturnValue(Rx.EMPTY);
    jest.spyOn(factory, 'getProcessLogger').mockReturnValue(Rx.EMPTY);
    jest.spyOn(factory, 'getPageExit').mockReturnValue(Rx.EMPTY);
  });

  describe('network guard', () => {
    const launchArgs = () => (puppeteer.launch as jest.Mock).mock.lastCall[0].args as string[];
    const guardedConfig = {
      networkPolicy: {
        enabled: true,
        rules: [{ allow: false, host: '127.0.0.1' }, { allow: true }],
      },
      browser: { chromium: { proxy: { enabled: false } } },
    } as ConfigType;

    const open = async (testConfig: ConfigType, trustedHosts?: string[]) => {
      const guarded = new HeadlessChromiumDriverFactory(
        screenshotMode,
        testConfig,
        logger,
        path,
        ''
      );
      jest.spyOn(guarded, 'getBrowserLogger').mockReturnValue(Rx.EMPTY);
      jest.spyOn(guarded, 'getProcessLogger').mockReturnValue(Rx.EMPTY);
      jest.spyOn(guarded, 'getPageExit').mockReturnValue(Rx.EMPTY);
      const subscription = guarded
        .createPage({ openUrlTimeout: 1000, defaultViewport: DEFAULT_VIEWPORT, trustedHosts })
        .subscribe();
      await flushPromises();
      await flushPromises();
      return subscription;
    };

    it('sends Chromium through the guard, except for the trusted hosts, when there are host rules', async () => {
      const subscription = await open(guardedConfig, ['localhost:5601']);

      expect(launchArgs()).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^--proxy-server=http:\/\/127\.0\.0\.1:\d+$/),
          '--proxy-bypass-list=<-loopback>,localhost:5601',
        ])
      );
      subscription.unsubscribe();
    });

    it('fails the screenshots when the guard refuses a connection', async () => {
      const guarded = new HeadlessChromiumDriverFactory(
        screenshotMode,
        guardedConfig,
        logger,
        path,
        ''
      );
      jest.spyOn(guarded, 'getBrowserLogger').mockReturnValue(Rx.EMPTY);
      jest.spyOn(guarded, 'getProcessLogger').mockReturnValue(Rx.EMPTY);
      jest.spyOn(guarded, 'getPageExit').mockReturnValue(Rx.EMPTY);
      const onError = jest.fn();
      const subscription = guarded
        .createPage({ openUrlTimeout: 1000, defaultViewport: DEFAULT_VIEWPORT })
        .pipe(mergeMap(({ error$ }) => error$))
        .subscribe({ error: onError });
      await flushPromises();
      await flushPromises();
      const guardPort = Number(
        launchArgs()
          .find((arg) => arg.startsWith('--proxy-server='))
          ?.split(':')
          .pop()
      );

      // The failure closes the guard, which can drop this connection before it is answered.
      await new Promise<void>((resolve) => {
        const req = request({
          host: '127.0.0.1',
          port: guardPort,
          method: 'CONNECT',
          path: '127.0.0.1:9999',
        });
        req.once('connect', (_res, socket) => {
          socket.destroy();
          resolve();
        });
        req.once('error', () => resolve());
        req.end();
      });

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Received disallowed outgoing URL [127.0.0.1:9999]'),
        })
      );
      subscription.unsubscribe();
    });

    it('does not use the guard when the rules have no host', async () => {
      const subscription = await open(config);

      expect(launchArgs().some((arg) => arg.startsWith('--proxy-server'))).toBe(false);
      subscription.unsubscribe();
    });

    it('does not use the guard when the network policy is disabled', async () => {
      const subscription = await open({
        ...guardedConfig,
        networkPolicy: { ...guardedConfig.networkPolicy, enabled: false },
      });

      expect(launchArgs().some((arg) => arg.startsWith('--proxy-server'))).toBe(false);
      subscription.unsubscribe();
    });

    it('leaves the configured proxy in charge when one is enabled', async () => {
      const subscription = await open({
        ...guardedConfig,
        browser: {
          chromium: { proxy: { enabled: true, server: 'http://proxy.test:3128', bypass: [] } },
        },
      } as unknown as ConfigType);

      expect(launchArgs()).toContain('--proxy-server=http://proxy.test:3128');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('not with the address it resolves to')
      );
      subscription.unsubscribe();
    });

    it('does not warn about the proxy when the guard is in use', async () => {
      const subscription = await open(guardedConfig);

      expect(logger.warn).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });
  });

  describe('createPage', () => {
    it('emits an error and closes the browser when the browser dies right after launch', async () => {
      (mockBrowser.newPage as jest.Mock).mockRejectedValueOnce(
        new Error('Protocol error (Target.createTarget): Target closed')
      );

      await expect(
        Rx.firstValueFrom(
          factory
            .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
            .pipe(Rx.timeout({ first: 1000 }))
        )
      ).rejects.toThrow(/Target closed/);
      expect(mockBrowser.close).toHaveBeenCalled();
    });

    it('waits for the browser to close before erroring when page setup fails', async () => {
      let resolveClose = () => {};
      (mockBrowser.close as jest.Mock).mockImplementationOnce(
        () => new Promise<void>((resolve) => (resolveClose = resolve))
      );
      (mockBrowser.newPage as jest.Mock).mockRejectedValueOnce(new Error('Target closed'));
      const onError = jest.fn();

      factory
        .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
        .subscribe({ error: onError });
      await flushPromises();

      expect(mockBrowser.close).toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();

      resolveClose();
      await flushPromises();

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/Target closed/) })
      );
    });

    it('kills the browser if it does not close after page setup fails', async () => {
      jest.useFakeTimers();
      try {
        const kill = jest.fn();
        (mockBrowser.process as jest.Mock).mockReturnValue({ stdio: [], kill });
        (mockBrowser.close as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
        (mockBrowser.newPage as jest.Mock).mockRejectedValueOnce(new Error('Target closed'));
        const onError = jest.fn();

        factory
          .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
          .subscribe({ error: onError });
        await jest.advanceTimersByTimeAsync(0);
        expect(onError).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(5000);

        expect(kill).toHaveBeenCalledWith('SIGKILL');
        expect(onError).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('errors error$ when the browser disconnects', async () => {
      (factory.getPageExit as jest.Mock).mockRestore();
      const browserEvents = new EventEmitter();
      Object.assign(mockBrowser, {
        addListener: browserEvents.addListener.bind(browserEvents),
        removeListener: browserEvents.removeListener.bind(browserEvents),
      });
      Object.assign(await mockBrowser.newPage(), { on: jest.fn(), off: jest.fn() });

      // The page stays in use: unsubscribing closes the browser, and a browser that Kibana closes
      // itself is not reported as an error.
      const page$ = factory
        .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
        .pipe(Rx.shareReplay({ bufferSize: 1, refCount: true }));
      const subscription = page$.subscribe();

      const { error$ } = await Rx.firstValueFrom(page$);
      const errored = Rx.firstValueFrom(error$.pipe(Rx.timeout({ first: 1000 })));
      browserEvents.emit('disconnected');

      await expect(errored).rejects.toThrow('Browser was closed unexpectedly');
      subscription.unsubscribe();
    });

    it('handles EPIPE errors on the browser pipes after puppeteer has stopped listening', async () => {
      const pipeWrite = new PassThrough();
      const pipeRead = new PassThrough();
      (mockBrowser.process as jest.Mock).mockReturnValue({
        stdio: [null, null, null, pipeWrite, pipeRead],
      });
      const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      // With no listener, emit('error') throws (an uncaughtException in production).
      expect(pipeWrite.listenerCount('error')).toBe(0);

      await Rx.firstValueFrom(
        factory.createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
      );

      expect(() => pipeWrite.emit('error', epipe)).not.toThrow();
      expect(() => pipeRead.emit('error', epipe)).not.toThrow();
    });

    it('returns browser driver, error observable, and close callback', async () => {
      await expect(
        factory
          .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
          .pipe(take(1))
          .toPromise()
      ).resolves.toEqual(
        expect.objectContaining({
          driver: expect.anything(),
          error$: expect.anything(),
          close: expect.anything(),
        })
      );
    });

    it('rejects if Puppeteer launch fails', async () => {
      jest.spyOn(puppeteer, 'launch').mockRejectedValue(`Puppeteer Launch mock fail.`);

      await expect(() =>
        factory
          .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
          .pipe(take(1))
          .toPromise()
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Error spawning Chromium browser! Puppeteer Launch mock fail."`
      );
    });

    describe('close behaviour', () => {
      it('does not allow close to be called on the browse more than once', async () => {
        await Rx.firstValueFrom(
          factory.createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT }).pipe(
            take(1),
            mergeMap(async ({ close }) => {
              expect(mockBrowser.close).not.toHaveBeenCalled();
              await close().toPromise();
              await close().toPromise();
              expect(mockBrowser.close).toHaveBeenCalledTimes(1);
            })
          )
        );
        // Check again, after the observable completes
        expect(mockBrowser.close).toHaveBeenCalledTimes(1);
      });
    });

    describe('browser exit', () => {
      type CreatePageResult = Rx.ObservedValueOf<
        ReturnType<HeadlessChromiumDriverFactory['createPage']>
      >;

      let browserEvents: EventEmitter;
      let pageEvents: EventEmitter;
      let devToolsSend: jest.Mock;
      let subscription: Rx.Subscription | undefined;

      // keeps the page in use, as unsubscribing closes the browser
      const createPage = () =>
        new Promise<CreatePageResult>((resolve, reject) => {
          subscription = factory
            .createPage({ openUrlTimeout: 0, defaultViewport: DEFAULT_VIEWPORT })
            .subscribe({ next: resolve, error: reject });
        });

      const getMetricsRequests = () =>
        devToolsSend.mock.calls.filter(([method]) => method === 'Performance.getMetrics');

      beforeEach(() => {
        browserEvents = new EventEmitter();
        pageEvents = new EventEmitter();
        devToolsSend = jest.fn().mockResolvedValue({ metrics: [] });

        const mockPage = Object.assign(pageEvents, {
          target: () => ({ createCDPSession: async () => ({ send: devToolsSend }) }),
          emulateTimezone: jest.fn(),
          setDefaultTimeout: jest.fn(),
          // Puppeteer keeps reporting the page as open when the browser dies
          isClosed: jest.fn().mockReturnValue(false),
        });
        mockBrowser = Object.assign(browserEvents, {
          newPage: jest.fn().mockResolvedValue(mockPage),
          // closing the browser disconnects it
          close: jest.fn(async () => {
            browserEvents.emit('disconnected');
          }),
          process: jest.fn(),
        }) as unknown as puppeteer.Browser;
        jest.spyOn(puppeteer, 'launch').mockResolvedValue(mockBrowser);

        jest.mocked(factory.getPageExit).mockRestore();
      });

      afterEach(() => {
        subscription?.unsubscribe();
      });

      it('fails with a closed browser error when the browser disconnects', async () => {
        const { driver, error$ } = await createPage();
        const error = Rx.firstValueFrom(error$);

        browserEvents.emit('disconnected');

        await expect(error).rejects.toBeInstanceOf(errors.BrowserClosedUnexpectedly);
        await expect(error).rejects.toMatchInlineSnapshot(
          `[Error: Browser was closed unexpectedly! Check the server logs for more info.]`
        );
        expect(driver.isPageOpen()).toBe(false);
      });

      it('fails with a closed browser error when the page crashes', async () => {
        const { driver, error$ } = await createPage();
        const error = Rx.firstValueFrom(error$);

        pageEvents.emit('error', new Error('Page crashed!'));

        await expect(error).rejects.toBeInstanceOf(errors.BrowserClosedUnexpectedly);
        await expect(error).rejects.toMatchInlineSnapshot(
          `[Error: Browser page crashed unexpectedly! Check the server logs for more info.]`
        );
        expect(driver.isPageOpen()).toBe(false);
      });

      it('reports the browser exit to a subscriber of the driver', async () => {
        const { driver } = await createPage();
        const exitErrors: Error[] = [];
        driver.browserExit$.subscribe((error) => exitErrors.push(error));

        browserEvents.emit('disconnected');

        expect(exitErrors).toHaveLength(1);
        expect(exitErrors[0]).toBeInstanceOf(errors.BrowserClosedUnexpectedly);
      });

      it('does not fail when the browser is closed by the close callback', async () => {
        const { driver, error$, close } = await createPage();
        const onError = jest.fn();
        error$.subscribe({ error: onError });

        await Rx.lastValueFrom(close());

        expect(mockBrowser.close).toHaveBeenCalledTimes(1);
        expect(onError).not.toHaveBeenCalled();
        expect(driver.isPageOpen()).toBe(false);
        expect(driver.isClosedIntentionally()).toBe(true);
      });

      it('does not fail when the browser disconnects while the close callback waits for the metrics', async () => {
        const { driver, error$, close } = await createPage();
        const onError = jest.fn();
        error$.subscribe({ error: onError });
        devToolsSend.mockReturnValue(new Promise(() => {}));

        const closed = Rx.lastValueFrom(close());
        // Puppeteer closes the browser itself when Kibana is stopping
        browserEvents.emit('disconnected');
        await closed;

        expect(onError).not.toHaveBeenCalled();
        expect(driver.isClosedIntentionally()).toBe(true);
      });

      it('does not mark a browser that died as closed intentionally', async () => {
        const { driver } = await createPage();

        browserEvents.emit('disconnected');

        expect(driver.isClosedIntentionally()).toBe(false);
      });

      it('collects the metrics when closing a running browser', async () => {
        const { close } = await createPage();

        const { metrics } = await Rx.lastValueFrom(close());

        expect(getMetricsRequests()).toHaveLength(2);
        expect(metrics).toBeDefined();
      });

      it('closes the browser without requesting metrics from a crashed page', async () => {
        const { close } = await createPage();
        pageEvents.emit('error', new Error('Page crashed!'));

        const { metrics } = await Rx.lastValueFrom(close());

        expect(getMetricsRequests()).toHaveLength(1);
        expect(metrics).toBeUndefined();
        expect(mockBrowser.close).toHaveBeenCalledTimes(1);
      });

      it('closes the browser when the page crashes while the metrics request is pending', async () => {
        const { close } = await createPage();
        // a crashed page leaves the request pending
        devToolsSend.mockReturnValue(new Promise(() => {}));

        const closed = Rx.lastValueFrom(close());
        pageEvents.emit('error', new Error('Page crashed!'));
        const { metrics } = await closed;

        expect(getMetricsRequests()).toHaveLength(2);
        expect(metrics).toBeUndefined();
        expect(mockBrowser.close).toHaveBeenCalledTimes(1);
      });
    });
  });
});
