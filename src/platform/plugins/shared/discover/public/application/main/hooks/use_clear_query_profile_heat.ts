/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect } from 'react';
import { clearQueryProfileHeat } from '@kbn/data-plugin/public';
import { FetchStatus } from '../../types';

/**
 * Takes the shares of the commands off the editor of a tab when its query runs again, since they
 * describe the run before. The editors of other tabs keep theirs. The profile view puts them back, from a new profile, when the user asks.
 */
export const useClearQueryProfileHeatOnFetch = (tabId: string, fetchStatus: FetchStatus): void => {
  useEffect(() => {
    if (fetchStatus === FetchStatus.LOADING) {
      clearQueryProfileHeat(tabId);
    }
  }, [tabId, fetchStatus]);
};
