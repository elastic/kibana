/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { useEuiTheme } from '@elastic/eui';
import type { ApplicationStart } from '@kbn/core/public';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { NightshiftInvestigationsPublicStart } from '@kbn/nightshift-investigations-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getNightshiftAutomationRunPath } from '../../../common/url_params';
import {
  isSlackDeliveryInaccessible,
  useSlackDeliveries,
} from '../../../data/investigations/use_slack_deliveries';

export const SlackDeliveryFailureCallout = ({
  investigationId,
  investigationsClient,
  getUrlForApp,
}: {
  investigationId: string;
  investigationsClient: NightshiftInvestigationsPublicStart['investigationsClient'];
  getUrlForApp: ApplicationStart['getUrlForApp'];
}) => {
  const { euiTheme } = useEuiTheme();
  const { data, error } = useSlackDeliveries({ investigationsClient, investigationId });
  const [dismissedAttemptId, setDismissedAttemptId] = useState<string>();
  const failure = data?.findingsFailure;
  if (!failure || failure.attemptId === dismissedAttemptId || isSlackDeliveryInaccessible(error)) {
    return null;
  }

  return (
    <KbnDangerCallout
      data-test-subj="nightshiftSlackDeliveryFailureCallout"
      css={{ marginBlockEnd: euiTheme.size.m }}
      size="s"
      heading="h3"
      title={i18n.translate('xpack.nightshift.slackDelivery.findingsFailureTitle', {
        defaultMessage: 'Investigation results could not be posted to all Slack destinations',
      })}
      actionProps={
        failure.run && {
          primary: {
            href: getUrlForApp(NIGHTSHIFT_APP_ID, {
              path: getNightshiftAutomationRunPath(failure.run),
            }),
            children: i18n.translate('xpack.nightshift.slackDelivery.viewRunDetailsButtonLabel', {
              defaultMessage: 'View details',
            }),
            'data-test-subj': 'nightshiftSlackDeliveryViewRunDetails',
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATION_RUN,
              element: NIGHTSHIFT_EBT_ELEMENTS.SLACK_DELIVERY_FAILURE_CALLOUT,
            }),
          },
        }
      }
      onDismiss={() => setDismissedAttemptId(failure.attemptId)}
      dismissButtonProps={{
        'aria-label': i18n.translate(
          'xpack.nightshift.slackDelivery.dismissFailureCalloutAriaLabel',
          {
            defaultMessage: 'Dismiss Slack delivery warning',
          }
        ),
      }}
    />
  );
};
