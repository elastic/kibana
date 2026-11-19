/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { useHistory } from 'react-router-dom';
import type { Location } from 'history';
import { searchParamNames } from '../search_param_names';

/**
 * Removes the `sidebarCollapsed` URL param. The menu follows the shared pin state, so the hint no
 * longer applies.
 */
export const useStripSidebarCollapsedHint = (): void => {
  const history = useHistory();

  useEffect(() => {
    const stripHint = ({ pathname, search, hash, state }: Location) => {
      const searchParams = new URLSearchParams(search);
      if (!searchParams.has(searchParamNames.sidebarCollapsed)) {
        return;
      }
      searchParams.delete(searchParamNames.sidebarCollapsed);
      history.replace({ pathname, search: searchParams.toString(), hash, state });
    };

    stripHint(history.location);
    return history.listen(stripHint);
  }, [history]);
};
