/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import type { DocLinksStart } from '@kbn/core/public';

import * as i18n from './translations';

export const getLicenseError = (docLinks: DocLinksStart) => ({
  id: 'license-error',
  title: '',
  description: (
    <FormattedMessage
      defaultMessage="Opening cases in external systems is available when you have the {appropriateLicense}, are using a {cloud}, or are testing out a Free Trial."
      id="xpack.cases.caseView.pushToServiceDisableByLicenseDescription"
      values={{
        appropriateLicense: (
          <EuiLink href={docLinks.links.subscriptions} target="_blank">
            {i18n.LINK_APPROPRIATE_LICENSE}
          </EuiLink>
        ),
        cloud: (
          <EuiLink href={docLinks.links.cloud.deploymentSignup} target="_blank">
            {i18n.LINK_CLOUD_DEPLOYMENT}
          </EuiLink>
        ),
      }}
    />
  ),
});

export const getKibanaConfigError = (docLinks: DocLinksStart) => ({
  id: 'kibana-config-error',
  title: i18n.PUSH_DISABLE_BY_KIBANA_CONFIG_TITLE,
  description: (
    <FormattedMessage
      defaultMessage="The kibana.yml file is configured to only allow specific connectors. To enable opening a case in external systems, add .[actionTypeId] (ex: .servicenow | .jira) to the xpack.actions.enabledActiontypes setting. For more information, see {link}."
      id="xpack.cases.caseView.pushToServiceDisableByConfigDescription"
      values={{
        link: (
          <EuiLink href={docLinks.links.alerting.generalSettings} target="_blank">
            {i18n.LINK_ACTIONS_CONFIGURATION}
          </EuiLink>
        ),
      }}
    />
  ),
});

export const getConnectorMissingInfo = () => ({
  id: 'connector-missing-error',
  title: '',
  description: i18n.CONFIGURE_CONNECTOR,
});

export const getDeletedConnectorError = (docLinks: DocLinksStart) => ({
  id: 'connector-deleted-error',
  title: '',
  description: (
    <FormattedMessage
      defaultMessage="The connector used to send updates to the external service has been deleted or you do not have the {appropriateLicense} to use it. To update cases in external systems, select a different connector or create a new one."
      id="xpack.cases.configureCases.warningMessage"
      values={{
        appropriateLicense: (
          <EuiLink href={docLinks.links.subscriptions} target="_blank">
            {i18n.LINK_APPROPRIATE_LICENSE}
          </EuiLink>
        ),
      }}
    />
  ),
  errorType: 'danger',
});
