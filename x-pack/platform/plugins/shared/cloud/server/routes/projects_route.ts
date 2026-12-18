/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { timeoutSignal } from '@kbn/std';
import {
  HTTPAuthorizationHeader,
  isUiamBearerCredential,
  type UiamAuthzRequestHandlerContext,
} from '@kbn/core-security-server';
import type { RouteOptions } from '.';
import { PROJECTS_ROUTE } from '../../common/constants';
import type {
  CloudProjectsProbe,
  CloudProjectsResponse,
  CloudProjectsSkipReason,
} from '../../common/types';

export const PROJECTS_API_TIMEOUT_MS = 5_000;

const PROJECT_TYPE = 'elasticsearch';
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export interface ProjectSwitcherRouteConfig {
  enabled: boolean;
  isServerless: boolean;
  /** Cloud API base URL without a trailing slash, e.g. `https://cloud.elastic.co/api/v1`. */
  apiUrl?: string;
}

/**
 * Resolves the Cloud API base URL: the explicit `api_url` setting, or `${base_url}/api/v1`.
 */
export const resolveProjectsApiUrl = ({
  apiUrl,
  baseUrl,
}: {
  apiUrl?: string;
  baseUrl?: string;
}): string | undefined => {
  const url = apiUrl ?? (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/api/v1` : undefined);
  return url?.replace(/\/+$/, '');
};

const countItems = async (response: Response): Promise<number | null> => {
  try {
    const body: { items?: readonly object[] } | null = await response.json();
    return Array.isArray(body?.items) ? body.items.length : null;
  } catch {
    return null;
  }
};

const discardBody = async (response: Response): Promise<null> => {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release.
  }
  return null;
};

// Returns a system error code such as `ENOTFOUND`, never a message that could echo request data.
const getErrorCode = (error: Error): string | undefined => {
  const { cause } = error;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && ERROR_CODE_PATTERN.test(code) ? code : undefined;
};

const getStatusCode = (error: unknown): number | null => {
  const output = error instanceof Error && 'output' in error ? error.output : undefined;
  const statusCode =
    typeof output === 'object' && output !== null && 'statusCode' in output
      ? output.statusCode
      : undefined;
  return typeof statusCode === 'number' ? statusCode : null;
};

const probeProjectsApi = async ({
  apiUrl,
  uiam,
  logger,
}: {
  apiUrl: string;
  uiam: UiamAuthzRequestHandlerContext;
  logger: Logger;
}): Promise<CloudProjectsProbe> => {
  const startedAt = performance.now();
  const getLatencyMs = () => Math.round(performance.now() - startedAt);

  let ephemeralToken: string;
  try {
    // UIAM authenticates the session together with Kibana's client authentication and issues a
    // token that stands on its own, so nothing but that token has to leave the UIAM channel.
    ephemeralToken = await uiam.getEphemeralToken();
  } catch (error) {
    const latencyMs = getLatencyMs();
    const statusCode = getStatusCode(error);
    logger.warn(
      `UIAM did not issue an ephemeral token (status ${statusCode ?? 'unavailable'}) after ${latencyMs} ms`
    );
    return { statusCode, itemCount: null, latencyMs, error: 'token_exchange' };
  }

  const deadline = timeoutSignal(PROJECTS_API_TIMEOUT_MS);
  try {
    const response = await fetch(`${apiUrl}/serverless/projects/${PROJECT_TYPE}`, {
      method: 'GET',
      // The ephemeral token only. Kibana's UIAM shared secret (`x-client-authentication`) is never sent.
      headers: { Authorization: new HTTPAuthorizationHeader('Bearer', ephemeralToken).toString() },
      // Following a redirect could hand the token to another host.
      redirect: 'manual',
      signal: deadline,
    });
    const itemCount = response.ok ? await countItems(response) : await discardBody(response);
    const latencyMs = getLatencyMs();

    logger.debug(`Cloud projects API responded with status ${response.status} in ${latencyMs} ms`);
    return { statusCode: response.status, itemCount, latencyMs, error: null };
  } catch (error) {
    const latencyMs = getLatencyMs();
    const isTimeout = error instanceof Error && error.name === 'TimeoutError';
    const code = !isTimeout && error instanceof Error ? getErrorCode(error) : undefined;
    const kind = isTimeout ? 'timeout' : 'network';

    logger.warn(
      `Cloud projects API request failed (${kind}${code ? `: ${code}` : ''}) after ${latencyMs} ms`
    );
    return { statusCode: null, itemCount: null, latencyMs, error: kind };
  } finally {
    deadline.dispose();
  }
};

export const setProjectsRoute = ({
  logger,
  router,
  projectSwitcher,
}: RouteOptions & { projectSwitcher: ProjectSwitcherRouteConfig }) => {
  const { enabled, isServerless, apiUrl } = projectSwitcher;

  router.versioned
    .get({
      path: PROJECTS_ROUTE,
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route only calls the Cloud API with a token UIAM issues for the current user',
        },
      },
    })
    .addVersion({ version: '1', validate: false }, async (context, request, response) => {
      const skip = (skipped: CloudProjectsSkipReason) => {
        const body: CloudProjectsResponse = { probe: null, skipped };
        return response.ok({ body });
      };

      if (!enabled) {
        return skip('disabled');
      }
      if (!isServerless) {
        return skip('not_serverless');
      }
      if (!apiUrl) {
        return skip('api_url_missing');
      }

      const { uiam } = (await context.core).security.authz;
      if (!uiam) {
        return skip('uiam_disabled');
      }

      const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
      if (!authorization || !isUiamBearerCredential(authorization)) {
        return skip('not_uiam_credential');
      }

      const probe = await probeProjectsApi({ apiUrl, uiam, logger });
      const body: CloudProjectsResponse = { probe };
      return response.ok({ body });
    });
};
