/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { AiIndexCreatedLocationState } from '../ai_index_created_location_state';
import { useKibana } from './use_kibana';

export type ContextEngineLocationState = AiIndexCreatedLocationState;

const buildPath = (path: string, params?: Record<string, string>): string => {
  const queryParams = new URLSearchParams(params);
  return queryParams.size ? `${path}?${queryParams}` : path;
};

export const useNavigation = () => {
  const {
    services: {
      application,
      host: { appId, basePath },
    },
  } = useKibana();

  const createContextEngineUrl = useCallback(
    (path: string, params?: Record<string, string>): string =>
      application.getUrlForApp(appId, { path: `${basePath}${buildPath(path, params)}` }),
    [application, appId, basePath]
  );

  const navigateToContextEngine = useCallback(
    (path: string, params?: Record<string, string>, state?: ContextEngineLocationState): void => {
      application.navigateToApp(appId, {
        path: `${basePath}${buildPath(path, params)}`,
        ...(state !== undefined ? { state } : {}),
      });
    },
    [application, appId, basePath]
  );

  return { createContextEngineUrl, navigateToContextEngine };
};
