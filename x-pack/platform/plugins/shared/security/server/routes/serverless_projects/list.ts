/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import { isUiamCredential } from '@kbn/core-security-server';

import type { RouteDefinitionParams } from '..';
import { getDetailedErrorMessage, wrapIntoCustomErrorResponse } from '../../errors';

const SERVERLESS_PROJECT_TYPES = ['elasticsearch', 'observability', 'security', 'vectordb'] as const;

type ServerlessProjectType = (typeof SERVERLESS_PROJECT_TYPES)[number];

/**
 * Fields the project API list returns for every project type. `type` is added here because each
 * list call is scoped to one project type.
 */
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
 * The UIAM session access token from the Kibana session is sent as `Authorization: Bearer`. Kibana's
 * shared secret and the `sid` cookie stay on this request. The token is not written to the response
 * or the logs.
 */
export function defineListServerlessProjectsRoute({
  router,
  getSession,
  logger,
  cloudBaseUrl,
}: RouteDefinitionParams) {
  router.get(
    {
      path: '/internal/security/serverless/projects',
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
      if (!cloudBaseUrl) {
        return response.badRequest({
          body: { message: 'Cloud base URL is not configured' },
        });
      }

      const { value: sessionValue } = await getSession().get(request);
      if (!sessionValue) {
        return response.unauthorized({ body: { message: 'A user session is required' } });
      }

      const accessToken = readSessionAccessToken(sessionValue.state);
      if (!accessToken || !isUiamCredential(accessToken)) {
        return response.badRequest({
          body: { message: 'The current session has no UIAM access token' },
        });
      }

      try {
        const projects = (
          await Promise.all(
            SERVERLESS_PROJECT_TYPES.map((type) =>
              listProjectsOfType(cloudBaseUrl, type, accessToken)
            )
          )
        ).flat();

        return response.ok({ body: { projects } });
      } catch (error) {
        logger.error(`Failed to list serverless projects: ${getDetailedErrorMessage(error)}`);
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    }
  );
}

function readSessionAccessToken(state: unknown): string | undefined {
  if (!state || typeof state !== 'object') {
    return undefined;
  }

  const accessToken = (state as { accessToken?: unknown }).accessToken;
  return typeof accessToken === 'string' && accessToken.length > 0 ? accessToken : undefined;
}

async function listProjectsOfType(
  cloudBaseUrl: string,
  type: ServerlessProjectType,
  accessToken: string
): Promise<ServerlessProjectSummary[]> {
  const url = new URL(`/api/v1/serverless/projects/${type}`, cloudBaseUrl);
  let projectResponse: Response;
  try {
    projectResponse = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(PROJECT_LIST_TIMEOUT_MS),
    });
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
