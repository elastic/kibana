/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import { ApiPrivileges } from '@kbn/core-security-server';
import { schema } from '@kbn/config-schema';
import { defaultInferenceEndpoints } from '@kbn/inference-common';
import {
  resolveDefaultInferenceIdFromInferenceGet,
  ResourceTypes,
  INFERENCE_ID_MAX_LENGTH,
  validateInferenceId,
  type ResourceType,
} from '@kbn/product-doc-common';
import type {
  InstallationStatusResponse,
  PerformInstallResponse,
  PerformUpdateResponse,
  UninstallResponse,
  SecurityLabsInstallStatusResponse,
  OpenAPISpecInstallStatusResponse,
  DefaultInferenceIdResponse,
} from '../../common/http_api/installation';
import {
  INSTALLATION_STATUS_API_PATH,
  INSTALL_ALL_API_PATH,
  UNINSTALL_ALL_API_PATH,
  UPDATE_ALL_API_PATH,
  GET_DEFAULT_INFERENCE_ID_API_PATH,
} from '../../common/http_api/installation';
import type { InternalServices } from '../types';
import { INSTALL_TASK_WAIT_TIMEOUT_MS } from '../tasks/utils';

// Stay open past the task waiter so a slow install can return its body. A socket that
// expires together with the waiter drops the response and the caller only sees a timeout.
const INSTALL_ROUTE_IDLE_SOCKET_MS = INSTALL_TASK_WAIT_TIMEOUT_MS + 60_000;

// The installer runs as the internal user, so its errors describe the install, never the caller's
// session. Core forwards an ES 401 as HTTP 401, which the browser treats as an expired session.
const runInlineInstall = async (install: () => Promise<void>): Promise<string | undefined> => {
  try {
    await install();
    return undefined;
  } catch (e) {
    return e.message;
  }
};

/**
 * Schema for resourceType parameter validation.
 */
const resourceTypeSchema = schema.oneOf(
  [
    schema.literal(ResourceTypes.productDoc),
    schema.literal(ResourceTypes.securityLabs),
    schema.literal(ResourceTypes.openapiSpec),
  ],
  { defaultValue: ResourceTypes.productDoc }
);

// The inferenceId is interpolated into an Elasticsearch index name that is later deleted as the
// internal user, so it must be constrained to reject multi-index characters such as `,` and `*`.
const inferenceIdSchema = schema.string({
  defaultValue: defaultInferenceEndpoints.ELSER,
  maxLength: INFERENCE_ID_MAX_LENGTH,
  validate: validateInferenceId,
});

