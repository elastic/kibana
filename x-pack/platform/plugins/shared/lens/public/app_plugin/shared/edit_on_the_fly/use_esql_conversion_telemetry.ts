/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import type { EsqlConversionFailureReason } from '@kbn/lens-common';

import { reportEsqlConversionEvent } from '../../../lens_ui_telemetry';
import type { LensEsqlConversionEventParams } from '../../../lens_ui_telemetry';

/** Properties describing the chart being converted, reported with the click/convert steps. */
export type EsqlConversionChartProps = Pick<
  LensEsqlConversionEventParams,
  'layer_count' | 'has_query_annotations' | 'partial_rows'
>;

export interface EsqlConversionAvailability {
  /** Whether the convert button is shown at all (feature flag on and the chart is not ES|QL yet) */
  isButtonShown: boolean;
  /** Whether the flyout is still loading its state */
  isLoading: boolean;
  isAvailable: boolean;
  failureReason?: EsqlConversionFailureReason;
}

interface FunnelSession {
  opened: boolean;
  clicked: boolean;
  closed: boolean;
  isAvailable: boolean;
  failureReason?: EsqlConversionFailureReason;
}

/**
 * Reports the DSL -> ES|QL conversion funnel of one editor flyout session:
 * `opened` -> (`not_clicked` | `initiated` -> (`cancelled` | `completed` -> `saved`)), plus
 * `unavailable` once per failure reason. See `lens_ui_telemetry/README.md`.
 *
 * It keeps its state in refs and returns stable callbacks, so it can be called before the
 * conversion check and be used from the flyout's apply and cancel handlers.
 */
export const useEsqlConversionTelemetry = ({
  analytics,
  visualizationType,
  isNewPanel,
}: {
  analytics: Pick<AnalyticsServiceStart, 'reportEvent'>;
  visualizationType: string | null | undefined;
  isNewPanel: boolean | undefined;
}) => {
  const session = useRef<FunnelSession>({
    opened: false,
    clicked: false,
    closed: false,
    isAvailable: false,
  });
  const reportedUnavailableReasons = useRef(new Set<EsqlConversionFailureReason>());
  const convertedChartProps = useRef<EsqlConversionChartProps>();

  const api = useMemo(() => {
    const baseProps = {
      visualization_type: visualizationType ?? undefined,
      is_new_panel: Boolean(isNewPanel),
    };
    const report = (params: LensEsqlConversionEventParams) =>
      reportEsqlConversionEvent(analytics, params);

    /** Keeps the availability up to date and reports `opened` / `unavailable`. */
    const syncAvailability = ({
      isButtonShown,
      isLoading,
      isAvailable,
      failureReason,
    }: EsqlConversionAvailability) => {
      session.current.isAvailable = isAvailable;
      session.current.failureReason = failureReason;
      if (!isButtonShown || isLoading) return;

      if (!session.current.opened) {
        session.current.opened = true;
        report({ ...baseProps, event_name: 'opened' });
      }
      if (!isAvailable && failureReason && !reportedUnavailableReasons.current.has(failureReason)) {
        reportedUnavailableReasons.current.add(failureReason);
        report({ ...baseProps, event_name: 'unavailable', failure_reason: failureReason });
      }
    };

    const reportInitiated = (chartProps: EsqlConversionChartProps) => {
      session.current.clicked = true;
      report({ ...baseProps, ...chartProps, event_name: 'initiated' });
    };

    const reportCancelled = (chartProps: EsqlConversionChartProps) =>
      report({ ...baseProps, ...chartProps, event_name: 'cancelled' });

    const reportCompleted = (chartProps: EsqlConversionChartProps) => {
      convertedChartProps.current = chartProps;
      report({ ...baseProps, ...chartProps, event_name: 'completed' });
    };

    /** Reports `saved` when the chart that is saved was converted in this flyout session. */
    const reportSaved = (isEsqlChart: boolean) => {
      if (!convertedChartProps.current || !isEsqlChart) return;
      report({ ...baseProps, ...convertedChartProps.current, event_name: 'saved' });
    };

    /** Reports `not_clicked` when the flyout ends without the convert button ever being clicked. */
    const reportClosedWithoutClick = () => {
      const { opened, clicked, closed, isAvailable, failureReason } = session.current;
      if (!opened || clicked || closed) return;
      session.current.closed = true;
      report({
        ...baseProps,
        event_name: 'not_clicked',
        is_available: isAvailable,
        ...(!isAvailable && failureReason ? { failure_reason: failureReason } : {}),
      });
    };

    return {
      syncAvailability,
      reportInitiated,
      reportCancelled,
      reportCompleted,
      reportSaved,
      reportClosedWithoutClick,
    };
  }, [analytics, visualizationType, isNewPanel]);

  // The flyout can also go away without Apply/Cancel: the page navigates, the host closes it or
  // the tab is closed. Report those as well, through a ref so the effect only runs on mount.
  const latestReportClosedWithoutClick = useRef(api.reportClosedWithoutClick);
  latestReportClosedWithoutClick.current = api.reportClosedWithoutClick;
  useEffect(() => {
    const onPageHide = () => latestReportClosedWithoutClick.current();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      latestReportClosedWithoutClick.current();
    };
  }, []);

  return api;
};
