/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEmpty, uniqueId } from 'lodash';
import React, { createContext, useEffect, useState } from 'react';
import { asyncForEach } from '@kbn/std';
import { FETCH_STATUS } from '@kbn/observability-shared-plugin/public';
import { i18n } from '@kbn/i18n';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import { hasAlertingV2Capability, isAlertingV2Enabled } from '@kbn/alerting-v2-utils';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { isPrivilegeFetchError } from '@kbn/alerting-v2-episodes-ui/utils/should_swallow_fetch_error';
import { useKibana } from '../../utils/kibana_react';
import {
  ALERT_APP,
  APM_APP,
  INFRA_LOGS_APP,
  INFRA_METRICS_APP,
  UNIVERSAL_PROFILING_APP,
  UPTIME_APP,
  UX_APP,
} from '../constants';
import { getDataHandler } from './data_handler';
import { useDatePickerContext } from '../../hooks/use_date_picker_context';
import { getObservabilityAlerts } from './get_observability_alerts';
import { hasUniversalAlertingRules } from './get_universal_alerting_rules';
import { hasClassicObservabilityAlerts } from './has_classic_observability_alerts';
import { hasUniversalAlertingAlerts } from './has_universal_alerting_alerts';
import type { ObservabilityFetchDataPlugins } from '../../typings/fetch_overview_data';
import type { ApmIndicesConfig } from '../../../common/typings';

export type DataContextApps = ObservabilityFetchDataPlugins | 'alert';

export type HasDataMap = Record<
  DataContextApps,
  {
    status: FETCH_STATUS;
    hasData?: boolean;
    indices?: string | ApmIndicesConfig;
    serviceName?: string;
  }
>;

export interface HasDataContextValue {
  hasDataMap: Partial<HasDataMap>;
  hasAnyData?: boolean;
  isAllRequestsComplete: boolean;
  onRefreshTimeRange: () => void;
  forceUpdate: string;
}

export const HasDataContext = createContext({} as HasDataContextValue);

const apps: DataContextApps[] = [
  APM_APP,
  UPTIME_APP,
  INFRA_LOGS_APP,
  INFRA_METRICS_APP,
  UX_APP,
  ALERT_APP,
  UNIVERSAL_PROFILING_APP,
];

export const appLabels: Record<DataContextApps, string> = {
  alert: i18n.translate('xpack.observability.overview.alertsLabel', {
    defaultMessage: 'Alerts',
  }),
  apm: i18n.translate('xpack.observability.overview.apmLabel', {
    defaultMessage: 'APM',
  }),
  infra_logs: i18n.translate('xpack.observability.overview.logsLabel', {
    defaultMessage: 'Logs',
  }),
  infra_metrics: i18n.translate('xpack.observability.overview.metricsLabel', {
    defaultMessage: 'Metrics',
  }),
  universal_profiling: i18n.translate('xpack.observability.overview.profilingLabel', {
    defaultMessage: 'Profiling',
  }),
  uptime: i18n.translate('xpack.observability.overview.uptimeLabel', {
    defaultMessage: 'Uptime',
  }),
  ux: i18n.translate('xpack.observability.overview.uxLabel', {
    defaultMessage: 'UX',
  }),
};

/**
 * Reads a settled presence check: a privilege error means the user can't see that data (`false`),
 * any other error leaves the answer unknown (`undefined`).
 */
const toPresence = (result: PromiseSettledResult<boolean>): boolean | undefined => {
  if (result.status === 'fulfilled') {
    return result.value;
  }
  if (isPrivilegeFetchError(result.reason)) {
    return false;
  }
  return undefined;
};

const getActiveSpaceId = async (spaces?: SpacesPluginStart): Promise<string> =>
  spaces ? (await spaces.getActiveSpace()).id : DEFAULT_SPACE_ID;

