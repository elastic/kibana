/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { AlertEpisode } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import { getAlertIdFromEpisode, useInvestigateAlert } from '@kbn/observability-plugin/public';

/** Adds investigation controls to the Universal alert details header. */
export const useInvestigateAlertHeaderMenuItems = (
  alert: AlertEpisode | undefined
): NonNullable<AppHeaderMenu['items']> => {
  const { services } = useKibana<Pick<CoreStart, 'application'>>();
  const {
    showInvestigateAction,
    showInvestigateButton,
    hasInvestigation,
    handleInvestigate,
    isStarting,
    investigateActionLabel,
    investigateEbtProps,
    viewInvestigationUrl,
    viewInvestigationActionLabel,
    viewInvestigationEbtProps,
    markInvestigationViewed,
  } = useInvestigateAlert({
    alertId: alert ? getAlertIdFromEpisode(alert) : undefined,
    ebtElement: 'alertDetailsPageActions',
  });

  if (
    !alert ||
    !showInvestigateAction ||
    !(isStarting || viewInvestigationUrl || (showInvestigateButton && !hasInvestigation))
  ) {
    return [];
  }

  const showView = Boolean(viewInvestigationUrl) && !isStarting;
  const ebtProps = showView ? viewInvestigationEbtProps : investigateEbtProps;
  const items: NonNullable<AppHeaderMenu['items']> = [
    {
      id: 'OBSERVABILITY_ALERTING_INVESTIGATION_HEADER',
      label: showView ? viewInvestigationActionLabel : investigateActionLabel,
      iconType: 'inspect',
      order: -1,
      overflow: false,
      disableButton: isStarting,
      isLoading: isStarting,
      href: showView ? viewInvestigationUrl : undefined,
      run: showView
        ? () => {
            markInvestigationViewed();
            if (viewInvestigationUrl) {
              void services.application.navigateToUrl(viewInvestigationUrl);
            }
          }
        : () => void handleInvestigate(),
      testId: showView
        ? 'alertingV2AlertDetailsViewInvestigation'
        : 'alertingV2AlertDetailsInvestigate',
      ebt: {
        action: ebtProps['data-ebt-action'],
        detail: ebtProps['data-ebt-detail'],
      },
    },
  ];

  if (showInvestigateButton && hasInvestigation && !isStarting) {
    items.push({
      id: 'OBSERVABILITY_ALERTING_REINVESTIGATE_HEADER',
      label: investigateActionLabel,
      iconType: 'inspect',
      overflow: true,
      run: () => void handleInvestigate(),
      testId: 'alertingV2AlertDetailsReinvestigate',
      ebt: {
        action: investigateEbtProps['data-ebt-action'],
        detail: investigateEbtProps['data-ebt-detail'],
      },
    });
  }

  return items;
};
