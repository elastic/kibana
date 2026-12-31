/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { EuiLoadingSpinner, EuiPageSection } from '@elastic/eui';
import type { DocLinksStart, HttpStart } from '@kbn/core/public';
import { useRequest } from '@kbn/es-ui-shared-plugin/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { QueryLogsDiscoverLocator } from './discover';
import { API_BASE_PATH } from '../../common/constants';
import type { QueryLogsStatusResponse } from '../../common/types';
import type { QueryLogsDeployment } from '../deployment';
import { PerformanceOverview } from './performance_overview';
import { NoAccessPrompt } from './no_access_prompt';
import { NotEnabledPrompt } from './not_enabled_prompt';
import { WaitingPrompt } from './waiting_prompt';

// Setup screens stay narrow for readability; the performance page uses the full width.
const PAGE_CONTENT_MAX_WIDTH = 800;

interface QueryLogsAppProps {
  http: HttpStart;
  discoverLocator?: QueryLogsDiscoverLocator;
  timeZone: string;
  docLinks: DocLinksStart;
  deployment: QueryLogsDeployment;
  cloudDeploymentUrl?: string;
}

export const QueryLogsApp = ({
  http,
  discoverLocator,
  timeZone,
  docLinks,
  deployment,
  cloudDeploymentUrl,
}: QueryLogsAppProps) => {
  const { data, isInitialRequest, isLoading, error, resendRequest } =
    useRequest<QueryLogsStatusResponse>(http, {
      path: `${API_BASE_PATH}/status`,
      method: 'get',
    });

  const renderContent = (): React.ReactElement => {
    if (isInitialRequest && isLoading) {
      return (
        <EuiLoadingSpinner
          size="l"
          aria-label={i18n.translate('xpack.queryLogs.loadingAriaLabel', {
            defaultMessage: 'Loading query logs status',
          })}
        />
      );
    }
    if (!data) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={
            <FormattedMessage
              id="xpack.queryLogs.loadStatusErrorMessage"
              defaultMessage="Unable to load query logs."
            />
          }
          actionProps={{
            primary: {
              children: i18n.translate('xpack.queryLogs.loadStatusRetryButton', {
                defaultMessage: 'Try again',
              }),
              onClick: resendRequest,
              isLoading,
            },
          }}
        />
      );
    }
    switch (data.state) {
      case 'notEnabled':
        return (
          <NotEnabledPrompt
            deployment={deployment}
            docLinks={docLinks}
            cloudDeploymentUrl={cloudDeploymentUrl}
          />
        );
      case 'noAccess':
        return <NoAccessPrompt missingPrivilege={data.missingPrivilege} />;
      case 'waiting':
        return (
          <WaitingPrompt
            deployment={deployment}
            docLinks={docLinks}
            cloudDeploymentUrl={cloudDeploymentUrl}
            isChecking={isLoading}
            onCheckAgain={resendRequest}
            checkFailed={Boolean(error)}
          />
        );
      case 'enabled':
        return (
          <PerformanceOverview
            discoverLocator={discoverLocator}
            http={http}
            timeZone={timeZone}
            docLinks={docLinks}
            deployment={deployment}
            cloudDeploymentUrl={cloudDeploymentUrl}
            loggingOffClusterUuid={data.loggingEnabled === false ? data.clusterUuid : undefined}
          />
        );
    }
  };

  return (
    <div data-test-subj="queryLogsPage">
      <EuiPageSection
        restrictWidth={data?.state === 'enabled' ? false : PAGE_CONTENT_MAX_WIDTH}
        paddingSize="none"
      >
        {renderContent()}
      </EuiPageSection>
    </div>
  );
};
