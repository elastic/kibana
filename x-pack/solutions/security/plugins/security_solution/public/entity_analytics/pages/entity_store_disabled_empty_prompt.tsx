/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { css } from '@emotion/react';
import { EuiButtonEmpty, EuiEmptyPrompt, EuiFlexGroup, EuiImage, EuiText } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { INTEGRATIONS_PLUGIN_ID } from '@kbn/fleet-plugin/common';
import { SecurityPageName } from '../../../common/constants';
import { useKibana } from '../../common/lib/kibana';
import { EntityAnalyticsHomeHeader } from './entity_analytics_home_header';
import { SecuritySolutionLinkButton } from '../../common/components/links';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { EntityAnalyticsLearnMoreLink } from '../components/entity_analytics_learn_more_link';
import illustrationSearchAnalytics from '../../common/images/illustration_search_analytics.svg';

/**
 * Body-only variant of the "Entity Store is disabled" prompt: the `EuiEmptyPrompt`
 * with shared i18n strings, illustration, "Enable" deep link, and learn-more link,
 * but without the full-page `SecuritySolutionPageWrapper` / `HeaderPage` / 100vh
 * sizing.
 *
 * Use this when embedding the prompt inside a smaller surface (e.g. the cases
 * "Entities" attachment accordion); pages should keep using
 * `EntityStoreDisabledEmptyPrompt` below for the full-page layout.
 */
export const EntityStoreDisabledEmptyPromptBody = React.memo(() => {
  const { application } = useKibana().services;
  const canReadIntegrations = application.capabilities.fleet?.read === true;
  const addIntegrationsUrl = application.getUrlForApp(INTEGRATIONS_PLUGIN_ID, {
    path: '/browse/security/advanced_analytics_ueba',
  });
  const onAddIntegrationsClick = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      application.navigateToUrl(addIntegrationsUrl);
    },
    [application, addIntegrationsUrl]
  );

  return (
    <EuiEmptyPrompt
      color="plain"
      css={css`
        .euiEmptyPrompt__icon {
          min-inline-size: 228px;
          text-align: center;
        }
        .euiEmptyPrompt__content {
          flex: 1;
        }
      `}
      data-test-subj="entityStoreDisabledEmptyPrompt"
      icon={<EuiImage size={196} alt="" url={illustrationSearchAnalytics} />}
      layout="horizontal"
      style={{ maxWidth: 800 }}
      title={
        <h2>
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics"
            defaultMessage="Enable Entity analytics"
          />
        </h2>
      }
      body={
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics.body"
          defaultMessage="Start collecting entity data across your environment, so you can spot your riskiest entities and anomalous behavior at a glance, and catch threats before they escalate."
        />
      }
      actions={[
        <SecuritySolutionLinkButton
          key="enable"
          fill
          deepLinkId={SecurityPageName.entityAnalyticsManagement}
        >
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics.action"
            defaultMessage="Enable Entity analytics"
          />
        </SecuritySolutionLinkButton>,
        ...(canReadIntegrations
          ? [
              <EuiButtonEmpty
                key="addIntegrations"
                href={addIntegrationsUrl}
                onClick={onAddIntegrationsClick}
                iconType="tablePlus"
                data-test-subj="entityStoreDisabledEmptyPromptAddIntegrations"
              >
                <FormattedMessage
                  id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics.addIntegrations"
                  defaultMessage="Add integrations"
                />
              </EuiButtonEmpty>,
            ]
          : []),
      ]}
      footer={
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics.footer"
          defaultMessage="<semibold>Want to learn more?</semibold> {docsLink}"
          values={{
            semibold: (chunks: React.ReactNode) => (
              <EuiText size="s" component="span" css={{ fontWeight: 600 }}>
                {chunks}
              </EuiText>
            ),
            docsLink: (
              <EntityAnalyticsLearnMoreLink
                title={
                  <FormattedMessage
                    id="xpack.securitySolution.entityAnalytics.homePage.enableEntityAnalytics.footerLink"
                    defaultMessage="Read documentation"
                  />
                }
              />
            ),
          }}
        />
      }
    />
  );
});
EntityStoreDisabledEmptyPromptBody.displayName = 'EntityStoreDisabledEmptyPromptBody';

export const EntityStoreDisabledEmptyPrompt = React.memo<{ title: string }>(({ title }) => (
  <SecuritySolutionPageWrapper
    css={css`
      height: calc(100vh - 240px);
    `}
  >
    <EntityAnalyticsHomeHeader title={title} />
    <EuiFlexGroup
      alignItems="center"
      justifyContent="center"
      css={css`
        height: 100%;
      `}
    >
      <EntityStoreDisabledEmptyPromptBody />
    </EuiFlexGroup>
  </SecuritySolutionPageWrapper>
));
EntityStoreDisabledEmptyPrompt.displayName = 'EntityStoreDisabledEmptyPrompt';
