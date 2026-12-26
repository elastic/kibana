/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { createServerRouteFactory } from '@kbn/server-route-repository';
import type { Boom } from '@hapi/boom';
import { forbidden, notFound, conflict, badRequest, serverUnavailable } from '@hapi/boom';
import { addSpanLabels } from '@kbn/apm-utils';
import type { DefaultRouteCreateOptions } from '@kbn/server-route-repository-utils';
import type { CreateServerRouteFactory } from '@kbn/server-route-repository-utils/src/typings';
import { inspectableEsQueriesMap } from '../../lib/inspect/inspectable_es_queries_map';
import type { SLORouteHandlerResources } from './types';
import { assertPlatinumLicense } from './assert_platinum_license';
import {
  SLOError,
  SLONotFound,
  SLOIdConflict,
  SLIIndexRoundingScheduleFull,
  SLOOperationTimeout,
  SLOResourcesNotInstalled,
  SecurityException,
  SLOTemplateNotFound,
} from '../../errors';

export function handleSLOError(error: SLOError): Boom {
  if (error instanceof SLONotFound) {
    return notFound(error.message);
  }

  if (error instanceof SLOTemplateNotFound) {
    return notFound(error.message);
  }

  if (error instanceof SLOIdConflict || error instanceof SLIIndexRoundingScheduleFull) {
    return conflict(error.message);
  }

  if (error instanceof SecurityException) {
    return forbidden(error.message);
  }

  if (error instanceof SLOOperationTimeout || error instanceof SLOResourcesNotInstalled) {
    return serverUnavailable(error.message);
  }

  return badRequest(error.message);
}

export type SloRouteCreateOptions = Pick<DefaultRouteCreateOptions, 'tags'> & {
  /** Platinum license is required unless set to false. */
  license?: false;
  /** Waits for the SLO common resources before running the handler. */
  requiresResources?: true;
};

const createPlainSloServerRoute = createServerRouteFactory<
  SLORouteHandlerResources,
  SloRouteCreateOptions
>();

export const createSloServerRoute: CreateServerRouteFactory<
  SLORouteHandlerResources,
  SloRouteCreateOptions
> = ({ handler, ...config }) => {
  const { license, requiresResources, ...routeOptions } = config.options ?? {};

  return createPlainSloServerRoute({
    ...config,
    options: {
      ...routeOptions,
      tags: [...(routeOptions.tags ?? []), 'oas-tag:slo'],
    },
    handler: async (options) => {
      addSpanLabels({ plugin: 'slo' });
      const { request } = options;
      inspectableEsQueriesMap.set(request, []);

      try {
        if (license !== false) {
          await assertPlatinumLicense(options.plugins);
        }
        if (requiresResources) {
          await options.resourceInstallState.ensureInstalled();
        }

        const result = await handler(options);

        const inspectData = inspectableEsQueriesMap.get(request);
        if (inspectData && inspectData.length > 0 && result && typeof result === 'object') {
          if (Array.isArray(result)) {
            return { _wrapped: result, _inspect: inspectData } as unknown as typeof result;
          }
          return {
            ...(result as Record<string, unknown>),
            _inspect: inspectData,
          } as unknown as typeof result;
        }

        return result;
      } catch (error) {
        if (error instanceof SLOError) {
          throw handleSLOError(error);
        }
        throw error;
      } finally {
        inspectableEsQueriesMap.delete(request);
      }
    },
  });
};
