/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boomify, isBoom } from '@hapi/boom';

import { isLensLegacyAttributes } from '@kbn/lens-embeddable-utils';
import { LENS_CONTENT_TYPE } from '@kbn/lens-common/content_management/constants';
import {
  LENS_INTERNAL_VIS_API_PATH,
  LENS_INTERNAL_API_VERSION,
} from '../../../../../common/constants';
import type { LensUpdateIn, LensSavedObject } from '../../../../content_management/zod/latest';
import type { LensUpdateResponseBody, RegisterAPIRouteFn } from '../../../types';
import {
  lensUpdateRequestBodySchema,
  lensUpdateRequestParamsSchema,
  lensUpdateRequestQuerySchema,
  lensUpdateResponseBodySchema,
} from './schema/update';
import { getLensInternalRequestConfig, getLensInternalResponseItem } from './utils';

export const registerLensInternalVisualizationsUpdateAPIRoute: RegisterAPIRouteFn = (
  router,
  { contentManagement, builder }
) => {
  const updateRoute = router.put({
    path: `${LENS_INTERNAL_VIS_API_PATH}/{id}`,
    access: 'internal',
    enableQueryVersion: true,
    summary: 'Create or update Lens visualization',
    description:
      'Create or update a Lens visualization with the given id. When no visualization exists for the id, one is created.',
    options: {
      tags: ['oas-tag:Lens'],
      availability: {
        stability: 'experimental',
      },
    },
    security: {
      authz: {
        enabled: false,
        reason: 'Relies on Content Client for authorization',
      },
    },
  });

  updateRoute.addVersion(
    {
      version: LENS_INTERNAL_API_VERSION,
      validate: {
        request: {
          params: lensUpdateRequestParamsSchema,
          body: lensUpdateRequestBodySchema,
          query: lensUpdateRequestQuerySchema,
        },
        response: {
          200: {
            body: () => lensUpdateResponseBodySchema,
            description: 'Ok',
          },
          201: {
            body: () => lensUpdateResponseBodySchema,
            description: 'Created',
          },
          400: {
            description: 'Malformed request',
          },
          401: {
            description: 'Unauthorized',
          },
          403: {
            description: 'Forbidden',
          },
          500: {
            description: 'Internal Server Error',
          },
        },
      },
    },
    async (ctx, req, res) => {
      const requestBodyData = req.body;
      if (isLensLegacyAttributes(requestBodyData) && !requestBodyData.visualizationType) {
        throw new Error('visualizationType is required');
      }

      // TODO fix IContentClient to type this client based on the actual
      const client = contentManagement.contentClient
        .getForRequest({ request: req, requestHandlerContext: ctx })
        .for<LensSavedObject>(LENS_CONTENT_TYPE);

      // Note: these types are to enforce loose param typings of client methods
      const { references, ...data } = getLensInternalRequestConfig(builder, req.body);
      const options: LensUpdateIn['options'] = { ...req.query, references };

      let createdNew = false;
      try {
        await client.get(req.params.id);
      } catch (error) {
        if (isBoom(error) && error.output.statusCode === 404) {
          createdNew = true;
        }
      }

      try {
        const { result } = await client.update(req.params.id, data, options);

        if (result.item.error) {
          throw result.item.error;
        }

        const responseItem = lensUpdateResponseBodySchema.parse(
          getLensInternalResponseItem(builder, result.item)
        );

        if (createdNew) {
          return res.created<LensUpdateResponseBody>({
            body: responseItem,
          });
        }

        return res.ok<LensUpdateResponseBody>({
          body: responseItem,
        });
      } catch (error) {
        if (isBoom(error) && error.output.statusCode === 403) {
          return res.forbidden();
        }

        return boomify(error); // forward unknown error
      }
    }
  );
};
