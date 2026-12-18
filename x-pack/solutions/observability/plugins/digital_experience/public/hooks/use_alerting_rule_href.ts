/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import {
  ALERTING_V2_EPISODES_LOCATOR,
  ALERTING_V2_RULES_LOCATOR,
} from '@kbn/alerting-v2-constants';
import type {
  AlertingV2EpisodesLocatorParams,
  AlertingV2RulesLocatorParams,
} from '@kbn/alerting-v2-plugin/public';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import { useKibanaServices } from './use_kibana_services';

const useObservabilityAlertingHost = () => {
  const { alertingVTwo } = useKibanaServices();
  return useMemo(
    () =>
      alertingVTwo
        ? createObservabilityAlertingV2Host(alertingVTwo.createAlertingV2HostApp)
        : undefined,
    [alertingVTwo]
  );
};

const useAlertingRulesLocator = () => {
  const { share } = useKibanaServices();
  const locator = share.url.locators.get<AlertingV2RulesLocatorParams>(ALERTING_V2_RULES_LOCATOR);
  const host = useObservabilityAlertingHost()?.rules;
  return { locator, host };
};

/** Builds links to the details of a Universal Alerting rule in Observability Alerting. */
export const useAlertingRuleHrefOf = (): ((ruleId: string) => string | undefined) => {
  const { locator, host } = useAlertingRulesLocator();

  return useCallback(
    (ruleId) => (locator && host ? locator.getRedirectUrl({ ruleId, host }) : undefined),
    [locator, host]
  );
};

/** The link to the Rules list in Observability Alerting. */
export const useAlertingRulesListHref = (): string | undefined => {
  const { locator, host } = useAlertingRulesLocator();

  return useMemo(
    () => (locator && host ? locator.getRedirectUrl({ page: 'list', host }) : undefined),
    [locator, host]
  );
};

/** Builds links to the details of a Universal Alerting alert (episode) in Observability Alerting. */
export const useAlertingEpisodeHrefOf = (): ((episodeId: string) => string | undefined) => {
  const { share } = useKibanaServices();
  const locator = share.url.locators.get<AlertingV2EpisodesLocatorParams>(
    ALERTING_V2_EPISODES_LOCATOR
  );
  const host = useObservabilityAlertingHost()?.alerts;

  return useCallback(
    (episodeId) => (locator && host ? locator.getRedirectUrl({ episodeId, host }) : undefined),
    [locator, host]
  );
};
