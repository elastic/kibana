/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import type { AppMountParameters, CoreStart } from '@kbn/core/public';
import { ExplorerApp } from './components/explorer_app';

export const renderApp = (
  { http, rendering }: CoreStart,
  { element }: AppMountParameters
): (() => void) => {
  const root = createRoot(element);
  root.render(rendering.addContext(<ExplorerApp http={http} />));
  return () => root.unmount();
};
