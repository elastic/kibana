/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { POLICY_WATCHLIST_ID_PREFIX } from '../ai_security/policies/policy_watchlist';
import { v5 as uuidv5 } from 'uuid';

export const MAX_WATCHLIST_NAME_LENGTH = 256;
export const MAX_WATCHLIST_DESCRIPTION_LENGTH = 1000;

export const WATCHLISTS_URL = `/api/entity_analytics/watchlists` as const;

/**
 * POST: ensures prebuilt watchlists for the active space (idempotent).
 */
export const WATCHLISTS_PREBUILT_INSTALL_URL = `${WATCHLISTS_URL}/install` as const;
export const WATCHLISTS_MANAGEMENT_URL = `${WATCHLISTS_URL}/management` as const;
export const WATCHLISTS_DATA_SOURCE_URL = `${WATCHLISTS_URL}/{watchlist_id}/entity_source` as const;
export const WATCHLISTS_DATA_SOURCE_UPDATE_API_KEY_URL =
  `${WATCHLISTS_DATA_SOURCE_URL}/{id}/_update_api_key` as const;
export const WATCHLISTS_DATA_SOURCE_LIST_URL = `${WATCHLISTS_DATA_SOURCE_URL}/list` as const;
export const WATCHLISTS_SYNC_URL = `${WATCHLISTS_URL}/{watchlist_id}/sync` as const;
export const WATCHLISTS_INDICES_URL = `${WATCHLISTS_URL}/indices` as const;
export const WATCHLISTS_CSV_UPLOAD_URL = `${WATCHLISTS_URL}/{watchlist_id}/csv_upload` as const;
export const WATCHLISTS_PRIVILEGES_URL = `${WATCHLISTS_URL}/privileges` as const;
export const WATCHLISTS_ENTITIES_ASSIGN_URL =
  `${WATCHLISTS_URL}/{watchlist_id}/entities/assign` as const;
export const WATCHLISTS_ENTITIES_UNASSIGN_URL =
  `${WATCHLISTS_URL}/{watchlist_id}/entities/unassign` as const;

export const PRIVMON_BASE_INDEX_NAME = '.entity_analytics.monitoring';

const PRIVILEGED_USER_WATCHLIST_ID = 'privileged-user-monitoring-watchlist-id';
export const PRIVILEGED_USER_WATCHLIST_NAME = 'Privileged Users';

export const PRIVILEGED_USER_MODIFIER = 1.5;

/**
 * Names of the system (prebuilt) watchlists. User-created watchlists cannot use them: the UI and
 * the installer identify these watchlists by name. Keep in sync with `getPrebuiltWatchlists`.
 */
export const RESERVED_WATCHLIST_NAMES: readonly string[] = [PRIVILEGED_USER_WATCHLIST_NAME];

/** Saved object id for the prebuilt privileged-users watchlist in a given Kibana space. */
export const getPrivilegedUserWatchlistSavedObjectId = (namespace: string): string =>
  `${PRIVILEGED_USER_WATCHLIST_ID}-${namespace}`;

const PREBUILT_ENTITY_SOURCE_SO_ID_NAMESPACE = '1ca08187-09e0-4fb3-ac94-222f7cb1d535';

export const getPrebuiltEntitySourceSavedObjectId = (name: string, namespace: string): string =>
  uuidv5(`${name}-${namespace}`, PREBUILT_ENTITY_SOURCE_SO_ID_NAMESPACE);

export const PREBUILT_WATCHLIST_NAMES: Record<string, string> = {
  [PRIVILEGED_USER_WATCHLIST_ID]: i18n.translate(
    'xpack.securitySolution.entityAnalytics.watchlists.prebuiltPrivName',
    {
      defaultMessage: 'Privileged User',
    }
  ),
  [POLICY_WATCHLIST_ID_PREFIX]: i18n.translate(
    'xpack.securitySolution.entityAnalytics.watchlists.prebuiltAiPolicyFindingsName',
    {
      defaultMessage: 'AI policy findings',
    }
  ),
};

export const getWatchlistName = (watchlistId: string): string =>
  PREBUILT_WATCHLIST_NAMES[watchlistId] ?? watchlistId;

/**
 * Real ES field names supported as the identifier field for index-type entity sources.
 */
export const WATCHLIST_IDENTIFIER_FIELDS = [
  'host.name',
  'user.name',
  'service.name',
  'host.id',
  'user.email',
] as const;
