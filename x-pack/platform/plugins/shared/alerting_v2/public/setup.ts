/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Container } from 'inversify';
import { PluginStart } from '@kbn/core-di';
import { PluginInitializer } from '@kbn/core-di-browser';
import type { CoreStart, StartServicesAccessor, AnalyticsServiceSetup } from '@kbn/core/public';
import type { SharePluginSetup } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { LensPublicSetup, LensPublicStart } from '@kbn/lens-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import { DEFAULT_SPACE_ID } from '@kbn/spaces-plugin/common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_EPISODES_LOCATOR,
  ALERTING_V2_RULES_LOCATOR,
} from '@kbn/alerting-v2-constants';
import type { UiActionsSetup, UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { ANNOTATION_CLICK_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/public';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { PluginInitializerContext } from '@kbn/core/public';
import {
  canAccessAlertingV2Rules,
  isAlertingV2AvailableInSolution,
  isAlertingV2Enabled,
} from '@kbn/alerting-v2-utils';
import { ALERTING_V2_RULE_API_PATH } from './constants';
import { isPocSettingEnabled } from './lib/poc_settings';
import {
  openAnnotationClickPopover,
  trackPointer,
} from './lib/alert_episode_annotations/annotation_click_popover';
import {
  createAlertEpisodesAnnotationClickAction,
  type EpisodeClick,
} from './lib/alert_episode_annotations/annotation_click_action';
import { openEpisodeDetailsFlyout } from './lib/alert_episode_annotations/episode_details_flyout';
import { createAlertEpisodesGroupExtension } from './lib/alert_episode_annotations/annotation_group_extension';
import { fetchEpisodeInvestigations } from './lib/alert_episode_annotations/fetch_episode_investigations';
import { fetchRulesByIds } from '@kbn/alerting-v2-episodes-ui/apis/fetch_rules_by_ids';
import { createAlertEpisodesOverlayProvider } from './lib/alert_episode_annotations/alert_episodes_overlay_provider';
import { registerTriggerDefinitions } from './lib/workflow_extensions/register_trigger_definitions';
import { registerCreateAlertEventStep } from './lib/workflow_extensions/register_create_alert_event_step';
import { registerCreateSignalEventStep } from './lib/workflow_extensions/register_create_signal_event_step';
import { setKibanaServices } from './kibana_services';
import type { AlertingV2UIConfig } from './kibana_services';
import {
  AlertingV2RulesLocatorDefinition,
  AlertingV2RuleLibraryLocatorDefinition,
  AlertingV2EpisodesLocatorDefinition,
  AlertingV2ActionPoliciesLocatorDefinition,
  AlertingV2ExecutionHistoryLocatorDefinition,
  OBSERVABILITY_ALERTING_HOST,
  type AlertingV2EpisodesLocatorParams,
  type AlertingV2RulesLocatorParams,
} from '../common/locators';

/** KQL for the episodes list, in its field vocabulary: `alert.id` is the episode id. */
const getEpisodesQueryString = (episodeIds: readonly string[]): string =>
  `alert.id : (${episodeIds.map((id) => `"${id.replace(/["\\]/g, '\\$&')}"`).join(' or ')})`;

/** The rules API caps a page at 100 rules; the overlay matches against the first page only. */
const OVERLAY_RULES_PAGE_SIZE = 100;

/**
 * Registers the alert episodes overlay on Lens XY charts. Lens needs providers at setup, so the
 * provider reads start services through closures and stays off until they resolve.
 */
const registerAlertEpisodesOverlay = (
  lens: LensPublicSetup,
  getStartServices: StartServicesAccessor,
  onEpisodesClick: (click: EpisodeClick) => void
): void => {
  let coreStart: CoreStart | undefined;
  let spaces: SpacesPluginStart | undefined;
  void getStartServices().then(([core]) => {
    coreStart = core;
    spaces = core.injection.getContainer().get(PluginStart('spaces')) as SpacesPluginStart;
  });

  lens.registerXYOverlayProvider(
    createAlertEpisodesOverlayProvider({
      isEnabled: () =>
        isPocSettingEnabled('overlay') &&
        coreStart !== undefined &&
        canAccessAlertingV2Rules(coreStart) &&
        isAlertingV2AvailableInSolution(coreStart.chrome.getActiveSolutionNavId()),
      listRules: async (signal) => {
        if (!coreStart) {
          return [];
        }
        const { items } = await coreStart.http.get<FindRulesResponse>(ALERTING_V2_RULE_API_PATH, {
          query: { per_page: OVERLAY_RULES_PAGE_SIZE },
          signal,
        });
        return items;
      },
      getSpaceId: async () => (await spaces?.getActiveSpace())?.id ?? DEFAULT_SPACE_ID,
      onEpisodesClick,
    })
  );
};