export function HasDataContextProvider({ children }: { children: React.ReactNode }) {
  const services = useKibana().services;
  const { http, expressions, spaces } = services;
  const [forceUpdate, setForceUpdate] = useState('');
  const { absoluteStart, absoluteEnd } = useDatePickerContext();

  const isUniversalAlertingEnabled = isAlertingV2Enabled(services);
  const shouldCheckUniversalRules =
    isUniversalAlertingEnabled && hasAlertingV2Capability(services, 'rules', 'read');
  const shouldCheckUniversalAlerts =
    isUniversalAlertingEnabled && hasAlertingV2Capability(services, 'alerts', 'read');

  const [hasDataMap, setHasDataMap] = useState<HasDataContextValue['hasDataMap']>({});

  useEffect(
    () => {
      asyncForEach(apps, async (app) => {
        try {
          const updateState = ({
            hasData,
            indices,
            serviceName,
          }: {
            hasData?: boolean;
            serviceName?: string;
            indices?: string | ApmIndicesConfig;
          }) => {
            setHasDataMap((prevState) => ({
              ...prevState,
              [app]: {
                hasData,
                ...(serviceName ? { serviceName } : {}),
                ...(indices ? { indices } : {}),
                status: FETCH_STATUS.SUCCESS,
              },
            }));
          };
          switch (app) {
            case UX_APP:
              const params = { absoluteTime: { start: absoluteStart!, end: absoluteEnd! } };
              const resultUx = await getDataHandler(app)?.hasData(params);
              updateState({
                hasData: resultUx?.hasData,
                indices: resultUx?.indices,
                serviceName: resultUx?.serviceName as string,
              });
              break;
            case UPTIME_APP:
              const resultSy = await getDataHandler(app)?.hasData();
              updateState({ hasData: resultSy?.hasData, indices: resultSy?.indices });

              break;
            case APM_APP:
              const resultApm = await getDataHandler(app)?.hasData();
              updateState({ hasData: resultApm?.hasData, indices: resultApm?.indices });

              break;
            case INFRA_LOGS_APP:
              const resultInfraLogs = await getDataHandler(app)?.hasData();
              updateState({
                hasData: resultInfraLogs?.hasData,
                indices: resultInfraLogs?.indices,
              });
              break;
            case INFRA_METRICS_APP:
              const resultInfraMetrics = await getDataHandler(app)?.hasData();
              updateState({
                hasData: resultInfraMetrics?.hasData,
                indices: resultInfraMetrics?.indices,
              });
              break;
            case UNIVERSAL_PROFILING_APP:
              // Profiling only shows the empty section for now
              updateState({ hasData: false });
              break;
          }
        } catch (e) {
          setHasDataMap((prevState) => ({
            ...prevState,
            [app]: {
              hasData: undefined,
              status: FETCH_STATUS.FAILURE,
            },
          }));
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    async function fetchAlerts() {
      // The section shows when rules or alerts exist, so users who can read alerts but not rules still see it.
      const settled = await Promise.allSettled([
        getObservabilityAlerts({ http }).then((rules) => rules.length > 0),
        hasClassicObservabilityAlerts({ http }),
        shouldCheckUniversalRules ? hasUniversalAlertingRules({ http }) : Promise.resolve(false),
        shouldCheckUniversalAlerts
          ? getActiveSpaceId(spaces).then((spaceId) =>
              hasUniversalAlertingAlerts({ expressions, spaceId })
            )
          : Promise.resolve(false),
      ]);
      const presence = settled.map(toPresence);

      const hasData = presence.some((result) => result === true);
      const isUnknown = !hasData && presence.some((result) => result === undefined);

      if (isUnknown) {
        setHasDataMap((prevState) => ({
          ...prevState,
          [ALERT_APP]: {
            hasData: undefined,
            status: FETCH_STATUS.FAILURE,
          },
        }));
        return;
      }

      setHasDataMap((prevState) => ({
        ...prevState,
        [ALERT_APP]: {
          hasData,
          status: FETCH_STATUS.SUCCESS,
        },
      }));
    }

    fetchAlerts();
  }, [
    forceUpdate,
    http,
    expressions,
    spaces,
    shouldCheckUniversalRules,
    shouldCheckUniversalAlerts,
  ]);

  const isAllRequestsComplete = apps.every((app) => {
    const appStatus = hasDataMap[app]?.status;
    return appStatus !== undefined && appStatus !== FETCH_STATUS.LOADING;
  });

  const hasAnyData = (Object.keys(hasDataMap) as ObservabilityFetchDataPlugins[]).some((app) => {
    const appHasData = hasDataMap[app]?.hasData;
    return appHasData === true;
  });

  return (
    <HasDataContext.Provider
      value={{
        hasDataMap,
        hasAnyData: isEmpty(hasDataMap) ? undefined : hasAnyData,
        isAllRequestsComplete,
        forceUpdate,
        onRefreshTimeRange: () => {
          setForceUpdate(uniqueId());
        },
      }}
      children={children}
    />
  );
}
