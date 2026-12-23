/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';

export const KibanaOnlyResultsCallout = ({ onPostToSlack }: { onPostToSlack?: () => void }) => (
  <>
    <KbnInfoCallout
      size="s"
      title={i18n.translate('xpack.nightshift.automations.detail.kibanaOnlyResults', {
        defaultMessage: 'Results show in Kibana only.',
      })}
      actionProps={
        onPostToSlack
          ? {
              primary: {
                children: i18n.translate('xpack.nightshift.automations.detail.postToSlack', {
                  defaultMessage: 'Post to Slack',
                }),
                onClick: onPostToSlack,
                'data-test-subj': 'automationKibanaOnlyCalloutPostToSlack',
                ...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
                }),
              },
            }
          : undefined
      }
      data-test-subj="automationKibanaOnlyCallout"
    />
    <EuiSpacer size="m" />
  </>
);
