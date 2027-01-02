/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { createServerRouteFactory } from '@kbn/server-route-repository';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository-utils';
import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import type { IScopedClusterClient, KibanaRequest } from '@kbn/core/server';
import type { AuthorizationServiceSetup } from '@kbn/security-plugin-types-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { DIGITAL_EXPERIENCE_ENABLED_FLAG } from '../../common/feature_flags';
import type { SessionsSettings } from '../../common/sessions';
import type { SessionsSetUpBackoff } from '../services/sessions/sessions_set_up_backoff';
import type { AlertsServices } from '../services/alerts/alerts_service';
import type { ScheduledReportsWorkflowsServices } from '../lib/report/scheduled_reports_service';
import { describeError, toClientError } from '../lib/helpers/errors';

/** What sessions need from other plugins, available once they have started. */
export interface SessionsServices {
  /** Runs the summaries task; without it, sessions can't be enabled. */
  taskManager: TaskManagerStartContract | undefined;
  /** Whether Kibana can store the task's API key, which needs an encryption key. */
  canEncrypt: boolean;
  /** Checks privileges across spaces; undefined without the security plugin. */
  authz: AuthorizationServiceSetup | undefined;
}

export interface DigitalExperienceRouteHandlerResources extends DefaultRouteHandlerResources {
  /** Optional: only the Classic source needs it. */
  plugins: { apmDataAccess?: ApmDataAccessPluginSetup };
  isServerless: boolean;
  /** Whether the ux plugin is enabled; the Classic RUM source needs it, like the browser does. */
  isUxEnabled: boolean;
  /** `xpack.digital_experience.sessions` of kibana.yml: the summaries task's default settings. */
  sessionsSettingsDefaults: SessionsSettings;
  /** The settings the summaries task runs with: the ones saved in the app over kibana.yml's. */
  getSessionsSettings: () => Promise<SessionsSettings>;
  getSessionsServices: () => Promise<SessionsServices>;
  getScheduledReportsServices: () => Promise<ScheduledReportsWorkflowsServices>;
  getAlertsServices: () => Promise<AlertsServices>;
  sessionsSetUpBackoff: SessionsSetUpBackoff;
  /**
   * Whether this is a serverless project with cross-project search (CPS) on: its views then read
   * the projects the space routes to, and not the remote clusters of the space's settings.
   */
  isCrossProjectSearch: () => boolean;
  /** A client of the user whose searches CPS routes to the projects of the request's space. */
  getCpsScopedClient: (request: KibanaRequest) => Promise<IScopedClusterClient>;
}

/**
 * The resources with the request's Elasticsearch client routed to the space's projects under CPS,
 * so every search of a route reads them, and marked so that the views read the indices of this
 * project alone: CPS adds the other projects by itself, with no `cluster:` prefix.
 */
const withCpsRouting = <T extends DigitalExperienceRouteHandlerResources>(resources: T): T => {
  const { context, request, isCrossProjectSearch, getCpsScopedClient } = resources;
  if (!isCrossProjectSearch()) {
    return resources;
  }
  // Proxies, not copies: the core context keeps its fields as getters of its class, over private
  // fields, which a spread or `Object.create` would not carry (`savedObjects`, `uiSettings` and the
  // rest would be undefined), and which must run on the original. Only what changes is overridden.
  const routedCore = context.core.then(async (coreContext) => {
    const client = await getCpsScopedClient(request);
    return new Proxy(coreContext, {
      get: (target, property) => {
        if (property === 'elasticsearch') {
          return { client };
        }
        if (property === 'isCrossProjectSearch') {
          return true;
        }
        return Reflect.get(target, property, target);
      },
      has: (target, property) =>
        property === 'isCrossProjectSearch' || Reflect.has(target, property),
    });
  });
  const routedContext = new Proxy(context, {
    get: (target, property) =>
      property === 'core' ? routedCore : Reflect.get(target, property, target),
  });
  return new Proxy(resources, {
    get: (target, property) =>
      property === 'context' ? routedContext : Reflect.get(target, property, target),
  });
};

const createServerRoute = createServerRouteFactory<
  DigitalExperienceRouteHandlerResources,
  undefined
>();

/** Creates a route whose errors are logged and answered without the Elasticsearch details. */
export const createDigitalExperienceServerRoute: typeof createServerRoute = ({
  handler,
  ...route
}) =>
  createServerRoute({
    ...route,
    handler: async (resources) => {
      const { featureFlags } = await resources.context.core;
      if (!(await featureFlags.getBooleanValue(DIGITAL_EXPERIENCE_ENABLED_FLAG, false))) {
        throw notFound();
      }

      try {
        return await handler(withCpsRouting(resources));
      } catch (error) {
        const clientError = toClientError(error);
        if (clientError !== error) {
          resources.logger.error(`${route.endpoint} failed: ${describeError(error)}`);
        }
        throw clientError;
      }
    },
  });
