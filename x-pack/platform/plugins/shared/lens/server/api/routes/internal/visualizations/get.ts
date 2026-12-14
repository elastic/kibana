/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boomify, isBoom } from '@hapi/boom';
import { InvalidConfigurationError, LENS_ERROR_TYPE, LensError } from '@kbn/lens-embeddable-utils';

import { LENS_CONTENT_TYPE } from '@kbn/lens-common/content_management/constants';
import {
  LENS_INTERNAL_VIS_API_PATH,
  LENS_INTERNAL_API_VERSION,
} from '../../../../../common/constants';
import type { LensSavedObject } from '../../../../content_management/zod/latest';
import type { CMItemResultMeta, RegisterAPIRouteFn } from '../../../types';
import { lensGetRequestParamsSchema, lensGetResponseBodySchema } from './schema/get';
import type { ExtendedLensResponseItem } from './utils';
import { getLensInternalResponseItem } from './utils';

export const registerLensInternalVisualizationsGetAPIRoute: RegisterAPIRouteFn = (
  router,
  { contentManagement, builder }
) => {
  const getRoute = router.get({
    path: `${LENS_INTERNAL_VIS_API_PATH}/{id}`,
    access: 'internal',
    enableQueryVersion: true,
    summary: 'Get Lens visualization',
    description: 'Get a Lens visualization from id.',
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

  getRoute.addVersion(
    {
      version: LENS_INTERNAL_API_VERSION,
      validate: {
        request: {
          params: lensGetRequestParamsSchema,
        },
        response: {
          200: {
            body: () => lensGetResponseBodySchema,
            description: 'Ok',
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
          404: {
            description: 'Resource not found',
          },
          422: {
            description: 'The saved visualization configuration cannot be converted',
          },
          500: {
            description: 'Internal Server Error',
          },
        },
      },
    },
    async (ctx, req, res) => {
      // TODO fix IContentClient to type this client based on the actual
      const client = contentManagement.contentClient
        .getForRequest({ request: req, requestHandlerContext: ctx })
        .for<LensSavedObject>(LENS_CONTENT_TYPE);

      try {
        const { result } = await client.get(req.params.id);

        if (result.item.error) {
          throw result.item.error;
        }

        const resultMeta: CMItemResultMeta = result.meta;
        let responseItem: ExtendedLensResponseItem;
        try {
          responseItem = getLensInternalResponseItem(builder, result.item, resultMeta);
        } catch (conversionError) {
          const lensError =
            conversionError instanceof LensError
              ? conversionError
              : new InvalidConfigurationError(conversionError.message);
          return res.customError({
            statusCode: 422,
            body: {
              message: lensError.message,
              attributes: { type: LENS_ERROR_TYPE, code: lensError.code },
            },
          });
        }

        return res.ok<ExtendedLensResponseItem>({
          body: lensGetResponseBodySchema.parse(responseItem),
        });
      } catch (error) {
        if (isBoom(error)) {
          if (error.output.statusCode === 404) {
            return res.notFound({
              body: {
                message: `A Lens visualization with id [${req.params.id}] was not found.`,
              },
            });
          }
          if (error.output.statusCode === 403) {
            return res.forbidden();
          }
        }

        return boomify(error); // forward unknown error
      }
    }
  );
};
