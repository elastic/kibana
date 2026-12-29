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
import { EuiCallOut, EuiLink, EuiScreenReaderLive, EuiSpacer, EuiText } from '@elastic/eui';
import { useFormContext, useWatch } from 'react-hook-form';
import type { FormConfig, MonitorServiceLocation } from '../types';
import { ConfigKey } from '../types';
import { useSyntheticsSettingsContext } from '../../../contexts';

interface DisclaimerProps {
  readOnly: boolean;
  savedLocations?: readonly MonitorServiceLocation[];
}

export const Disclaimer = ({ readOnly, savedLocations = [] }: DisclaimerProps) => {
  const { isServerless } = useSyntheticsSettingsContext();
  const { docLinks } = useKibana<Pick<CoreStart, 'docLinks'>>().services;
  const billingDocsUrl = isServerless
    ? docLinks.links.cloud.syntheticsBillingDimensions.serverless
    : docLinks.links.cloud.syntheticsBillingDimensions.cloudHosted;
  const { control } = useFormContext<FormConfig>();
  const locations = useWatch({ control, name: ConfigKey.LOCATIONS }) ?? [];
  const managedLocations = locations.filter((location) => location.isServiceManaged);

  if (managedLocations.length === 0) {
    return null;
  }

  const savedLocationIds = new Set(savedLocations.map(({ id }) => id));
  const showBillingWarning =
    !readOnly && managedLocations.some(({ id }) => !savedLocationIds.has(id));
  const billingWarningTitle = i18n.translate(
    'xpack.synthetics.monitorConfig.locations.billingWarningTitle',
    { defaultMessage: 'Elastic managed locations may incur additional charges' }
  );
  const billingWarningDescription = i18n.translate(
    'xpack.synthetics.monitorConfig.locations.billingWarningDescription',
    {
      defaultMessage:
        'Lightweight monitors have region-based charges. Adding a monitor in an additional region can increase your bill. Browser monitors are charged per test run.',
    }
  );

  return (
    <>
      <EuiSpacer size="m" />
      {showBillingWarning && (
        <>
          <EuiScreenReaderLive>
            {`${billingWarningTitle}. ${billingWarningDescription}`}
          </EuiScreenReaderLive>
          <EuiCallOut color="warning" size="s" title={billingWarningTitle}>
            <p>
              {billingWarningDescription}{' '}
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
        </>
      )}
      <EuiText size="xs" color="subdued">
        <p>
          {i18n.translate('xpack.synthetics.monitorConfig.locations.disclaimer', {
            defaultMessage:
              'You consent to the transfer of testing instructions and the output of such instructions (including any data shown therein) to your selected testing location, on infrastructure provided by a cloud service provider chosen by Elastic.',
          })}
        </p>
      </EuiText>
    </>
  );
};
