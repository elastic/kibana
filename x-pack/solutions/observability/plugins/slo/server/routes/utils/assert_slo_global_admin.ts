/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import { SLI_INDEX_PATTERN_ALL_VERSIONS } from '../../../common/constants';
import { SecurityException } from '../../errors';

interface Params {
  authz: SecurityPluginSetup['authz'];
  request: KibanaRequest;
  requireSliIndexDeletion?: boolean;
}

/**
 * Throws unless the user can write SLOs in all spaces, and, with `requireSliIndexDeletion`, can
 * delete SLI indices: global SLO settings apply to every space and drive SLI data deletion.
 */
export const assertSloGlobalAdmin = async ({
  authz,
  request,
  requireSliIndexDeletion = false,
}: Params): Promise<void> => {
  if (!authz.mode.useRbacForRequest(request)) {
    return;
  }

  const { hasAllRequested, privileges } = await authz.checkPrivilegesWithRequest(request).globally({
    kibana: [authz.actions.api.get('slo_write')],
    ...(requireSliIndexDeletion && {
      elasticsearch: {
        cluster: [],
        index: { [SLI_INDEX_PATTERN_ALL_VERSIONS]: ['delete_index'] },
      },
    }),
  });

  if (hasAllRequested) {
    return;
  }

  const hasKibanaPrivilege = privileges.kibana.every(({ authorized }) => authorized);
  throw new SecurityException(
    hasKibanaPrivilege
      ? `Updating global SLO settings requires the "delete_index" privilege on ${SLI_INDEX_PATTERN_ALL_VERSIONS} indices`
      : 'Global SLO settings require the SLO "All" privilege in all spaces'
  );
};
