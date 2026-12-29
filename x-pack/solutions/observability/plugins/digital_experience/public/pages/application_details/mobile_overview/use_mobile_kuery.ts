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
 * The URL param of each mobile tab's KQL query. The Sessions, Crashes and Network tabs have their
 * own. The Crashes and Network tabs read the crash group summaries and the request spans, whose
 * fields are not the session summaries' the Overview reads. The Sessions tab reads a term with no
 * field as a part of a session ID, user, install ID or device, where the Overview reads it as a
 * whole value, so one query would mean two things if the tabs shared it.
 */
export const MOBILE_KUERY_PARAMS = {
  overview: 'kuery',
  sessions: 'sessionsKuery',
  crashes: 'crashesKuery',
  network: 'networkKuery',
} as const;

type OwnKueryTab = Exclude<keyof typeof MOBILE_KUERY_PARAMS, 'overview'>;

const hasOwnKuery = (tab: MobileApplicationTabId): tab is OwnKueryTab =>
  tab !== 'overview' && tab in MOBILE_KUERY_PARAMS;

/** The KQL query of a mobile tab from its URL param; `undefined` when unset or empty. */
export const useMobileKuery = (
  tab: MobileApplicationTabId
): { kuery: string | undefined; setKuery: (kuery: string) => void } => {
  const overview = useOverviewKuery();
  const { value: sessionsKuery } = useQueryParam(MOBILE_KUERY_PARAMS.sessions);
  const { value: crashesKuery } = useQueryParam(MOBILE_KUERY_PARAMS.crashes);
  const { value: networkKuery } = useQueryParam(MOBILE_KUERY_PARAMS.network);
  const updateUrlQuery = useUpdateUrlQuery();
  const ownTab = hasOwnKuery(tab) ? tab : undefined;
  const setKuery = useCallback(
    (next: string) => {
      if (ownTab) {
        updateUrlQuery({ [MOBILE_KUERY_PARAMS[ownTab]]: next.trim() || undefined });
      }
    },
    [updateUrlQuery, ownTab]
  );
  if (!ownTab) {
    return overview;
  }
  const ownKuery = { sessions: sessionsKuery, crashes: crashesKuery, network: networkKuery };
  return { kuery: ownKuery[ownTab], setKuery };
};
