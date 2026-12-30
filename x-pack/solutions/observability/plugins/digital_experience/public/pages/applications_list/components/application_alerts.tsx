/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiBadge, EuiButtonIcon, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../../common/feature';
import type { MobilePlatform } from '../../../../common/types/applications';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../../ebt_constants';
import { useDigitalExperienceRouter } from '../../../hooks/use_digital_experience_router';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import type { useListQuery } from '../../../hooks/use_list_query';
import { useCreateAlert } from '../../alerts/create_alert_context';
import { RecommendationFlyout } from '../../alerts/recommendation_flyout';
import { RecommendedAlerts } from '../../alerts/recommended_alerts';

const SET_UP_ALERTS = i18n.translate(
  'xpack.digitalExperience.applications.setUpRecommendedAlertsButtonLabel',
  { defaultMessage: 'Set up recommended alerts' }
);

export function ApplicationAlerts({
  serviceName,
  platforms,
  listQuery,
  activeAlertCount = 0,
}: {
  serviceName: string;
  platforms?: readonly MobilePlatform[];
  listQuery: ReturnType<typeof useListQuery>;
  activeAlertCount?: number;
}) {
  const { application } = useKibanaServices();
  const router = useDigitalExperienceRouter();
  const { canReadRules, canManageRules } = useCreateAlert();
  const [isOpen, setIsOpen] = useState(false);
  const canSetUpAlerts = canReadRules && canManageRules;
  if (!canSetUpAlerts && !activeAlertCount) {
    return null;
  }

  const isMobile = platforms !== undefined;
  const { environment } = listQuery;
  const alertsHref = application.getUrlForApp(DIGITAL_EXPERIENCE_FEATURE_ID, {
    path: router.link('/{serviceName}/alerts', {
      path: { serviceName },
      query: {
        ...listQuery,
        source: APPLICATION_SOURCE.otel,
        ...(isMobile && { applicationType: APPLICATION_TYPE.mobile }),
      },
    }),
  });
  const viewRules = () => {
    setIsOpen(false);
    void application.navigateToUrl(alertsHref);
  };

  return (
    <>
      {activeAlertCount > 0 && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            data-test-subj="digitalExperienceApplicationActiveAlerts"
            color="danger"
            iconType="bell"
            href={alertsHref}
          >
            {i18n.translate('xpack.digitalExperience.applications.activeAlertsBadge', {
              defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
              values: { count: activeAlertCount },
            })}
          </EuiBadge>
        </EuiFlexItem>
      )}
      {canSetUpAlerts && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={SET_UP_ALERTS}>
            <EuiButtonIcon
              data-test-subj="digitalExperienceSetUpRecommendedAlerts"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_ALERT,
                element: 'digital_experience_applications_set_up_alerts',
              })}
              iconType="bell"
              size="xs"
              aria-label={i18n.translate(
                'xpack.digitalExperience.applications.setUpRecommendedAlertsAriaLabel',
                {
                  defaultMessage: 'Set up recommended alerts for {serviceName}',
                  values: { serviceName },
                }
              )}
              onClick={() => setIsOpen(true)}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {canSetUpAlerts && isOpen && (
        <RecommendationFlyout
          serviceName={serviceName}
          environment={environment}
          onClose={() => setIsOpen(false)}
        >
          <RecommendedAlerts
            key={JSON.stringify([serviceName, environment, isMobile])}
            serviceName={serviceName}
            isMobile={isMobile}
            platforms={platforms}
            environment={environment}
            onCreated={viewRules}
            onViewRules={viewRules}
          />
        </RecommendationFlyout>
      )}
    </>
  );
}
