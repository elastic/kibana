/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  API_VERSIONS,
  ATTACK_DISCOVERY_INTERNAL_MISSING_PRIVILEGES,
} from '@kbn/elastic-assistant-common';
import type {
  AttackDiscoveryMissingPrivileges,
  GetAttackDiscoveryMissingPrivilegesInternalResponse,
} from '@kbn/elastic-assistant-common';

import { ATTACK_DISCOVERY_FEATURE_ID } from '../../../../common/constants';
import { useAppToasts } from '../../../common/hooks/use_app_toasts';
import { KibanaServices, useKibana } from '../../../common/lib/kibana';
import * as i18n from './translations';

const ONE_MINUTE = 60000;

const DEFAULT_QUERY_OPTIONS = {
  refetchIntervalInBackground: false,
  staleTime: ONE_MINUTE * 5,
  retry: false,
};

/** Retrieves the missing Attack discovery index privileges for the current user. */
const getMissingIndexPrivileges = async (
  signal?: AbortSignal
): Promise<AttackDiscoveryMissingPrivileges[]> => {
  const version = API_VERSIONS.internal.v1;
  const response =
    await KibanaServices.get().http.get<GetAttackDiscoveryMissingPrivilegesInternalResponse>(
      ATTACK_DISCOVERY_INTERNAL_MISSING_PRIVILEGES,
      {
        version,
        signal,
      }
    );

  return response.index_privileges;
};

/** Retrieves the missing Attack discovery index privileges, only for users with the Attack discovery privilege. */
export const useGetMissingIndexPrivileges = () => {
  const { addError } = useAppToasts();
  const { capabilities } = useKibana().services.application;
  const hasAttackDiscoveryPrivilege = Boolean(
    capabilities[ATTACK_DISCOVERY_FEATURE_ID]?.['attack-discovery']
  );

  return useQuery(
    ['GET', ATTACK_DISCOVERY_INTERNAL_MISSING_PRIVILEGES],
    async ({ signal }) => getMissingIndexPrivileges(signal),
    {
      ...DEFAULT_QUERY_OPTIONS,
      // The route requires the Attack discovery privilege; without it the request can only fail with a 403.
      enabled: hasAttackDiscoveryPrivilege,
      onError: (error) => {
        addError(error, { title: i18n.GET_ATTACK_DISCOVERY_MISSING_PRIVILEGES_FAILURE });
      },
    }
  );
};
