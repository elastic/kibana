/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useHistory } from 'react-router-dom';

export const ON_DEMAND_RUNS_PATH = '/on_demand' as const;

export interface AppLinkProps {
  href: string;
  onClick: (event: React.MouseEvent) => void;
}

/** Link props for an in-app route that keep modifier-clicks (new tab) working. */
export const useAppLink = (onNavigate?: () => void) => {
  const history = useHistory();
  return (pathname: string, search = ''): AppLinkProps => ({
    href: history.createHref({ pathname, search }),
    onClick: (event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
        return;
      }
      event.preventDefault();
      history.push({ pathname, search });
      onNavigate?.();
    },
  });
};

/** Search string for the experiments list filtered to one Buildkite build's scores. */
export const toBuildResultsSearch = (buildId: string): string =>
  `?build_id=${encodeURIComponent(buildId)}`;
