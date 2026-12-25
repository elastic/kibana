/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import { registerRoutes } from '@kbn/server-route-repository';
import { catchError, exhaustMap, from, of, timer, type Subscription } from 'rxjs';
import { RELAY_APP_CONNECTION_SO_TYPE } from '@kbn/elastic-apps-common';
import { KIBANA_OBSERVABILITY_SOLUTION, type KibanaSolution } from '@kbn/projects-solutions-groups';
import { getRelayAppConnectionSavedObjectType } from './slack/saved_object';
import { SlackAppService } from './slack/service';
import { createSlackRoutes } from './slack/routes';
import type {
  ElasticAppsPluginSetup,
  ElasticAppsPluginSetupDependencies,
  ElasticAppsPluginStart,
  ElasticAppsPluginStartDependencies,
  ElasticAppsServer,
} from './types';

const SLACK_CONNECTOR_RECONCILE_INTERVAL_MS = 60_000;

export class ElasticAppsPlugin implements Plugin<
  ElasticAppsPluginSetup,
  ElasticAppsPluginStart,
  ElasticAppsPluginSetupDependencies,
  ElasticAppsPluginStartDependencies
> {
  private readonly logger: Logger;
  private readonly kibanaVersion: string;
  private readonly isDev: boolean;
  private readonly subscriptions: Subscription[] = [];
  // Filled in at start; routes and the provider only run after that.
  private readonly server = {} as ElasticAppsServer;

  constructor(context: PluginInitializerContext) {
    this.logger = context.logger.get();
    this.kibanaVersion = context.env.packageInfo.version;
    this.isDev = context.env.mode.dev;
  }

  public setup(
    core: CoreSetup,
    plugins: ElasticAppsPluginSetupDependencies
  ): ElasticAppsPluginSetup {
    Object.assign(this.server, {
      logger: this.logger,
      kibanaVersion: this.kibanaVersion,
      cloud: plugins.cloud,
      isServerless: plugins.cloud?.isServerlessEnabled ?? false,
    });

    // Stateful Kibana loads every solution, and only Observability uses the apps there.
    const activeSolution: KibanaSolution =
      plugins.cloud?.serverless.projectType ?? KIBANA_OBSERVABILITY_SOLUTION;

    return {
      registerProvider: (provider) => {
        if (provider.solution !== activeSolution) {
          this.logger.debug(
            `Ignoring the ${provider.solution} Elastic apps provider in a ${activeSolution} deployment`
          );
          return;
        }
        if (this.server.provider) {
          throw new Error(`An Elastic apps provider for ${activeSolution} is already registered`);
        }
        this.server.provider = provider;
        // Only with a provider, so projects without one don't carry the type's mappings.
        core.savedObjects.registerType(getRelayAppConnectionSavedObjectType());
        registerRoutes({
          repository: createSlackRoutes(provider.privileges),
          dependencies: { server: this.server },
          core,
          logger: this.logger,
          runDevModeChecks: this.isDev,
        });
      },
    };
  }

  public start(
    core: CoreStart,
    plugins: ElasticAppsPluginStartDependencies
  ): ElasticAppsPluginStart {
    Object.assign(this.server, {
      core,
      security: plugins.security,
      actions: plugins.actions,
      licensing: plugins.licensing,
      agentBuilder: plugins.agentBuilder,
      relayClient: plugins.actions.getRelayClient(),
    });

    const service = new SlackAppService(this.server);

    // The Elastic Slack connector is in-memory, so it survives neither a restart nor a connect
    // handled by another node. The connection document is namespace-agnostic, so one internal
    // client covers the deployment. Relay config and the provider are fixed by start, so skip the
    // poller when either is absent rather than ticking a reconcile loop that can never do anything.
    if (this.server.relayClient && this.server.provider) {
      const soClient = new SavedObjectsClient(
        core.savedObjects.createInternalRepository([RELAY_APP_CONNECTION_SO_TYPE])
      );

      // `timer(0, …)` makes the first tick the startup restore. `catchError` must stay inside the
      // inner observable: outside it, one failed tick would end the loop for the process's lifetime.
      this.subscriptions.push(
        timer(0, SLACK_CONNECTOR_RECONCILE_INTERVAL_MS)
          .pipe(
            exhaustMap(() =>
              from(service.reconcileConnector(soClient)).pipe(
                catchError((error: unknown) => {
                  this.logger.warn(
                    `Failed to reconcile the Elastic Slack connector: ${
                      error instanceof Error ? error.message : String(error)
                    }`
                  );
                  return of(undefined);
                })
              )
            )
          )
          .subscribe()
      );
    }

    return {
      slack: {
        getStatus: (request, options) => service.getStatus(request, options),
        listBindings: (request, options) => service.listBindings(request, options),
        isChannelBound: (request, channelId) => service.isChannelBound(request, channelId),
      },
    };
  }

  public stop() {
    this.subscriptions.forEach((subscription) => subscription.unsubscribe());
  }
}
