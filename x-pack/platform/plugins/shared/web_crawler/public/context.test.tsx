/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { WebCrawlerProvider, getTelemetryId, useWebCrawlerServices } from './context';
import type { WebCrawlerServices } from './types';

describe('getTelemetryId', () => {
  it('namespaces the id of an element', () => {
    expect(getTelemetryId('webCrawl-start')).toBe('webCrawler-webCrawl-start');
  });
});

describe('useWebCrawlerServices', () => {
  it('returns the services the provider was given', () => {
    const services: WebCrawlerServices = {
      ...coreMock.createStart(),
      share: sharePluginMock.createStartContract(),
    };
    const wrapper = ({ children }: PropsWithChildren) => (
      <WebCrawlerProvider services={services}>{children}</WebCrawlerProvider>
    );

    const { result } = renderHook(() => useWebCrawlerServices(), { wrapper });

    expect(result.current).toBe(services);
  });

  it('throws outside a provider', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      expect(() => renderHook(() => useWebCrawlerServices())).toThrow(
        'useWebCrawlerServices must be called inside a <WebCrawlerProvider>'
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});
