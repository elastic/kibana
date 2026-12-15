/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { EuiCallOut, EuiLink, EuiSpacer, EuiText } from '@elastic/eui';
import { useFormContext } from 'react-hook-form';
import type { MonitorServiceLocation } from '../types';
import { ConfigKey } from '../types';
import { useSyntheticsSettingsContext } from '../../../contexts';

export const Disclaimer: React.FC = () => {
  const { isServerless } = useSyntheticsSettingsContext();
  const { docLinks } = useKibana<Pick<CoreStart, 'docLinks'>>().services;
  const billingDocsUrl = isServerless
    ? docLinks.links.cloud.syntheticsBillingDimensions.serverless
    : docLinks.links.cloud.syntheticsBillingDimensions.cloudHosted;
  const { watch } = useFormContext();
  const [locations]: [locations: MonitorServiceLocation[]] = watch([ConfigKey.LOCATIONS]);

  const includesServiceLocation = locations.find((location) => location.isServiceManaged === true);

  return includesServiceLocation ? (
    <>
      <EuiSpacer size="m" />
      <EuiCallOut
        announceOnMount
        color="warning"
        size="s"
        title={i18n.translate('xpack.synthetics.monitorConfig.locations.billingWarningTitle', {
          defaultMessage: 'Elastic managed locations may incur additional charges',
        })}
      >
        <p>
          {i18n.translate('xpack.synthetics.monitorConfig.locations.billingWarningDescription', {
            defaultMessage:
              'Lightweight monitors have region-based charges. Adding a monitor in an additional region can increase your bill. Browser monitors are charged per test run.',
          })}{' '}
          <EuiLink
            data-test-subj="syntheticsDisclaimerViewSyntheticsBillingDetailsLink"
            href={billingDocsUrl}
            target="_blank"
          >
            {i18n.translate('xpack.synthetics.monitorConfig.locations.billingDetailsLink', {
              defaultMessage: 'View Synthetics billing details',
            })}
          </EuiLink>
        </p>
      </EuiCallOut>
      <EuiSpacer size="m" />
      <EuiText size="xs" color="subdued">
        <p>
          {i18n.translate('xpack.synthetics.monitorConfig.locations.disclaimer', {
            defaultMessage:
              'You consent to the transfer of testing instructions and the output of such instructions (including any data shown therein) to your selected testing location, on infrastructure provided by a cloud service provider chosen by Elastic.',
          })}
        </p>
      </EuiText>
    </>
  ) : null;
};
