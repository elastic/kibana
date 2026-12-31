/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { SharePublicStart } from '@kbn/share-plugin/public/plugin';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import React, { createContext, useContext } from 'react';
import type { Environment } from '../../../../common/environment_rt';
import type { RequestFlyoutConnection } from './types';

export interface RequestFlyoutFilters {
  environment: Environment;
  start: string;
  end: string;
  rangeFrom: string;
  rangeTo: string;
  /** A latency map selection, as KQL. Absent when the map narrows nothing. */
  kuery?: string;
}

/** Plugin services of the host (the APM app, or an embeddable) the flyout renders in. */
export interface RequestFlyoutDeps {
  core: CoreStart;
  share: SharePublicStart;
  lens?: LensPublicStart;
  dataViews?: DataViewsPublicPluginStart;
}

export interface RequestFlyoutContextValue {
  deps: RequestFlyoutDeps;
  connection: RequestFlyoutConnection;
  filters: RequestFlyoutFilters;
}

const RequestFlyoutContext = createContext<RequestFlyoutContextValue | null>(null);

export function RequestFlyoutContextProvider({
  value,
  children,
}: {
  value: RequestFlyoutContextValue | null;
  children: React.ReactNode;
}) {
  return <RequestFlyoutContext.Provider value={value}>{children}</RequestFlyoutContext.Provider>;
}

/** Present for an edge with metrics. Null for a direction that has none, so the flyout can stay mounted. */
export function useOptionalRequestFlyoutContext(): RequestFlyoutContextValue | null {
  return useContext(RequestFlyoutContext);
}

export function useRequestFlyoutContext(): RequestFlyoutContextValue {
  const ctx = useOptionalRequestFlyoutContext();
  if (!ctx) {
    throw new Error('useRequestFlyoutContext must be used within a RequestFlyoutContextProvider');
  }
  return ctx;
}
