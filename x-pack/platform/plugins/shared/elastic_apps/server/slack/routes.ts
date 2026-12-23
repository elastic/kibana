/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { badGateway, conflict, forbidden, notFound, tooManyRequests } from '@hapi/boom';
import { RelayRequestError } from '@kbn/actions-plugin/server';
import {
  type SlackAppAvailableChannelsResponse,
  type SlackAppBindChannelResponse,
  type SlackAppBindingsResponse,
  type SlackAppConfirmResponse,
  type SlackAppConnectResponse,
  type SlackAppDisconnectResponse,
  type SlackAppStatusResponse,
  type SlackAppUnbindChannelResponse,
} from '@kbn/elastic-apps-common';
import { createServerRoute } from '../routes/create_server_route';
import type { ElasticAppsProvider } from '../types';
import { SlackAppService } from './service';

const autojoinQuery = () =>
  z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true');

function throwRelayError(error: RelayRequestError): never {
  const msg = error.relayMessage ?? error.message;
  // Boom `data` becomes the response's `attributes.data`, where the UI reads `reason`.
  const data = error.reason ? { reason: error.reason } : undefined;
  if (error.statusCode === 409) throw conflict(msg, data ?? { reason: 'channel_taken' });
  if (error.statusCode === 403) throw forbidden(msg, data);
  if (error.statusCode === 404) throw notFound(msg, data);
  if (error.statusCode === 429) throw tooManyRequests(msg, data);
  throw badGateway(msg, data);
}

