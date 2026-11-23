/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, within } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { WEB_CRAWLS_PATH } from '../common/constants';
import { renderApp } from './application';
import { createWebCrawl } from './test_utils';
import type { WebCrawlerServices } from './types';

describe('renderApp', () => {
  let core: ReturnType<typeof coreMock.createStart>;
  let services: WebCrawlerServices;
  let element: HTMLElement;

  const render = () => {
    let unmount: (() => void) | undefined;
    act(() => {
      unmount = renderApp(services, element);
    });
    if (!unmount) {
      throw new Error('Rendering the crawls page returned no unmount');
    }
    return unmount;
  };

  const getListRequests = () =>
    core.http.get.mock.calls.filter(([path]) => String(path) === WEB_CRAWLS_PATH);

  beforeEach(() => {
    jest.clearAllMocks();
    core = coreMock.createStart();
    core.http.get.mockImplementation(async (path) =>
      String(path) === WEB_CRAWLS_PATH
        ? { crawls: [createWebCrawl({ status: 'completed', url: 'https://example.com' })] }
        : { results: [] }
    );
    services = { ...core, share: sharePluginMock.createStartContract() };
    element = document.createElement('div');
    document.body.appendChild(element);
  });

  afterEach(() => {
    element.remove();
  });

  it('renders the crawls page into the element with the services it was given', async () => {
    const unmount = render();

    const page = within(element);
    expect(page.getByRole('heading', { level: 1, name: 'Web crawls' })).toBeInTheDocument();
    expect(await page.findByRole('link', { name: /https:\/\/example\.com/ })).toBeInTheDocument();
    expect(core.rendering.addContext).toHaveBeenCalledTimes(1);

    act(() => unmount());
  });

  it('removes the page and requests nothing more once unmounted', async () => {
    core.http.get.mockImplementation(async (path) =>
      String(path) === WEB_CRAWLS_PATH ? { crawls: [createWebCrawl()] } : { results: [] }
    );
    const unmount = render();
    await within(element).findByRole('link', { name: /https:\/\/example\.com/ });

    act(() => unmount());
    const requestsAtUnmount = getListRequests().length;

    expect(element).toBeEmptyDOMElement();

    jest.useFakeTimers();
    try {
      act(() => {
        jest.advanceTimersByTime(60_000);
      });
    } finally {
      jest.useRealTimers();
    }

    expect(getListRequests()).toHaveLength(requestsAtUnmount);
  });
});
