/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiLink,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';

import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { i18n } from '@kbn/i18n';
import { HeaderBackground } from './components/header_background';
import { IntegratedHomeHeader } from './components/integrated_home_header';
import { OnboardingWizardCards } from './components/onboarding_wizard_cards';
import { ProjectBadge } from './components/project_badge';
import { useHomeConfig, useHomeServices, useTelemetryId } from './context';

// Positioning context is the restricted-width content div. The artwork can hang
// outside that box; a background-image cannot.
const contentCss = css`
  position: relative;
`;

const foregroundCss = css`
  position: relative;
  z-index: 1;
`;

export const IntegratedHomePage = () => {
  const { docLinks } = useHomeServices();
  const { docsLink, solutionNav } = useHomeConfig();
  const getTelemetryId = useTelemetryId();

  return (
    <KibanaPageTemplate
      restrictWidth
      grow={false}
      solutionNav={solutionNav}
      data-test-subj="elasticsearchIntegratedHomePage"
    >
      <KibanaPageTemplate.Section paddingSize="xl" grow={false} contentProps={{ css: contentCss }}>
        <HeaderBackground />
        <EuiSpacer size="xxl" />
        <EuiFlexGroup gutterSize="xl" responsive={false} direction="column" css={foregroundCss}>
          <EuiFlexItem grow={false}>
            <ProjectBadge />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <IntegratedHomeHeader />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xxs">
              <h2>
                {i18n.translate('xpack.elasticsearchHome.integratedHome.moreWaysTitle', {
                  defaultMessage: 'More ways to add data',
                })}
              </h2>
            </EuiTitle>
            <EuiSpacer size="m" />
            <OnboardingWizardCards />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiHorizontalRule margin="xs" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="l" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiLink
                  href={docLinks.links.apiReference}
                  target="_blank"
                  external
                  color="subdued"
                  data-test-subj="elasticsearchHomeApiDocumentationLink"
                  data-telemetry-id={getTelemetryId('apiDocumentationLink')}
                >
                  {i18n.translate('xpack.elasticsearchHome.integratedHome.apiDocumentationLink', {
                    defaultMessage: 'API documentation',
                  })}
                </EuiLink>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiLink
                  href={docsLink.href}
                  target="_blank"
                  external
                  color="subdued"
                  data-test-subj="elasticsearchHomeDocumentationLink"
                  data-telemetry-id={getTelemetryId('documentationLink')}
                >
                  {docsLink.label}
                </EuiLink>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
