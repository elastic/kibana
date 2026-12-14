/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { EuiLoadingSpinner, EuiPageSection, EuiSpacer, EuiText } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { DocLinksStart, HttpStart } from '@kbn/core/public';
import { useRequest } from '@kbn/es-ui-shared-plugin/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { API_BASE_PATH, PLUGIN_NAME } from '../../common/constants';
import type { QueryLogsStatusResponse } from '../../common/types';
import type { QueryLogsDeployment } from '../deployment';
import { NoAccessPrompt } from './no_access_prompt';
import { NotEnabledPrompt } from './not_enabled_prompt';
import { WaitingPrompt } from './waiting_prompt';

// Narrow setup width, same cap Fleet uses for its setup pages and the query logs wireframe.
const PAGE_CONTENT_MAX_WIDTH = 800;

interface QueryLogsAppProps {
  http: HttpStart;
  docLinks: DocLinksStart;
  deployment: QueryLogsDeployment;
  cloudDeploymentUrl?: string;
}

export const QueryLogsApp = ({
  http,
  docLinks,
  deployment,
  cloudDeploymentUrl,
}: QueryLogsAppProps) => {
  const { data, isInitialRequest, isLoading, error, resendRequest } =
    useRequest<QueryLogsStatusResponse>(http, {
      path: `${API_BASE_PATH}/status`,
      method: 'get',
    });

  let content: React.ReactNode;
  if (isInitialRequest && isLoading) {
    content = (
      <EuiLoadingSpinner
        size="l"
        aria-label={i18n.translate('xpack.queryLogs.loadingAriaLabel', {
          defaultMessage: 'Loading query logs status',
        })}
      />
    );
  } else if (!data) {
    content = (
      <KbnDangerCallout
        announceOnMount
        title={
          <FormattedMessage
            id="xpack.queryLogs.loadStatusErrorMessage"
            defaultMessage="Unable to load query logs."
          />
        }
      />
    );
  } else if (data.state === 'notEnabled') {
    content = (
      <NotEnabledPrompt
        deployment={deployment}
        docLinks={docLinks}
        cloudDeploymentUrl={cloudDeploymentUrl}
      />
    );
  } else if (data.state === 'noAccess') {
    content = <NoAccessPrompt missingPrivilege={data.missingPrivilege} />;
  } else if (data.state === 'enabled') {
    content = (
      <>
        <AppHeader title={PLUGIN_NAME} spacing="bleed" />
        <EuiSpacer size="l" />
        <EuiText>
          <p>
            <FormattedMessage
              id="xpack.queryLogs.enabledDescription"
              defaultMessage="Query logs were found."
            />
          </p>
        </EuiText>
      </>
    );
  } else {
    content = (
      <WaitingPrompt
        deployment={deployment}
        docLinks={docLinks}
        cloudDeploymentUrl={cloudDeploymentUrl}
        isChecking={isLoading}
        onCheckAgain={resendRequest}
        checkFailed={Boolean(error)}
      />
    );
  }

  return (
    <div data-test-subj="queryLogsPage">
      <EuiPageSection
        restrictWidth={data?.state === 'enabled' ? false : PAGE_CONTENT_MAX_WIDTH}
        paddingSize="none"
      >
        {content}
      </EuiPageSection>
    </div>
  );
};
