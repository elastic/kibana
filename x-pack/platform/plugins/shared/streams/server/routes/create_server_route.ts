/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerRouteFactory } from '@kbn/server-route-repository';
import type { CreateServerRouteFactory } from '@kbn/server-route-repository-utils/src/typings';
import {
  badGateway,
  badRequest,
  conflict,
  entityTooLarge,
  forbidden,
  internal,
  notFound,
  notImplemented,
  serverUnavailable,
  tooManyRequests,
} from '@hapi/boom';
import { errors } from '@elastic/elasticsearch';
import { get } from 'lodash';
import type { StreamsRouteHandlerResources } from './types';
import { CLIENT_CLOSED_REQUEST_STATUS, StatusError } from '../lib/streams/errors/status_error';
import { AggregateStatusError } from '../lib/streams/errors/aggregate_status_error';

const createPlainStreamsServerRoute = createServerRouteFactory<StreamsRouteHandlerResources>();

export const createServerRoute: CreateServerRouteFactory<
  StreamsRouteHandlerResources,
  undefined
> = ({ handler, ...config }) => {
  return createPlainStreamsServerRoute({
    ...config,
    options: {
      ...config.options,
      tags: [...(config.options?.tags ?? []), 'oas-tag:streams'],
    },
    handler: (options) => {
      const { telemetry } = options;
      const finishTracking = telemetry.startTrackingEndpointLatency({
        name: get(options, 'params.path.name', '__all__'),
        endpoint: config.endpoint,
      });
      return handler(options)
        .catch((error) => {
          const isStreamsStateError =
            error instanceof StatusError || error instanceof AggregateStatusError;
          // A caller that went away is not an error of the stream's state. The route repository has
          // already answered the request with 499.
          if (isStreamsStateError && error.statusCode !== CLIENT_CLOSED_REQUEST_STATUS) {
            telemetry.reportStreamsStateError(error);
          }

          if (isStreamsStateError || error instanceof errors.ResponseError) {
            switch (error.statusCode) {
              case 400:
                throw badRequest(error, 'data' in error ? error.data : undefined);

              case 403:
                throw forbidden(error, 'data' in error ? error.data : undefined);

              case 404:
                throw notFound(error, 'data' in error ? error.data : undefined);

              case 409:
                throw conflict(error, 'data' in error ? error.data : undefined);

              case 413:
                throw entityTooLarge(error, 'data' in error ? error.data : undefined);

              // 429 and 501 are kept only for a status a Streams client chose. An Elasticsearch
              // error with either one stays a 500, as before.
              case 429:
                if (isStreamsStateError) {
                  throw tooManyRequests(error, 'data' in error ? error.data : undefined);
                }
                break;

              case 500:
                throw internal(error, 'data' in error ? error.data : undefined);

              case 501:
                if (isStreamsStateError) {
                  throw notImplemented(error, 'data' in error ? error.data : undefined);
                }
                break;

              case 502:
                throw badGateway(error, 'data' in error ? error.data : undefined);

              case 503:
                throw serverUnavailable(error, 'data' in error ? error.data : undefined);
            }
          }
          throw error;
        })
        .finally(finishTracking);
    },
  });
};