/**
 * Opens the popover of clicked alert episodes, the same for the library group and the overlay:
 * each row links to its episode's details flyout and its rule, and a grouped marker links to the
 * filtered episodes list.
 */
const createEpisodesClickHandler = (
  share: SharePluginSetup,
  getStartServices: StartServicesAccessor
): ((click: EpisodeClick) => void) => {
  trackPointer();
  const host = OBSERVABILITY_ALERTING_HOST.alerts;
  const getEpisodesLocator = () =>
    share.url.locators.get<AlertingV2EpisodesLocatorParams>(ALERTING_V2_EPISODES_LOCATOR);
  const getRulesLocator = () =>
    share.url.locators.get<AlertingV2RulesLocatorParams>(ALERTING_V2_RULES_LOCATOR);
  const getRuleParams = (ruleId: string): AlertingV2RulesLocatorParams => ({
    host: OBSERVABILITY_ALERTING_HOST.rules,
    ruleId,
    page: 'details',
  });
  // Rule names by ID, kept across clicks: a rename shows after a page reload
  const ruleNameCache = new Map<string, string>();
  const getRuleNames = async (
    http: CoreStart['http'],
    ruleIds: string[]
  ): Promise<Record<string, string>> => {
    const missing = ruleIds.filter((id) => !ruleNameCache.has(id));
    if (missing.length > 0) {
      const rules = await fetchRulesByIds({ http, ids: missing });
      rules.forEach(({ id, metadata }) => ruleNameCache.set(id, metadata.name));
    }
    return Object.fromEntries(
      ruleIds.flatMap((id) => {
        const name = ruleNameCache.get(id);
        return name ? [[id, name]] : [];
      })
    );
  };
  const flyoutLinks = {
    getEpisodeDetailsHref: (episodeId: string) =>
      getEpisodesLocator()?.getRedirectUrl({ host, episodeId }) ?? '',
    getRuleDetailsHref: (ruleId: string) =>
      getRulesLocator()?.getRedirectUrl(getRuleParams(ruleId)) ?? '',
  };

  return (click) => {
    if (!isPocSettingEnabled('annotationClick')) {
      return;
    }
    void getStartServices().then(([coreStart]) =>
      openAnnotationClickPopover(coreStart, click, {
        onViewDetails: (episodeId) => openEpisodeDetailsFlyout(coreStart, episodeId, flyoutLinks),
        onOpenRule: (ruleId) => void getRulesLocator()?.navigate(getRuleParams(ruleId)),
        onOpenList: () =>
          void getEpisodesLocator()?.navigate({
            host,
            timeRange: click.timeRange,
            filters: { queryString: getEpisodesQueryString(click.episodeIds) },
          }),
        getRuleNames: (ruleIds) => getRuleNames(coreStart.http, ruleIds),
        getInvestigations: (episodeIds) => fetchEpisodeInvestigations(coreStart.http, episodeIds),
      })
    );
  };
};

/** Opens the episodes popover on a click on the alert episodes library group. */
const registerAlertEpisodesAnnotationClick = (
  uiActions: UiActionsSetup,
  onEpisodesClick: (click: EpisodeClick) => void
): void => {
  uiActions.addTriggerActionAsync(
    ANNOTATION_CLICK_TRIGGER,
    'alertingV2.annotationClick.openEpisodes',
    async () => createAlertEpisodesAnnotationClickAction(onEpisodesClick)
  );
};

/** Registers the plugin's share locators. */
const registerLocators = (share: SharePluginSetup): void => {
  share.url.locators.create(AlertingV2RulesLocatorDefinition);
  share.url.locators.create(AlertingV2RuleLibraryLocatorDefinition);
  share.url.locators.create(AlertingV2EpisodesLocatorDefinition);
  share.url.locators.create(AlertingV2ActionPoliciesLocatorDefinition);
  share.url.locators.create(AlertingV2ExecutionHistoryLocatorDefinition);
};

/** Resolves start services off the DI container and publishes them to the shared services registry. */
const wireKibanaServices = (coreStart: CoreStart, diContainer: Container): void => {
  const dashboardToken = PluginStart('dashboard');
  const dashboard = diContainer.isBound(dashboardToken)
    ? (diContainer.get(dashboardToken) as DashboardStart)
    : undefined;

  // Optional RuleFormServices field; used by ComposeDiscoverFlyout (CpsPicker), not artifacts UI.
  const cpsToken = PluginStart('cps');
  const cps = diContainer.isBound(cpsToken)
    ? (diContainer.get(cpsToken) as CPSPluginStart)
    : undefined;

  const configAccessor = diContainer.get<PluginInitializerContext<AlertingV2UIConfig>['config']>(
    PluginInitializer('config')
  );
  const { minimumScheduleInterval } = configAccessor.get<AlertingV2UIConfig>().rules;

  setKibanaServices({
    http: coreStart.http,
    notifications: coreStart.notifications,
    application: coreStart.application,
    uiSettings: coreStart.uiSettings,
    featureFlags: coreStart.featureFlags,
    data: diContainer.get(PluginStart('data')) as DataPublicPluginStart,
    dataViews: diContainer.get(PluginStart('dataViews')) as DataViewsPublicPluginStart,
    lens: diContainer.get(PluginStart('lens')) as LensPublicStart,
    expressions: diContainer.get(PluginStart('expressions')) as ExpressionsStart,
    uiActions: diContainer.get(PluginStart('uiActions')) as UiActionsStart,
    dashboard,
    cps,
    minimumScheduleInterval,
    container: diContainer,
  });
};

