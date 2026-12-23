/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { MAX_CONNECTOR_TYPE_ID_LENGTH } from '@kbn/connector-specs';
import { AuthzDisabled } from '@kbn/core-security-server';
import type { IRouter } from '@kbn/core/server';
import { INTERNAL_BASE_ACTION_API_PATH } from '../../../../common';
import type { ILicenseState } from '../../../lib';
import type { CatalogIconStore } from '../../../lib/connector_catalog';
import type { ActionsRequestHandlerContext } from '../../../types';
import { verifyAccessAndContext } from '../../verify_access_and_context';

export const getConnectorIconRoute = (
  router: IRouter<ActionsRequestHandlerContext>,
  licenseState: ILicenseState,
  catalogIconStore: CatalogIconStore,
  whenCatalogReady: () => Promise<void>
): void => {
  router.get(
    {
      path: `${INTERNAL_BASE_ACTION_API_PATH}/connector_types/{id}/icon`,
      security: { authz: AuthzDisabled.serveStaticFiles },
      options: { access: 'internal', spaceIsolated: false },
      validate: {
        request: {
          params: schema.object({
            id: schema.boundedString({ minLength: 1, maxLength: MAX_CONNECTOR_TYPE_ID_LENGTH }),
          }),
        },
      },
    },
    router.handleLegacyErrors(
      verifyAccessAndContext(licenseState, async (_context, request, response) => {
        await whenCatalogReady();

        const icon = catalogIconStore.get(request.params.id);
        if (!icon) {
          return response.notFound();
        }

        return response.ok({
          body: icon,
          headers: {
            'content-type': 'image/svg+xml',
            'content-disposition': 'attachment',
            'x-content-type-options': 'nosniff',
            'cache-control': 'max-age=600',
          },
        });
      })
    )
  );
};
