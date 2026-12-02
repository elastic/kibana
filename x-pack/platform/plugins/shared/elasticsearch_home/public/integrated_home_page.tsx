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
  useEuiTheme,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';

import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { i18n } from '@kbn/i18n';
import { IntegratedHomeHeader } from './components/integrated_home_header';
import { OnboardingWizardCards } from './components/onboarding_wizard_cards';
import { ProjectBadge } from './components/project_badge';
import { useHomeConfig, useHomeServices, useTelemetryId } from './context';
import backgroundImage from './components/assets/header_background.svg';

// The original artwork drew these dots at 50% opacity.
const HEADER_BACKGROUND_OPACITY = 0.5;

// Mask size. The dots are a painted layer, so the element supplies its own box.
// The field is the previous silhouette scaled onto an 8px grid (from 10px).
const HEADER_BACKGROUND_WIDTH = 776;
const HEADER_BACKGROUND_HEIGHT = 448;

// Containing block for the dot field. Isolation keeps that layer's stacking local.
const sectionContentCss = css`
  position: relative;
  isolation: isolate;
`;

// The field hangs past the restricted column, which a background on the section
// cannot do. Painted with `backgrounds.filled.text` so one mask follows color mode.
const dotFieldCss = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  z-index: calc(${euiTheme.levels.content} - 1);
  top: 32px;
  right: -112px;
  width: ${HEADER_BACKGROUND_WIDTH}px;
  height: ${HEADER_BACKGROUND_HEIGHT}px;
  pointer-events: none;
  background-color: ${euiTheme.colors.backgroundFilledText};
  opacity: ${HEADER_BACKGROUND_OPACITY};
  mask-image: url(${backgroundImage});
  mask-repeat: no-repeat;
  mask-size: 100% 100%;
`;

export const IntegratedHomePage = () => {
  const { docLinks } = useHomeServices();
  const { docsLink, solutionNav } = useHomeConfig();
  const getTelemetryId = useTelemetryId();
  const theme = useEuiTheme();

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
        <div
          aria-hidden
          css={dotFieldCss(theme)}
          data-test-subj="elasticsearchHomeHeaderBackground"
        />
        <EuiSpacer size="xxl" />
        <EuiFlexGroup gutterSize="xl" responsive={false} direction="column">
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