/** Registers the Agent Builder attachment types, lazily, when Agent Builder is available. */
const registerAgentBuilderAttachments = (diContainer: Container): void => {
  const agentBuilderToken = PluginStart('agentBuilder');
  if (!diContainer.isBound(agentBuilderToken)) {
    return;
  }

  const agentBuilder = diContainer.get(agentBuilderToken) as AgentBuilderPluginStart;
  import(
    /* webpackChunkName: "alerting_v2_rule_attachment" */
    './agent_builder/attachments/rule_attachment_definition'
  ).then(({ createRuleAttachmentDefinition, RULE_ATTACHMENT_TYPE: ruleAttachmentType }) => {
    agentBuilder.attachments.addAttachmentType(
      ruleAttachmentType,
      createRuleAttachmentDefinition({
        container: diContainer,
      })
    );
  });
  import(
    /* webpackChunkName: "alerting_v2_action_policy_attachment" */
    './agent_builder/attachments/action_policy_attachment_definition'
  ).then(
    ({
      createActionPolicyAttachmentDefinition,
      ACTION_POLICY_ATTACHMENT_TYPE: actionPolicyAttachmentType,
    }) => {
      agentBuilder.attachments.addAttachmentType(
        actionPolicyAttachmentType,
        createActionPolicyAttachmentDefinition({
          container: diContainer,
        })
      );
    }
  );
  import(
    /* webpackChunkName: "alerting_v2_alert_attachment" */
    './agent_builder/attachments/alert_attachment_definition'
  ).then(({ createAlertAttachmentDefinition, ALERT_ATTACHMENT_TYPE: alertAttachmentType }) => {
    agentBuilder.attachments.addAttachmentType(
      alertAttachmentType,
      createAlertAttachmentDefinition()
    );
  });
};

/**
 * The plugin's `OnSetup` hook: registers workflow extensions, change-history
 * telemetry, and share locators at setup, then wires the shared services
 * registry and Agent Builder attachments once start services are ready. Its
 * setup-stage dependencies are resolved declaratively by the `OnSetup` binding.
 */
export const registerOnSetup =
  (
    getStartServices: StartServicesAccessor,
    workflowsExtensions: WorkflowsExtensionsPublicPluginSetup,
    analytics: AnalyticsServiceSetup,
    share: SharePluginSetup,
    lens: LensPublicSetup,
    uiActions: UiActionsSetup
  ) =>
  (): void => {
    // The library group and the overlay open the same popover on click
    const onEpisodesClick = createEpisodesClickHandler(share, getStartServices);
    registerAlertEpisodesOverlay(lens, getStartServices, onEpisodesClick);
    // Rule tag controls on chart layers of the alert episodes library group
    lens.registerAnnotationGroupExtension(
      createAlertEpisodesGroupExtension({
        getHttp: async () => (await getStartServices())[0].http,
      })
    );
    registerAlertEpisodesAnnotationClick(uiActions, onEpisodesClick);
    registerTriggerDefinitions(workflowsExtensions);
    registerCreateAlertEventStep(workflowsExtensions);
    registerCreateSignalEventStep(workflowsExtensions);

    // Register change-history telemetry event types once, lazily, to keep the
    // React UI out of the page-load bundle.
    void import('@kbn/change-history-ui/telemetry')
      .then(({ registerChangeHistoryTelemetryEvents }) => {
        registerChangeHistoryTelemetryEvents(analytics);
      })
      .catch(() => {
        // Telemetry registration must not break plugin setup.
      });

    registerLocators(share);

    getStartServices().then(([coreStart]) => {
      // POC: header switches for the overlay and the annotation click action.
      void import('./lib/poc_settings_header_control').then(
        ({ registerPocSettingsHeaderControl }) => registerPocSettingsHeaderControl(coreStart)
      );

      const diContainer = coreStart.injection.getContainer();

      wireKibanaServices(coreStart, diContainer);

      if (!isAlertingV2Enabled(coreStart)) {
        return;
      }

      registerAgentBuilderAttachments(diContainer);
    });
  };
