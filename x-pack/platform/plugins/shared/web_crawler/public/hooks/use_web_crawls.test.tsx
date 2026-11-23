/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { WEB_CRAWLS_PATH } from '../../common/constants';
import type { WebCrawl } from '../../common/types';
import {
  createHttpError,
  createTestQueryClient,
  createWebCrawl,
  webCrawlerContextWrapper,
} from '../test_utils';
import { WEB_CRAWL_POLL_INTERVAL_MS, useWebCrawls } from './use_web_crawls';

const SETTLE_MS = 100;

const runningCrawl = createWebCrawl({ id: 'running-1' });
const completedCrawl = createWebCrawl({ id: 'completed-1', status: 'completed' });

describe('useWebCrawls', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;

  const createWrapper = () => {
    const queryClient = createTestQueryClient();
    const WebCrawlerContext = webCrawlerContextWrapper({ services: { http } });

    return ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>
        <WebCrawlerContext>{children}</WebCrawlerContext>
      </QueryClientProvider>
    );
  };

  const renderWebCrawls = () => renderHook(() => useWebCrawls(), { wrapper: createWrapper() });

  const mockList = (...crawls: WebCrawl[]) => http.get.mockResolvedValue({ crawls });

  const renderLoadedWebCrawls = async (...crawls: WebCrawl[]) => {
    mockList(...crawls);
    const rendered = renderWebCrawls();
    await waitFor(() => expect(rendered.result.current.isLoading).toBe(false));
    return rendered;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    http = httpServiceMock.createStartContract();
  });

  describe('listing', () => {
    it('is loading and empty until the list arrives', async () => {
      mockList(runningCrawl, completedCrawl);

      const { result } = renderWebCrawls();

      expect(result.current.isLoading).toBe(true);
      expect(result.current.crawls).toEqual([]);

      await waitFor(() => expect(result.current.crawls).toEqual([runningCrawl, completedCrawl]));
      expect(result.current.isLoading).toBe(false);
      expect(result.current.listErrorMessage).toBeUndefined();
      expect(http.get).toHaveBeenCalledWith(WEB_CRAWLS_PATH);
    });

    it("surfaces the server's message when the list cannot be loaded", async () => {
      http.get.mockRejectedValue(createHttpError('Crawl history is unavailable', 500));

      const { result } = renderWebCrawls();

      await waitFor(() =>
        expect(result.current.listErrorMessage).toBe('Crawl history is unavailable')
      );
      expect(result.current.crawls).toEqual([]);
      expect(result.current.isLoading).toBe(false);
    });

    it('falls back to the error message when the failure carries no body', async () => {
      http.get.mockRejectedValue(new Error('Network down'));

      const { result } = renderWebCrawls();

      await waitFor(() => expect(result.current.listErrorMessage).toBe('Network down'));
    });
  });

  describe('starting', () => {
    it('posts the request as given and refreshes the list', async () => {
      const { result } = await renderLoadedWebCrawls(completedCrawl);
      let resolveStart: (crawl: WebCrawl) => void = () => {};
      http.post.mockReturnValue(
        new Promise((resolve) => {
          resolveStart = resolve;
        })
      );
      mockList(runningCrawl, completedCrawl);
      const request = {
        url: 'https://example.com',
        maxDepth: 1,
        maxDocuments: 10,
        includePaths: ['/docs'],
        excludePaths: [],
        indexName: 'docs',
        seedUrls: ['https://docs.example.com/x,y'],
        sitemapUrls: [],
        fileExtensions: [],
      };

      act(() => {
        result.current.startCrawl(request);
      });

      await waitFor(() => expect(result.current.isStarting).toBe(true));
      await act(async () => {
        resolveStart(runningCrawl);
      });

      await waitFor(() => expect(result.current.crawls).toEqual([runningCrawl, completedCrawl]));
      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(WEB_CRAWLS_PATH, { body: JSON.stringify(request) });
      expect(result.current.isStarting).toBe(false);
      expect(result.current.startErrorMessage).toBeUndefined();
    });

    it("surfaces the server's message as a start error and leaves the list alone", async () => {
      const { result } = await renderLoadedWebCrawls(completedCrawl);
      http.post.mockRejectedValue(createHttpError('example.com is already being crawled', 409));

      act(() => {
        result.current.startCrawl({ url: 'https://example.com' });
      });

      await waitFor(() =>
        expect(result.current.startErrorMessage).toBe('example.com is already being crawled')
      );
      expect(result.current.actionErrorMessage).toBeUndefined();
      expect(result.current.listErrorMessage).toBeUndefined();
      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('stopping and deleting', () => {
    it('posts to the cancel path of the crawl, with its id encoded, and refreshes the list', async () => {
      const crawl = { ...runningCrawl, id: 'odd/id' };
      const { result } = await renderLoadedWebCrawls(crawl);
      const stoppingCrawl = { ...crawl, isStopping: true };
      http.post.mockResolvedValue(stoppingCrawl);
      mockList(stoppingCrawl);

      act(() => {
        result.current.stopCrawl('odd/id');
      });

      await waitFor(() => expect(result.current.crawls).toEqual([stoppingCrawl]));
      expect(http.post).toHaveBeenCalledWith(`${WEB_CRAWLS_PATH}/odd%2Fid/_cancel`);
      expect(result.current.actionErrorMessage).toBeUndefined();
    });

    it('deletes the crawl by its encoded id and refreshes the list', async () => {
      const { result } = await renderLoadedWebCrawls({ ...completedCrawl, id: 'odd/id' });
      http.delete.mockResolvedValue(undefined);
      mockList();

      act(() => {
        result.current.deleteCrawl('odd/id');
      });

      await waitFor(() => expect(result.current.crawls).toEqual([]));
      expect(http.delete).toHaveBeenCalledWith(`${WEB_CRAWLS_PATH}/odd%2Fid`);
      expect(result.current.actionErrorMessage).toBeUndefined();
    });

    it('reports the failure of the most recent action only, and leaves the list alone', async () => {
      const { result } = await renderLoadedWebCrawls(runningCrawl, completedCrawl);
      http.post.mockRejectedValue(createHttpError('Stop failed'));
      http.delete.mockRejectedValue(createHttpError('Delete failed'));

      act(() => {
        result.current.stopCrawl('running-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Stop failed'));
      expect(result.current.startErrorMessage).toBeUndefined();

      act(() => {
        result.current.deleteCrawl('completed-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Delete failed'));

      act(() => {
        result.current.stopCrawl('running-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Stop failed'));
      expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('clears the failure of one action once the other one succeeds', async () => {
      const { result } = await renderLoadedWebCrawls(runningCrawl, completedCrawl);
      http.post.mockRejectedValueOnce(createHttpError('Stop failed'));
      http.post.mockResolvedValue({ ...runningCrawl, isStopping: true });
      http.delete.mockResolvedValueOnce(undefined);
      http.delete.mockRejectedValue(createHttpError('Delete failed'));

      act(() => {
        result.current.stopCrawl('running-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Stop failed'));

      act(() => {
        result.current.deleteCrawl('completed-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBeUndefined());
      await waitFor(() => expect(result.current.isActing).toBe(false));

      act(() => {
        result.current.deleteCrawl('completed-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Delete failed'));

      act(() => {
        result.current.stopCrawl('running-1');
      });
      await waitFor(() => expect(result.current.actionErrorMessage).toBeUndefined());
    });

    it('keeps the action callbacks stable across renders', async () => {
      const { result, rerender } = await renderLoadedWebCrawls(completedCrawl);
      const { startCrawl, stopCrawl, deleteCrawl } = result.current;

      rerender();

      expect(result.current.startCrawl).toBe(startCrawl);
      expect(result.current.stopCrawl).toBe(stopCrawl);
      expect(result.current.deleteCrawl).toBe(deleteCrawl);
    });
  });

  describe('polling', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const advance = async (ms: number) => {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    };

    const settle = () => advance(SETTLE_MS);
    const advancePollInterval = () => advance(WEB_CRAWL_POLL_INTERVAL_MS);

    it('polls while any crawl is running and stops once none is', async () => {
      http.get
        .mockResolvedValueOnce({ crawls: [runningCrawl, completedCrawl] })
        .mockResolvedValueOnce({ crawls: [runningCrawl, completedCrawl] })
        .mockResolvedValue({
          crawls: [{ ...runningCrawl, status: 'canceled' }, completedCrawl],
        });

      const { result } = renderWebCrawls();

      await settle();
      expect(http.get).toHaveBeenCalledTimes(1);

      await advancePollInterval();
      expect(http.get).toHaveBeenCalledTimes(2);

      await advancePollInterval();
      expect(http.get).toHaveBeenCalledTimes(3);
      expect(result.current.crawls[0].status).toBe('canceled');

      await advancePollInterval();
      await advancePollInterval();
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('starts polling once a crawl was started', async () => {
      mockList(completedCrawl);
      const { result } = renderWebCrawls();
      await settle();
      await advancePollInterval();
      expect(http.get).toHaveBeenCalledTimes(1);

      http.post.mockResolvedValue(runningCrawl);
      mockList(runningCrawl, completedCrawl);
      act(() => {
        result.current.startCrawl({ url: 'https://example.com' });
      });
      await settle();
      expect(http.get).toHaveBeenCalledTimes(2);

      await advancePollInterval();
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('stops polling when the hook unmounts', async () => {
      mockList(runningCrawl);
      const { unmount } = renderWebCrawls();
      await settle();
      expect(http.get).toHaveBeenCalledTimes(1);

      unmount();
      await advancePollInterval();
      await advancePollInterval();

      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });
});
