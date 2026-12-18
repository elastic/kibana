/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink } from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnInfoCallout } from '@kbn/ui-callout';

import type { DataFederationKibanaServices } from '../types';
import { createDataSourceFlyoutStrings } from './create_data_source_flyout_i18n';

export function S3PermissionsCallout() {
  const {
    services: { docLinks },
  } = useKibana<DataFederationKibanaServices>();

  return (
    <KbnInfoCallout
      size="s"
      title={createDataSourceFlyoutStrings.s3PermissionsCalloutTitle()}
      data-test-subj="createDataSourceFlyoutS3PermissionsCallout"
    >
      <p>
        {createDataSourceFlyoutStrings.s3PermissionsCalloutDescription()}{' '}
        <EuiLink
          color="primary"
          href={docLinks.links.dataFederation.grantReadAccess}
          target="_blank"
          external
          data-test-subj="createDataSourceFlyoutS3PermissionsLearnMore"
        >
          {createDataSourceFlyoutStrings.learnMore()}
        </EuiLink>
      </p>
    </KbnInfoCallout>
  );
}
