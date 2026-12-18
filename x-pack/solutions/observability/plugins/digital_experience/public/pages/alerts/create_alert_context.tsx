/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useHistory } from 'react-router-dom';
import type { CreateRuleOptionsFlyoutProps } from '@kbn/alerting-v2-plugin/public';
import { hasAlertingV2Capability, isAlertingV2Enabled } from '@kbn/alerting-v2-utils';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { i18n } from '@kbn/i18n';
import { buildAlertRuleData, isMobileAlertTemplate } from '../../../common/alert_templates';
import type { OverviewFilters } from '../../../common/overview_filters';
import type { CreateAlertRuleInput } from '../../../common/types/alerts';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';

/** What a web view narrows its data by, which the alerts its cards start apply. */
export interface OverviewAlertContext {
  serviceName: string;
  environment?: string;
  filters?: OverviewFilters;
  /** The view's KQL query, which a web rule applies too. */
  kuery?: string;
}

export type CreateAlertPrefill = CreateAlertRuleInput & {
  enabled?: never;
  /** The view is also narrowed by filters that alert rules can't apply. */
  hasUnsupportedFilters?: boolean;
  /**
   * The view's KQL query: a web rule applies it, as the Overview's and the Errors tab's documents
   * are the rule's; a mobile view's reads the session summaries, whose fields the rule's events
   * don't have, so a mobile rule can't.
   */
  kuery?: string;
};

interface CreateAlertContextValue {
  available: boolean;
  /** Universal Alerting is available and the user has its Rules `read` privilege. */
  canReadRules: boolean;
  /** Universal Alerting is available and the user has its Rules `all` privilege. */
  canManageRules: boolean;
  /** The user can also read the rules' alerts, which takes Universal Alerting's Alerts privilege. */
  canReadAlerts: boolean;
  isStatusLoading: boolean;
  openCreateAlert: (prefill: CreateAlertPrefill) => void;
  rulesRevision: number;
}

const DEFAULT_CONTEXT: CreateAlertContextValue = {
  available: false,
  canReadRules: false,
  canManageRules: false,
  canReadAlerts: false,
  isStatusLoading: false,
  openCreateAlert: () => {},
  rulesRevision: 0,
};

const CreateAlertContext = createContext<CreateAlertContextValue>(DEFAULT_CONTEXT);

/**
 * Provides Universal Alerting availability and a single shared Create Alert flyout that any
 * Digital Experience view can open with its current application, filter, and metric context.
 */
export function CreateAlertProvider({ children }: { children: ReactNode }) {
  const apiClient = useApiClient();
  const services = useKibanaServices();
  const { alertingVTwo, http, notifications } = services;
  const history = useHistory();
  const alertingV2Enabled = isAlertingV2Enabled(services);
  const [serverAvailable, setServerAvailable] = useState(false);
  const available = alertingV2Enabled && serverAvailable;
  const canReadRules = available && hasAlertingV2Capability(services, 'rules', 'read');
  const canManageRules =
    available && !!alertingVTwo && hasAlertingV2Capability(services, 'rules', 'all');
  const canReadAlerts = canReadRules && hasAlertingV2Capability(services, 'alerts', 'read');
  const [isStatusLoading, setIsStatusLoading] = useState(alertingV2Enabled);
  const [initialRule, setInitialRule] = useState<CreateRuleOptionsFlyoutProps['initialRule']>();
  const [rulesRevision, setRulesRevision] = useState(0);

  useEffect(() => {
    if (!alertingV2Enabled) {
      setServerAvailable(false);
      setIsStatusLoading(false);
      return;
    }
    const controller = new AbortController();
    apiClient
      .fetch('GET /internal/digital_experience/alerts/status', { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) {
          setServerAvailable(response.available);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setServerAvailable(false);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsStatusLoading(false);
        }
      });
    return () => controller.abort();
  }, [apiClient, alertingV2Enabled]);

  const openCreateAlert = useCallback(
    ({ hasUnsupportedFilters, environment, ...prefill }: CreateAlertPrefill) => {
      if (!canManageRules) {
        return;
      }
      const isMobile = isMobileAlertTemplate(prefill.templateId);
      const { kuery, ...mobileInput } = prefill;
      const input = isMobile ? mobileInput : prefill;
      if (hasUnsupportedFilters) {
        notifications.toasts.addWarning(
          isMobile
            ? i18n.translate(
                'xpack.digitalExperience.alerts.menu.unsupportedMobileFiltersWarning',
                {
                  defaultMessage:
                    'Mobile rules can only apply a single OS and release. Check the ES|QL query before saving.',
                }
              )
            : i18n.translate('xpack.digitalExperience.alerts.menu.unsupportedFiltersWarning', {
                defaultMessage:
                  'Some filters of this view don’t apply to this rule. Check the ES|QL query before saving.',
              })
        );
      } else if (isMobile && kuery) {
        notifications.toasts.addWarning(
          i18n.translate('xpack.digitalExperience.alerts.menu.ignoredKqlWarning', {
            defaultMessage:
              'The KQL search isn’t included in this rule. Check the ES|QL query before saving.',
          })
        );
      }
      const { basePath } = http;
      const { spaceId } = getSpaceIdFromPath(basePath.get(), basePath.serverBasePath);
      const {
        id,
        enabled,
        metadata: { builder, ...metadata },
        ...defaults
      } = buildAlertRuleData(
        {
          ...input,
          environment: environment === ENVIRONMENT_ALL_VALUE ? undefined : environment,
        },
        { spaceId, publicBaseUrl: basePath.publicBaseUrl }
      );
      setInitialRule({ ...defaults, metadata });
    },
    [canManageRules, http, notifications]
  );

  const handleClose = useCallback(() => {
    setInitialRule(undefined);
  }, []);

  const handleCreated = useCallback(() => {
    setRulesRevision((current) => current + 1);
  }, []);

  const value = useMemo<CreateAlertContextValue>(
    () => ({
      available,
      canReadRules,
      canManageRules,
      canReadAlerts,
      isStatusLoading,
      openCreateAlert,
      rulesRevision,
    }),
    [
      available,
      canReadRules,
      canManageRules,
      canReadAlerts,
      isStatusLoading,
      openCreateAlert,
      rulesRevision,
    ]
  );

  return (
    <CreateAlertContext.Provider value={value}>
      {children}
      {initialRule && alertingVTwo && (
        <alertingVTwo.CreateRuleOptionsFlyout
          history={history}
          initialRule={initialRule}
          onClose={handleClose}
          onCreated={handleCreated}
        />
      )}
    </CreateAlertContext.Provider>
  );
}

export const useCreateAlert = (): CreateAlertContextValue => useContext(CreateAlertContext);
