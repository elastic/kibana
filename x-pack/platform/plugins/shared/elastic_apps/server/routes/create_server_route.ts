/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerRouteFactory } from '@kbn/server-route-repository';
import type { CreateServerRouteFactory } from '@kbn/server-route-repository-utils/src/typings';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository';
import { badRequest, conflict, forbidden, internal, isBoom, notFound } from '@hapi/boom';
import { errors } from '@elastic/elasticsearch';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { ElasticAppsServer } from '../types';
import { StatusError } from '../lib/status_error';

export type ElasticAppsRouteHandlerResources = {
  server: ElasticAppsServer;
} & DefaultRouteHandlerResources;

/**
 * Relay doesn't know about spaces yet, so every turn runs in the default space. A connection or
 * binding made from another space would answer from the wrong one.
 */
const UNSUPPORTED_SPACE_MESSAGE = `Elastic apps can only be changed in the "${DEFAULT_SPACE_ID}" space.`;

const createPlainServerRoute = createServerRouteFactory<ElasticAppsRouteHandlerResources>();

export const createServerRoute: CreateServerRouteFactory<
  ElasticAppsRouteHandlerResources,
  undefined
> = ({ handler, ...config }) => {
  const [method] = config.endpoint.split(' ');
  const gated = method !== 'GET';

  return createPlainServerRoute({
    ...config,
    handler: async (options) => {
      if (gated && options.request.spaceId !== DEFAULT_SPACE_ID) {
        throw badRequest(UNSUPPORTED_SPACE_MESSAGE);
      }
      return handler(options).catch((error) => {
        if (error instanceof StatusError && !isBoom(error)) {
          switch (error.statusCode) {
            case 400:
              throw badRequest(error.message);
            case 403:
              throw forbidden(error.message);
            case 404:
              throw notFound(error.message);
            case 409:
              throw conflict(error.message, error.data);
            default:
              throw internal(error.message);
          }
        }

        if (error instanceof errors.ResponseError) {
          switch (error.statusCode) {
            case 400:
              throw badRequest(error);
            case 403:
              throw forbidden(error);
            case 404:
              throw notFound(error);
            case 409:
              throw conflict(error);
            case 500:
              throw internal(error);
          }
        }
        throw error;
      });
    },
  });
};
