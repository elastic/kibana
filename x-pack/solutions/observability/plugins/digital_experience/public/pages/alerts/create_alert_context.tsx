/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { hasAlertingV2Capability, isAlertingV2Enabled } from '@kbn/alerting-v2-utils';
import type { OverviewFilters } from '../../../common/overview_filters';
import type {
  AlertGroupByField,
  AlertTemplateId,
  AlertWebVital,
  MobileFreezeKind,
  TrafficDropMetric,
} from '../../../common/types/alerts';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { CreateAlertFlyout } from './create_alert_flyout';

export interface CreateAlertPrefill {
  serviceName: string;
  isMobile?: boolean;
  templateId?: AlertTemplateId;
  vital?: AlertWebVital;
  metric?: TrafficDropMetric;
  freezeKind?: MobileFreezeKind;
  errorType?: string;
  /** The fingerprint of the error group, as the Errors tab lists it. */
  errorGroupId?: string;
  environment?: string;
  osName?: string;
  release?: string;
  filters?: OverviewFilters;
  /** The view is also narrowed by filters that alert rules can't apply. */
  hasUnsupportedFilters?: boolean;
  /** A mobile view's KQL query, which alert rules can't apply; a web view's is the URL's `kuery`. */
  kuery?: string;
  groupBy?: readonly AlertGroupByField[];
  /** In the rule's unit, e.g. a ratio for rates. */
  threshold?: number;
  name?: string;
}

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
  const alertingV2Enabled = isAlertingV2Enabled(services);
  const [serverAvailable, setServerAvailable] = useState(false);
  const available = alertingV2Enabled && serverAvailable;
  const canReadRules = available && hasAlertingV2Capability(services, 'rules', 'read');
  const canManageRules = available && hasAlertingV2Capability(services, 'rules', 'all');
  const canReadAlerts = canReadRules && hasAlertingV2Capability(services, 'alerts', 'read');
  const [isStatusLoading, setIsStatusLoading] = useState(alertingV2Enabled);
  const [prefill, setPrefill] = useState<CreateAlertPrefill | null>(null);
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

  const openCreateAlert = useCallback((nextPrefill: CreateAlertPrefill) => {
    setPrefill(nextPrefill);
  }, []);

  const handleClose = useCallback(() => {
    setPrefill(null);
  }, []);

  const handleCreated = useCallback(() => {
    setRulesRevision((current) => current + 1);
    setPrefill(null);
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
      {prefill && (
        <CreateAlertFlyout prefill={prefill} onClose={handleClose} onCreated={handleCreated} />
      )}
    </CreateAlertContext.Provider>
  );
}

export const useCreateAlert = (): CreateAlertContextValue => useContext(CreateAlertContext);
