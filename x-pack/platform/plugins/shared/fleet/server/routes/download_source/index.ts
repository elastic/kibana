/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import type { FleetAuthzRouter } from '../../services/security';

import { API_VERSIONS } from '../../../common/constants';

import { DOWNLOAD_SOURCE_API_ROUTES } from '../../constants';
import {
  getDownloadSourcesRequestSchema,
  GetOneDownloadSourcesRequestSchema,
  PutDownloadSourcesRequestSchema,
  PostDownloadSourcesRequestSchema,
  DeleteDownloadSourcesRequestSchema,
  DownloadSourceResponseSchema,
  DeleteDownloadSourcesResponseSchema,
  GetDownloadSourceResponseSchema,
} from '../../types';

import { genericErrorResponse } from '../schema/errors';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { ListResponseSchema } from '../schema/utils';

import {
  getDownloadSourcesHandler,
  getOneDownloadSourcesHandler,
  putDownloadSourcesHandler,
  postDownloadSourcesHandler,
  deleteDownloadSourcesHandler,
} from './handler';

export const registerRoutes = (router: FleetAuthzRouter) => {
  router.versioned
    .get({
      path: DOWNLOAD_SOURCE_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.SETTINGS.READ,
              ],
            },
          ],
        },
      },
      summary: `Get agent binary download sources`,
      description: `List all agent binary download sources.`,
      options: {
        tags: ['oas-tag:Elastic Agent binary download sources'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_download_sources.yaml'),
        },
        validate: {
          request: getDownloadSourcesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => ListResponseSchema(DownloadSourceResponseSchema),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getDownloadSourcesHandler
    );

  router.versioned
    .get({
      path: DOWNLOAD_SOURCE_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.SETTINGS.READ,
              ],
            },
          ],
        },
      },
      summary: `Get an agent binary download source`,
      description: `Get an agent binary download source by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent binary download sources'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_download_source.yaml'),
        },
        validate: {
          request: GetOneDownloadSourcesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetDownloadSourceResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getOneDownloadSourcesHandler
    );

  router.versioned
    .put({
      path: DOWNLOAD_SOURCE_API_ROUTES.UPDATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Update an agent binary download source`,
      description: `Update an agent binary download source by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent binary download sources'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_download_source.yaml'),
        },
        validate: {
          request: PutDownloadSourcesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetDownloadSourceResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      putDownloadSourcesHandler
    );

  router.versioned
    .post({
      path: DOWNLOAD_SOURCE_API_ROUTES.CREATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Create an agent binary download source`,
      description: `Create a new agent binary download source.`,
      options: {
        tags: ['oas-tag:Elastic Agent binary download sources'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_download_source.yaml'),
        },
        validate: {
          request: PostDownloadSourcesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetDownloadSourceResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postDownloadSourcesHandler
    );

  router.versioned
    .delete({
      path: DOWNLOAD_SOURCE_API_ROUTES.DELETE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Delete an agent binary download source`,
      description: `Delete an agent binary download source by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent binary download sources'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_download_source.yaml'),
        },
        validate: {
          request: DeleteDownloadSourcesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeleteDownloadSourcesResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteDownloadSourcesHandler
    );
};
