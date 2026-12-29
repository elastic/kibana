/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import { schema } from '@kbn/config-schema';

import type { FleetAuthzRouter } from '../../services/security';
import { API_VERSIONS } from '../../../common/constants';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { FLEET_PROXY_API_ROUTES } from '../../../common/constants';
import {
  FleetProxyResponseSchema,
  FleetProxySchema,
  GetOneFleetProxyRequestSchema,
  PostFleetProxyRequestSchema,
  PutFleetProxyRequestSchema,
} from '../../types';

import { genericErrorResponse } from '../schema/errors';

import { ListResponseSchema } from '../schema/utils';

import {
  getAllFleetProxyHandler,
  postFleetProxyHandler,
  deleteFleetProxyHandler,
  getFleetProxyHandler,
  putFleetProxyHandler,
} from './handler';

export const registerRoutes = (router: FleetAuthzRouter) => {
  router.versioned
    .get({
      path: FLEET_PROXY_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.READ],
        },
      },
      summary: `Get proxies`,
      description: `List all Fleet proxies.`,
      options: {
        tags: ['oas-tag:Fleet proxies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_fleet_proxies.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => ListResponseSchema(FleetProxySchema),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAllFleetProxyHandler
    );

  router.versioned
    .post({
      path: FLEET_PROXY_API_ROUTES.CREATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Create a proxy`,
      description: `Create a new Fleet proxy.`,
      options: {
        tags: ['oas-tag:Fleet proxies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_fleet_proxy.yaml'),
        },
        validate: {
          request: PostFleetProxyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => FleetProxyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postFleetProxyHandler
    );

  router.versioned
    .put({
      path: FLEET_PROXY_API_ROUTES.UPDATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Update a proxy`,
      description: `Update a proxy by ID.`,
      options: {
        tags: ['oas-tag:Fleet proxies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_fleet_proxy.yaml'),
        },
        validate: {
          request: PutFleetProxyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => FleetProxyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      putFleetProxyHandler
    );

  router.versioned
    .get({
      path: FLEET_PROXY_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.READ],
        },
      },
      summary: `Get a proxy`,
      description: `Get a proxy by ID.`,
      options: {
        tags: ['oas-tag:Fleet proxies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_fleet_proxy.yaml'),
        },
        validate: {
          request: GetOneFleetProxyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => FleetProxyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getFleetProxyHandler
    );

  router.versioned
    .delete({
      path: FLEET_PROXY_API_ROUTES.DELETE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Delete a proxy`,
      description: `Delete a proxy by ID`,
      options: {
        tags: ['oas-tag:Fleet proxies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_fleet_proxy.yaml'),
        },
        validate: {
          request: GetOneFleetProxyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () =>
                schema.object({
                  id: schema.string(),
                }),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteFleetProxyHandler
    );
};
