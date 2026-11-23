/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import type { PropsWithChildren } from 'react';
import type { WebCrawlerServices } from './types';

const ServicesContext = createContext<WebCrawlerServices | null>(null);

export const WebCrawlerProvider = ({
  services,
  children,
}: PropsWithChildren<{ services: WebCrawlerServices }>) => (
  <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>
);

export const useWebCrawlerServices = (): WebCrawlerServices => {
  const services = useContext(ServicesContext);
  if (!services) {
    throw new Error('useWebCrawlerServices must be called inside a <WebCrawlerProvider>');
  }
  return services;
};

export const getTelemetryId = (suffix: string): string => `webCrawler-${suffix}`;
