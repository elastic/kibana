/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { hasAlertingV2Capability } from '@kbn/alerting-v2-utils';
import type { OverviewFilters } from '../../../common/overview_filters';
import type {
  AlertGroupByField,
  AlertTemplateId,
  AlertWebVital,
  MobileFreezeKind,
  TrafficDropMetric,
} from '../../../common/types/alerts';
import { getErrorGroupId } from '../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE } from '../../../common/types/alerts';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import { thresholdToDisplayNumber } from './alert_template_meta';
import {
  createDefaultBuilderState,
  getTemplateChoices,
  isMobileTemplate,
  type AlertRuleBuilderState,
} from './rule_builder/builder_state';

export interface CreateAlertPrefill {
  serviceName: string;
  isMobile?: boolean;
  templateId?: AlertTemplateId;
  vital?: AlertWebVital;
  metric?: TrafficDropMetric;
  freezeKind?: MobileFreezeKind;
  errorType?: string;
  errorStacktrace?: string;
  environment?: string;
  osName?: string;
  release?: string;
  filters?: OverviewFilters;
  /** The view is also narrowed by filters that alert rules can't apply. */
  hasUnsupportedFilters?: boolean;
  groupBy?: readonly AlertGroupByField[];
  /** In the rule's unit, e.g. a ratio for rates. */
  threshold?: number;
}

const toBuilderState = (prefill: CreateAlertPrefill, kuery: string): AlertRuleBuilderState => {
  const isMobile =
    prefill.isMobile ?? (prefill.templateId !== undefined && isMobileTemplate(prefill.templateId));
  const templateChoices = getTemplateChoices(isMobile);
  const templateId =
    prefill.templateId && templateChoices.includes(prefill.templateId)
      ? prefill.templateId
      : templateChoices[0];
  const defaults = createDefaultBuilderState();
  const hasErrorGroup = prefill.errorType !== undefined || prefill.errorStacktrace !== undefined;
  return {
    ...defaults,
    serviceName: prefill.serviceName,
    isMobile,
    templateId,
    vital: prefill.vital ?? defaults.vital,
    metric: prefill.metric ?? defaults.metric,
    freezeKind: prefill.freezeKind ?? defaults.freezeKind,
    threshold:
      prefill.threshold === undefined
        ? ''
        : String(thresholdToDisplayNumber(templateId, prefill.threshold)),
    groupBy: prefill.groupBy ? [...prefill.groupBy] : [],
    environment: prefill.environment,
    filters: prefill.filters,
    osName: prefill.osName,
    release: prefill.release,
    ...(hasErrorGroup
      ? {
          errorGroup: {
            errorType: prefill.errorType,
            ...(prefill.errorStacktrace !== undefined
              ? { errorGroupId: getErrorGroupId(prefill.errorType ?? '', prefill.errorStacktrace) }
              : {}),
          },
          scopeToErrorGroup: true,
        }
      : {}),
    kuery: kuery || undefined,
    hasUnsupportedFilters: prefill.hasUnsupportedFilters,
  };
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
  const [available, setAvailable] = useState(false);
  const canReadRules = available && hasAlertingV2Capability(services, 'rules', 'read');
  const canManageRules = available && hasAlertingV2Capability(services, 'rules', 'all');
  const canReadAlerts = canReadRules && hasAlertingV2Capability(services, 'alerts', 'read');
  const [isStatusLoading, setIsStatusLoading] = useState(true);
  const [builderState, setBuilderState] = useState<AlertRuleBuilderState | null>(null);
  const [rulesRevision, setRulesRevision] = useState(0);
  const { kuery } = useOverviewKuery();
  const { alertingVTwo } = services;

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .fetch('GET /internal/digital_experience/alerts/status', { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) {
          setAvailable(response.available);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAvailable(false);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsStatusLoading(false);
        }
      });
    return () => controller.abort();
  }, [apiClient]);

  const openCreateAlert = useCallback(
    (prefill: CreateAlertPrefill) => setBuilderState(toBuilderState(prefill, kuery ?? '')),
    [kuery]
  );

  // The flyout closes the same way on save and cancel, so refresh the rules either way.
  const handleClose = useCallback(() => {
    setBuilderState(null);
    setRulesRevision((current) => current + 1);
  }, []);

  const initialBuilder = useMemo(
    () =>
      builderState ? { type: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE, state: builderState } : null,
    [builderState]
  );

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
      {alertingVTwo && initialBuilder && (
        <alertingVTwo.CreateRuleOptionsFlyout
          initialBuilder={initialBuilder}
          onClose={handleClose}
        />
      )}
    </CreateAlertContext.Provider>
  );
}

export const useCreateAlert = (): CreateAlertContextValue => useContext(CreateAlertContext);
