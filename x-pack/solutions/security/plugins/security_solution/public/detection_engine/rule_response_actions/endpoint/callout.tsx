/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCallOut, EuiSpacer, EuiText } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

interface EndpointCallOutProps {
  /** The selected command. Not read from the form data by path, see `ActionTypeField`. */
  command: string;
  editDisabled: boolean;
}

const EndpointActionCalloutComponent = ({
  command: currentCommand,
  editDisabled,
}: EndpointCallOutProps) => {
  if (editDisabled) {
    return (
      <>
        <EuiSpacer size="s" />
        <EuiCallOut
          announceOnMount={false}
          color="warning"
          iconType="warning"
          title={
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.privileges"
              defaultMessage="Insufficient privileges"
            />
          }
        >
          <EuiText size={'xs'}>
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.privilegesDescription"
              defaultMessage="You do not have the required privileges to run this action. Please contact your administrator to request the necessary privileges."
            />
          </EuiText>
        </EuiCallOut>
        <EuiSpacer size="s" />
      </>
    );
  }

  if (currentCommand === 'isolate') {
    return (
      <>
        <EuiSpacer size="s" />
        <EuiCallOut
          announceOnMount
          color="warning"
          iconType="warning"
          title={
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.cautionTitle"
              defaultMessage="Proceed with caution"
            />
          }
        >
          <EuiText size={'xs'}>
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.cautionDescription"
              defaultMessage="Only select this option if you’re certain that you want to automatically block communication with other hosts on your network until you release this host."
            />
          </EuiText>
        </EuiCallOut>
        <EuiSpacer size="s" />
      </>
    );
  }
  if (currentCommand === 'kill-process' || currentCommand === 'suspend-process') {
    return (
      <>
        <EuiSpacer size="s" />
        <EuiCallOut
          announceOnMount
          color="warning"
          iconType="warning"
          title={
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.cautionTitle"
              defaultMessage="Proceed with caution"
            />
          }
        >
          <EuiText size={'xs'}>
            <FormattedMessage
              id="xpack.securitySolution.responseActionsList.endpoint.processesCautionDescription"
              defaultMessage="Only select this option if you’re certain that you want to automatically terminate the process running on a host."
            />
          </EuiText>
        </EuiCallOut>
        <EuiSpacer size="s" />
      </>
    );
  }
  return <></>;
};

export const EndpointActionCallout = React.memo(EndpointActionCalloutComponent);
