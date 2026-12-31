/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, useIsWithinMaxBreakpoint } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EndpointUrl } from '@kbn/shared-components';
import { useHomeConfig } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { ApiKeySplitButton } from './api_key_split_button';
import { ConnectionDetailsButton } from './connection_details_button';
import { endpointUrlFieldItem } from './integrated_connection_details_styles';

export const IntegratedConnectionDetails = () => {
  const { url, isLoading } = useElasticsearchUrl();
  const { telemetryPrefix } = useHomeConfig();

  const isMobile = useIsWithinMaxBreakpoint('s');

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      {(isLoading || url) && (
        <EuiFlexItem grow={false} css={endpointUrlFieldItem}>
          <EndpointUrl
            url={url}
            isLoading={isLoading}
            copyAriaLabel={i18n.translate(
              'xpack.elasticsearchHome.integratedHome.connectionDetails.copyUrlAriaLabel',
              { defaultMessage: 'Copy Elasticsearch URL' }
            )}
            copyTestSubj="elasticsearchHomeEndpointUrlCopyButton"
            copyTelemetryId={`${telemetryPrefix}-copyEndpointUrl`}
            size="m"
          />
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        {isMobile ? (
          <ConnectionDetailsButton
            size="m"
            data-test-subj="elasticsearchHomeEndpointUrlConnectionDetailsButton"
          />
        ) : (
          <ApiKeySplitButton telemetryPrefix={telemetryPrefix} />
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
