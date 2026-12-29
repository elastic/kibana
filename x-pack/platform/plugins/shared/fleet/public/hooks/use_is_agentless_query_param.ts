/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';

import { IS_AGENTLESS_QUERY_PARAM } from '../../common/constants';

/**
 * Reads the `isAgentless=true` detect-before-read hint from the current URL.
 */
export const useIsAgentlessQueryParam = (): boolean => {
  const { search } = useLocation();
  return useMemo(
    () => new URLSearchParams(search).get(IS_AGENTLESS_QUERY_PARAM) === 'true',
    [search]
  );
};