export const registerInstallationRoutes = ({
  router,
  getServices,
}: {
  router: IRouter;
  getServices: () => InternalServices;
}) => {
  router.get(
    {
      path: GET_DEFAULT_INFERENCE_ID_API_PATH,
      validate: {
        query: schema.object({
          resourceType: resourceTypeSchema,
        }),
      },
      options: {
        access: 'internal',
      },
      security: {
        authz: {
          requiredPrivileges: [ApiPrivileges.manage('llm_product_doc')],
        },
      },
    },
    async (ctx, req, res) => {
      const { logger } = getServices();
      const esClient = (await ctx.core).elasticsearch.client.asInternalUser;
      const resourceType = req.query?.resourceType as ResourceType;

      try {
        const inferenceId = await resolveDefaultInferenceIdFromInferenceGet(
          () => esClient.inference.get({}),
          { resourceType }
        );
        return res.ok<DefaultInferenceIdResponse>({ body: { inferenceId } });
      } catch (err) {
        logger.error(`Failed to resolve default inference ID: ${err.message}`);
        return res.customError({
          statusCode: 503,
          body: { message: 'Unable to resolve default inference endpoint' },
        });
      }
    }
  );

  router.get(
    {
      path: INSTALLATION_STATUS_API_PATH,
      validate: {
        query: schema.object({
          inferenceId: inferenceIdSchema,
          resourceType: resourceTypeSchema,
        }),
      },
      options: {
        access: 'internal',
      },
      security: {
        authz: {
          requiredPrivileges: [ApiPrivileges.manage('llm_product_doc')],
        },
      },
    },
    async (ctx, req, res) => {
      const { installClient, documentationManager } = getServices();
      const inferenceId = req.query?.inferenceId;
      const resourceType = req.query?.resourceType as ResourceType;

      // Handle Security Labs status separately
      if (resourceType === ResourceTypes.securityLabs) {
        const securityLabsStatus = await documentationManager.getSecurityLabsStatus({
          inferenceId,
        });
        return res.ok<SecurityLabsInstallStatusResponse>({
          body: {
            inferenceId,
            resourceType: ResourceTypes.securityLabs,
            status: securityLabsStatus.status,
            version: securityLabsStatus.version,
            latestVersion: securityLabsStatus.latestVersion,
            isUpdateAvailable: securityLabsStatus.isUpdateAvailable,
            failureReason: securityLabsStatus.failureReason,
          },
        });
      }
      const openApiSpecStatus = await documentationManager.getOpenApiSpecStatus({
        inferenceId,
      });
      const openApiSpecStatusResponse: OpenAPISpecInstallStatusResponse = {
        inferenceId,
        resourceType: ResourceTypes.openapiSpec,
        status: openApiSpecStatus.status,
        version: openApiSpecStatus.version,
        latestVersion: openApiSpecStatus.latestVersion,
        isUpdateAvailable: openApiSpecStatus.isUpdateAvailable,
        failureReason: openApiSpecStatus.failureReason,
      };
      if (resourceType === ResourceTypes.openapiSpec) {
        return res.ok({ body: openApiSpecStatusResponse });
      }

      // Default: product documentation status
      const installStatus = await installClient.getInstallationStatus({
        inferenceId,
      });
      // installStatus[ResourceTypes.openapiSpec] = openApiSpecStatus;
      const { status: overallStatus } = await documentationManager.getStatus({
        inferenceId,
      });

      return res.ok<InstallationStatusResponse>({
        body: {
          inferenceId,
          perProducts: installStatus,
          overall: overallStatus,
          resourceType: ResourceTypes.productDoc,
          openApiStatus: openApiSpecStatusResponse,
        },
      });
    }
  );

  router.post(
    {
      path: INSTALL_ALL_API_PATH,
      validate: {
        body: schema.object({
          inferenceId: inferenceIdSchema,
          resourceType: resourceTypeSchema,
        }),
      },
      options: {
        access: 'internal',
        timeout: { idleSocket: INSTALL_ROUTE_IDLE_SOCKET_MS },
      },
      security: {
        authz: {
          requiredPrivileges: [ApiPrivileges.manage('llm_product_doc')],
        },
      },
    },
    async (ctx, req, res) => {
      const { documentationManager } = getServices();

      const inferenceId = req.body?.inferenceId;
      const resourceType = req.body?.resourceType as ResourceType;

      // Handle Security Labs installation
      if (resourceType === ResourceTypes.securityLabs) {
        const installError = await runInlineInstall(() =>
          documentationManager.installSecurityLabs({
            request: req,
            wait: true,
            inferenceId,
          })
        );

        const securityLabsStatus = await documentationManager.getSecurityLabsStatus({
          inferenceId,
        });
        const failureReason = securityLabsStatus.failureReason ?? installError;

        return res.ok<PerformInstallResponse>({
          body: {
            installed: installError === undefined && securityLabsStatus.status === 'installed',
            ...(failureReason ? { failureReason } : {}),
          },
        });
      }

      // Handle OpenAPI Spec installation
      if (resourceType === ResourceTypes.openapiSpec) {
        const installError = await runInlineInstall(() =>
          documentationManager.installOpenApiSpec({
            request: req,
            wait: true,
            inferenceId,
          })
        );

        const openApiSpecStatus = await documentationManager.getOpenApiSpecStatus({
          inferenceId,
        });
        const failureReason = openApiSpecStatus.failureReason ?? installError;

        return res.ok<PerformInstallResponse>({
          body: {
            installed: installError === undefined && openApiSpecStatus.status === 'installed',
            ...(failureReason ? { failureReason } : {}),
          },
        });
      }

      // Default: product documentation installation
      await documentationManager.install({
        request: req,
        force: false,
        wait: true,
        inferenceId,
      });

      // check status after installation in case of failure
      const { status, installStatus } = await documentationManager.getStatus({
        inferenceId,
      });

      let failureReason = null;
      if (status === 'error' && installStatus) {
        failureReason = Object.values(installStatus)
          .filter((product) => product.status === 'error' && product.failureReason)
          .map((product) => product.failureReason)
          .join('\n');
      }
      return res.ok<PerformInstallResponse>({
        body: {
          installed: status === 'installed',
          ...(failureReason ? { failureReason } : {}),
        },
      });
    }
  );

  router.post(
    {
      path: UPDATE_ALL_API_PATH,
      validate: {
        body: schema.object({
          forceUpdate: schema.boolean({ defaultValue: false }),
          inferenceIds: schema.maybe(
            schema.arrayOf(
              schema.string({ maxLength: INFERENCE_ID_MAX_LENGTH, validate: validateInferenceId }),
              { maxSize: 10000 }
            )
          ),
        }),
      },
      options: {
        access: 'internal',
        timeout: { idleSocket: INSTALL_ROUTE_IDLE_SOCKET_MS },
      },
      security: {
        authz: {
          requiredPrivileges: [ApiPrivileges.manage('llm_product_doc')],
        },
      },
    },
    async (ctx, req, res) => {
      const { forceUpdate } = req.body ?? {};

      const { documentationManager } = getServices();

      const updated = await documentationManager.updateAll({
        request: req,
        forceUpdate,
        // If inferenceIds is provided, use it, otherwise use all previously installed inference IDs
        inferenceIds: req.body.inferenceIds ?? [],
      });

      // check status after installation in case of failure
      const statuses: Record<string, PerformUpdateResponse> =
        await documentationManager.getStatuses({ inferenceIds: updated.inferenceIds });
      return res.ok<Record<string, PerformUpdateResponse>>({
        body: statuses,
      });
    }
  );

  router.post(
    {
      path: UNINSTALL_ALL_API_PATH,
      validate: {
        body: schema.object({
          inferenceId: inferenceIdSchema,
          resourceType: resourceTypeSchema,
        }),
      },
      options: {
        access: 'internal',
        // Default socket timeout is 120s; uninstall waits on the install lock for up to 10 minutes.
        timeout: { idleSocket: INSTALL_ROUTE_IDLE_SOCKET_MS },
      },
      security: {
        authz: {
          requiredPrivileges: [ApiPrivileges.manage('llm_product_doc')],
        },
      },
    },
    async (ctx, req, res) => {
      const { documentationManager } = getServices();
      const resourceType = req.body?.resourceType as ResourceType;

      // Handle Security Labs uninstallation
      if (resourceType === ResourceTypes.securityLabs) {
        await documentationManager.uninstallSecurityLabs({
          request: req,
          wait: true,
          inferenceId: req.body?.inferenceId,
        });

        return res.ok<UninstallResponse>({
          body: {
            success: true,
          },
        });
      }
      if (resourceType === ResourceTypes.openapiSpec) {
        await documentationManager.uninstallOpenAPISpec({
          request: req,
          wait: true,
          inferenceId: req.body?.inferenceId,
        });

        return res.ok<UninstallResponse>({
          body: {
            success: true,
          },
        });
      }
      // Default: product documentation uninstallation
      await documentationManager.uninstall({
        request: req,
        wait: true,
        inferenceId: req.body?.inferenceId,
        resourceType: req.body?.resourceType,
      });

      return res.ok<UninstallResponse>({
        body: {
          success: true,
        },
      });
    }
  );
};
