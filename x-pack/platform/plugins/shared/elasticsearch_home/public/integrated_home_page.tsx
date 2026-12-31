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
import { IntegratedHomeHeader } from './components/integrated_home_header';
import { OnboardingWizardCards } from './components/onboarding_wizard_cards';
import { useHomeConfig, useHomeServices, useTelemetryId } from './context';

// Stacking context for the header dot field. Its negative z-index stays behind this
// section's content and above the page background.
const sectionContentCss = css`
  isolation: isolate;
`;

export const IntegratedHomePage = () => {
  const { docLinks } = useHomeServices();
  const { docsLink, solutionNav } = useHomeConfig();
  const getTelemetryId = useTelemetryId();

  const documentationLinks = [
    {
      telemetryId: 'apiDocumentationLink',
      testSubj: 'elasticsearchHomeApiDocumentationLink',
      href: docLinks.links.apiReference,
      label: i18n.translate('xpack.elasticsearchHome.integratedHome.apiDocumentationLink', {
        defaultMessage: 'API documentation',
      }),
    },
    {
      telemetryId: 'documentationLink',
      testSubj: 'elasticsearchHomeDocumentationLink',
      href: docsLink.href,
      label: docsLink.label,
    },
  ];

  return (
    <KibanaPageTemplate
      restrictWidth
      grow={false}
      solutionNav={solutionNav}
      data-test-subj="elasticsearchIntegratedHomePage"
    >
      <KibanaPageTemplate.Section
        paddingSize="xl"
        grow={false}
        contentProps={{ css: sectionContentCss }}
      >
        <EuiSpacer size="xxl" />
        <EuiFlexGroup gutterSize="xl" responsive={false} direction="column">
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
              {documentationLinks.map(({ telemetryId, testSubj, href, label }) => (
                <EuiFlexItem grow={false} key={telemetryId}>
                  <EuiLink
                    href={href}
                    target="_blank"
                    external
                    color="subdued"
                    data-test-subj={testSubj}
                    data-telemetry-id={getTelemetryId(telemetryId)}
                  >
                    {label}
                  </EuiLink>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
