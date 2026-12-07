/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { ALERTING_V2_RULES_LOCATOR } from '@kbn/alerting-v2-constants';
import type { AlertingV2RulesLocatorParams } from '@kbn/alerting-v2-plugin/public';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import { useKibanaServices } from './use_kibana_services';

/**
 * Builds links to Universal Alerting rule details in Observability Alerting, which `undefined`
 * stands in for when Universal Alerting isn't available.
 */
export const useAlertingRuleHrefOf = (): ((ruleId: string) => string | undefined) => {
  const { share, alertingVTwo } = useKibanaServices();
  const locator = share.url.locators.get<AlertingV2RulesLocatorParams>(ALERTING_V2_RULES_LOCATOR);
  const host = useMemo(
    () =>
      alertingVTwo
        ? createObservabilityAlertingV2Host(alertingVTwo.createAlertingV2HostApp).rules
        : undefined,
    [alertingVTwo]
  );

  return useCallback(
    (ruleId) => (locator && host ? locator.getRedirectUrl({ ruleId, host }) : undefined),
    [locator, host]
  );
};
