/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useOverviewKuery } from '../../../hooks/use_overview_search';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';

/**
 * The URL param of each mobile tab's KQL query. The Crashes tab's is its own: it is read against
 * the crash group summaries, whose fields are not the session summaries' the Overview reads.
 */
export const MOBILE_KUERY_PARAMS = {
  overview: 'kuery',
  crashes: 'crashesKuery',
} as const;

/** The KQL query of a mobile tab from its URL param; `undefined` when unset or empty. */
export const useMobileKuery = (
  tab: MobileApplicationTabId
): { kuery: string | undefined; setKuery: (kuery: string) => void } => {
  const overview = useOverviewKuery();
  const { value: crashesKuery } = useQueryParam('crashesKuery');
  const updateUrlQuery = useUpdateUrlQuery();
  const setKuery = useCallback(
    (next: string) => updateUrlQuery({ [MOBILE_KUERY_PARAMS.crashes]: next.trim() || undefined }),
    [updateUrlQuery]
  );
  return tab === 'crashes' ? { kuery: crashesKuery, setKuery } : overview;
};