/** Built once the providing solution names the privileges its users need. */
export const createSlackRoutes = ({
  read,
  manage,
  configure,
}: ElasticAppsProvider['privileges']) => {
  const connectSlackAppRoute = createServerRoute({
    endpoint: 'POST /internal/elastic_apps/slack/connect',
    options: {
      access: 'internal',
      summary: 'Start the Elastic Slack App install',
      description:
        'Starts the Slack OAuth install and returns the authorization URL. Serverless with xpack.actions.relay.uiam.enabled sends a UIAM service-account id; otherwise it mints a managed API key.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() => z.object({})),
    handler: async ({ request, server }): Promise<SlackAppConnectResponse> => {
      try {
        return await new SlackAppService(server).connect(request);
      } catch (error) {
        // Surface the Relay's own reason (e.g. "workspace already bound") instead
        // of a generic 500. AppUnavailableError is a StatusError, so it's
        // already mapped to a 400 by createServerRoute.
        if (error instanceof RelayRequestError) {
          throw badGateway(error.relayMessage ?? error.message);
        }
        throw error;
      }
    },
  });

  const statusSlackAppRoute = createServerRoute({
    endpoint: 'GET /internal/elastic_apps/slack/status',
    options: {
      access: 'internal',
      summary: 'Get Elastic Slack App connection status',
      description:
        'Returns whether the Elastic Slack App is available and its current connection state. For callers who can manage the connection, it also advances an in-progress install when the Relay reports completion.',
    },
    security: {
      authz: {
        requiredPrivileges: [read],
        extendedPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() => z.object({})),
    handler: async ({ request, server }): Promise<SlackAppStatusResponse> => {
      const canAdvanceInstall =
        request.authzResult?.[manage] === true && request.authzResult?.[configure] === true;
      return new SlackAppService(server).getStatus(request, { canAdvanceInstall });
    },
  });

  const confirmSlackAppRoute = createServerRoute({
    endpoint: 'POST /internal/elastic_apps/slack/confirm',
    options: {
      access: 'internal',
      summary: 'Confirm the connected Slack workspace',
      description:
        'Marks the connection connected once the admin confirms the Slack workspace the install registered. Returns 409 if a different workspace is awaiting confirmation.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() =>
      z.object({
        body: z.object({ tenantKey: z.string().min(1).max(64) }),
      })
    ),
    handler: async ({ params, request, server }): Promise<SlackAppConfirmResponse> => {
      return new SlackAppService(server).confirm(request, params.body.tenantKey);
    },
  });

  const disconnectSlackAppRoute = createServerRoute({
    endpoint: 'POST /internal/elastic_apps/slack/disconnect',
    options: {
      access: 'internal',
      summary: 'Disconnect the Elastic Slack App',
      description:
        'Cancels an install or disconnects the workspace. With `cancelPendingInstall`, refuses to disconnect a confirmed workspace. With `tenantKey`, returns 409 if a different workspace is stored.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() =>
      z.object({
        body: z
          .object({
            tenantKey: z.string().min(1).max(64).optional(),
            cancelPendingInstall: z.boolean().optional(),
          })
          .nullish(),
      })
    ),
    handler: async ({ params, request, server }): Promise<SlackAppDisconnectResponse> => {
      try {
        return await new SlackAppService(server).disconnect(request, params?.body ?? {});
      } catch (error) {
        if (error instanceof RelayRequestError) throwRelayError(error);
        throw error;
      }
    },
  });

  const bindingsSlackAppRoute = createServerRoute({
    endpoint: 'GET /internal/elastic_apps/slack/bindings',
    options: {
      access: 'internal',
      summary: 'List bound Slack channels',
      description:
        'Returns a single page of Slack channel bindings for the connected workspace, as reported by the Relay. Use `cursor` (from a previous response `nextCursor`) and `perPage` to paginate.',
    },
    security: {
      authz: {
        requiredPrivileges: [read],
      },
    },
    params: lazySchema(() =>
      z.object({
        query: z.object({
          cursor: z.string().max(1024).optional(),
          perPage: z.coerce.number().int().min(1).max(200).optional(),
        }),
      })
    ),
    handler: async ({ params, request, server }): Promise<SlackAppBindingsResponse> => {
      try {
        return await new SlackAppService(server).listBindings(request, params.query);
      } catch (error) {
        if (error instanceof RelayRequestError) throwRelayError(error);
        throw error;
      }
    },
  });

  const availableChannelsSlackAppRoute = createServerRoute({
    endpoint: 'GET /internal/elastic_apps/slack/available_channels',
    options: {
      access: 'internal',
      summary: 'List Slack channels that can be connected',
      description:
        'Returns the public channels the Elastic Slack App is in that no deployment has connected yet, as reported by the Relay. With autojoin=true, also returns the ones it can join. Private channels are never listed.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() => z.object({ query: z.strictObject({ autojoin: autojoinQuery() }) })),
    handler: async ({ params, request, server }): Promise<SlackAppAvailableChannelsResponse> => {
      try {
        return await new SlackAppService(server).listAvailableChannels(request, {
          autojoin: params.query.autojoin,
        });
      } catch (error) {
        if (error instanceof RelayRequestError) throwRelayError(error);
        throw error;
      }
    },
  });

  const bindChannelSlackAppRoute = createServerRoute({
    endpoint: 'POST /internal/elastic_apps/slack/bindings/{channelId}/bind',
    options: {
      access: 'internal',
      summary: 'Bind a Slack channel to this deployment',
      description:
        'Claims an unclaimed channel for this deployment (put-if-absent). With autojoin=true, the Elastic Slack App first joins a public channel it is not in. Returns 409 if the channel is already claimed by another deployment.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() =>
      z.object({
        path: z.object({ channelId: z.string().max(32) }),
        query: z.strictObject({ autojoin: autojoinQuery() }),
      })
    ),
    handler: async ({ params, request, server }): Promise<SlackAppBindChannelResponse> => {
      try {
        await new SlackAppService(server).bindChannel(request, params.path.channelId, {
          autojoin: params.query.autojoin,
        });
      } catch (error) {
        if (error instanceof RelayRequestError) throwRelayError(error);
        throw error;
      }
      return { status: 'bound' };
    },
  });

  const unbindChannelSlackAppRoute = createServerRoute({
    endpoint: 'POST /internal/elastic_apps/slack/bindings/{channelId}/unbind',
    options: {
      access: 'internal',
      summary: 'Unbind a Slack channel from this deployment',
      description:
        'Releases a channel binding owned by this deployment. Returns 404 if no explicit binding exists; 403 if owned by a different deployment.',
    },
    security: {
      authz: {
        requiredPrivileges: [manage, configure],
      },
    },
    params: lazySchema(() =>
      z.object({
        path: z.object({ channelId: z.string().max(32) }),
      })
    ),
    handler: async ({ params, request, server }): Promise<SlackAppUnbindChannelResponse> => {
      try {
        await new SlackAppService(server).unbindChannel(request, params.path.channelId);
      } catch (error) {
        if (error instanceof RelayRequestError) throwRelayError(error);
        throw error;
      }
      return { status: 'unbound' };
    },
  });

  return {
    ...connectSlackAppRoute,
    ...statusSlackAppRoute,
    ...confirmSlackAppRoute,
    ...disconnectSlackAppRoute,
    ...bindingsSlackAppRoute,
    ...availableChannelsSlackAppRoute,
    ...bindChannelSlackAppRoute,
    ...unbindChannelSlackAppRoute,
  };
};
