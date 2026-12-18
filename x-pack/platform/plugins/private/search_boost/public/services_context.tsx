/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { createContext, useContext } from 'react';
import type { SearchBoostServices } from './types';

const ServicesContext = createContext<SearchBoostServices | undefined>(undefined);

export const SearchBoostServicesProvider = ({
  services,
  children,
}: {
  services: SearchBoostServices;
  children: ReactNode;
}) => <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;

export const useSearchBoostServices = (): SearchBoostServices => {
  const services = useContext(ServicesContext);
  if (!services) {
    throw new Error('useSearchBoostServices must be used within SearchBoostServicesProvider');
  }
  return services;
};
