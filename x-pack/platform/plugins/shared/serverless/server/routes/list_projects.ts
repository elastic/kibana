/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import Boom from '@hapi/boom';

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { IRouter } from '@kbn/core-http-server';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '@kbn/core-security-server';

import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';

import type { ServerlessServerStartDependencies } from '../types';

const SERVERLESS_PROJECT_TYPES = [
  'elasticsearch',
  'observability',
  'security',
  'vectordb',
] as const;

type ServerlessProjectType = (typeof SERVERLESS_PROJECT_TYPES)[number];

export interface ServerlessProjectSummary {
  type: ServerlessProjectType;
  id: string;
  name: string;
  alias?: string;
  region_id?: string;
}

const PROJECT_LIST_TIMEOUT_MS = 30_000;

/**
 * Lists the serverless projects that belong to the user logged into this Kibana.
 *
 * The UIAM session access token is sent as `Authorization: Bearer`, with Kibana's provenance
 * assertion in `X-Client-Authentication`. The `sid` cookie stays on this request. The token and the
 * assertion are not written to the response or the logs.
 */
export function defineListServerlessProjectsRoute({
  router,
  logger,
  getStartServices,
  getSecurity,
}: {
  router: IRouter;
  logger: Logger;
  getStartServices: CoreSetup<ServerlessServerStartDependencies>['getStartServices'];
  getSecurity: () => Promise<SecurityPluginStart | undefined>;
}) {
  router.get(
    {
      path: '/internal/serverless/projects',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route returns only the projects the project API associates with the logged-in user session token',
        },
      },
      validate: false,
      options: {
        access: 'internal',
      },
    },
    async (_context, request, response) => {
      const [, { cloud }] = await getStartServices();
      const cloudBaseUrl = cloud.baseUrl;
      if (!cloudBaseUrl) {
        return response.badRequest({
          body: { message: 'Cloud base URL is not configured' },
        });
      }
      const security = await getSecurity();
      if (!security) {
        return response.badRequest({
          body: { message: 'Security is not available' },
        });
      }

      const credential = await security.authc.getUiamSessionAccessToken(request);
      if (credential.status === 'unauthenticated') {
        return response.unauthorized({ body: { message: 'A user session is required' } });
      }
      if (credential.status === 'missing') {
        return response.badRequest({
          body: { message: 'The current session has no UIAM access token' },
        });
      }

      try {
        const projects = (
          await Promise.all(
            SERVERLESS_PROJECT_TYPES.map((type) =>
              listProjectsOfType(
                cloudBaseUrl,
                type,
                credential.accessToken,
                credential.clientAuthentication
              )
            )
          )
        ).flat();

        return response.ok({ body: { projects } });
      } catch (error) {
        logger.error(`Failed to list serverless projects: ${errorMessage(error)}`);
        return response.customError(customError(error));
      }
    }
  );
}

async function listProjectsOfType(
  cloudBaseUrl: string,
  type: ServerlessProjectType,
  accessToken: string,
  clientAuthentication: string
): Promise<ServerlessProjectSummary[]> {
  const url = new URL(`/api/v1/serverless/projects/${type}`, cloudBaseUrl);
  let projectResponse: Response;
  try {
    const deadline = timeoutSignal(PROJECT_LIST_TIMEOUT_MS);
    try {
      projectResponse = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        },
        signal: deadline,
      });
    } finally {
      deadline.dispose();
    }
  } catch {
    throw Boom.badGateway(`Project API list for ${type} projects failed`);
  }

  if (projectResponse.status === 401) {
    throw Boom.unauthorized('Project API rejected the session token');
  }

  if (!projectResponse.ok) {
    throw Boom.badGateway(
      `Project API refused the ${type} project list (HTTP status: ${projectResponse.status})`
    );
  }

  let body: unknown;
  try {
    body = await projectResponse.json();
  } catch {
    throw Boom.badGateway(`Project API returned an unreadable ${type} project list`);
  }

  return readProjectList(body, type);
}

function readProjectList(body: unknown, type: ServerlessProjectType): ServerlessProjectSummary[] {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { items?: unknown }).items)) {
    throw Boom.badGateway(`Project API returned an unexpected ${type} project list`);
  }

  const projects: ServerlessProjectSummary[] = [];
  for (const item of (body as { items: unknown[] }).items) {
    const project = readProject(item, type);
    if (project) {
      projects.push(project);
    }
  }
  return projects;
}

function readProject(
  item: unknown,
  type: ServerlessProjectType
): ServerlessProjectSummary | undefined {
  if (!item || typeof item !== 'object') {
    return undefined;
  }

  const record = item as Record<string, unknown>;
  const id = readString(record.id);
  const name = readString(record.name);
  if (!id || !name) {
    return undefined;
  }

  const alias = readString(record.alias);
  const regionId = readString(record.region_id);
  return {
    type,
    id,
    name,
    ...(alias ? { alias } : {}),
    ...(regionId ? { region_id: regionId } : {}),
  };
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function errorMessage(error: unknown): string {
  if (Boom.isBoom(error)) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function customError(error: unknown) {
  const boom = Boom.isBoom(error) ? error : Boom.internal();
  return {
    body: boom,
    headers: boom.output.headers,
    statusCode: boom.output.statusCode,
  };
}
