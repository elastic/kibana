/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import { distinctUntilChanged, map } from 'rxjs';
import { CONTEXT_ENGINE_HOSTED_APP_ID } from '../common/features';
import { registerContextEngineStepDefinitions } from './step_types';
import type {
  AgentBuilderIntegration,
  ContextEnginePluginSetup,
  ContextEnginePluginStart,
  ContextEngineSetupDependencies,
  ContextEngineStartDependencies,
} from './types';

const APP_TITLE = i18n.translate('xpack.contextEngine.app.title', {
  defaultMessage: 'Context',
});

export class ContextEnginePlugin implements Plugin<
  ContextEnginePluginSetup,
  ContextEnginePluginStart,
  ContextEngineSetupDependencies,
  ContextEngineStartDependencies
> {
  private agentBuilderPromise: Promise<AgentBuilderPluginStart | undefined> =
    Promise.resolve(undefined);

  /** Registered suggest-automation hooks from context_engine_agent_builder. */
  private agentBuilderIntegration?: AgentBuilderIntegration;

  constructor(_context: PluginInitializerContext) {}

  setup(
    core: CoreSetup<ContextEngineStartDependencies, ContextEnginePluginStart>,
    setupDeps: ContextEngineSetupDependencies
  ): ContextEnginePluginSetup {
    registerContextEngineStepDefinitions(setupDeps.workflowsExtensions);

    this.setupAgentBuilderStart(core);

    return {
      // Context renders inside Arc and has no chrome of its own, so the adapter is not used.
      registerAppChromeAdapter: () => {},
    };
  }

  private setupAgentBuilderStart(core: CoreSetup<ContextEngineStartDependencies>): void {
    try {
      this.agentBuilderPromise = core.plugins
        .onStart<{ agentBuilder: AgentBuilderPluginStart }>('agentBuilder')
        .then(({ agentBuilder }) => (agentBuilder.found ? agentBuilder.contract : undefined))
        .catch(() => undefined);
    } catch {
      this.agentBuilderPromise = Promise.resolve(undefined);
    }
  }

  start(core: CoreStart, plugins: ContextEngineStartDependencies): ContextEnginePluginStart {
    const canShow = core.application.capabilities.contextEngine?.show === true;

    // Arc hosts Context's pages under its own path segment.
    plugins.arc.registerHostedApp({
      id: CONTEXT_ENGINE_HOSTED_APP_ID,
      title: APP_TITLE,
      icon: 'tableSparkles',
      keywords: ['context', 'ai index', 'context engine'],
      // The setting can change without a page reload, so this is an observable.
      isAvailable$: core.uiSettings.get$<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID, false).pipe(
        map((isEnabled) => isEnabled && canShow),
        distinctUntilChanged()
      ),
      mount: async ({ element, history, appId, basePath, setBreadcrumbs }) => {
        const [{ mountApp }, { createAnalyzeChatOpener }] = await Promise.all([
          import('./application'),
          import('./analyze_chat_opener'),
        ]);
        const agentBuilder = await this.agentBuilderPromise;
        const chatOpener = createAnalyzeChatOpener({ coreStart: core, agentBuilder });
        return mountApp({
          core,
          plugins,
          element,
          history,
          host: { appId, basePath, setBreadcrumbs },
          getChatOpener: () => chatOpener,
          getAgentBuilderIntegration: () => this.agentBuilderIntegration,
        });
      },
    });

    return {
      registerAgentBuilderIntegration: (integration: AgentBuilderIntegration) => {
        this.agentBuilderIntegration = integration;
      },
    };
  }

  stop() {}
}
