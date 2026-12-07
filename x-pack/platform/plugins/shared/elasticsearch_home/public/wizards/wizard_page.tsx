/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { ReactNode } from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexGrid,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiSteps,
  type EuiStepProps,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { AppHeader, type AppHeaderBack } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { upperFirst } from 'lodash';
import { HOME_PATHS } from '../../common/constants';
import { useHomeConfig, useHomeServices, useTelemetryId } from '../context';
import { useHomeAppHref } from '../hooks/use_home_app_href';
import type { ElasticsearchHomeServices } from '../types';

/** One documentation link. */
export interface WizardDocumentationEntry {
  id: string;
  title: string;
  description: string;
  href: (links: ElasticsearchHomeServices['docLinks']['links']) => string;
}

/** One wizard step. `EuiSteps` assigns `step` from the array index, so wizards must not set it. */
export type WizardStep = Omit<EuiStepProps, 'step'>;

interface WizardPageProps {
  /** Prefixes the page's test and telemetry IDs, e.g. `sampleApp`. */
  wizardId: string;
  title: string;
  /** Content below the heading: the description and anything the wizard shows with it. */
  intro: ReactNode;
  steps: WizardStep[];
  /** Actions after "Return to home". Pass `EuiFlexItem` elements. */
  footerActions?: ReactNode;
  /** Documentation links shown below the footer. Hrefs are filled from the doc link map. */
  documentation?: readonly WizardDocumentationEntry[];
}

const WizardDocumentation = ({ entries }: { entries: readonly WizardDocumentationEntry[] }) => {
  const { docLinks } = useHomeServices();

  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type="documentation" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h2>
              {i18n.translate('xpack.elasticsearchHome.wizardPage.documentationTitle', {
                defaultMessage: 'Documentation',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      <EuiFlexGrid columns={3} gutterSize="xl">
        {entries.map((entry) => (
          <EuiFlexItem key={entry.id}>
            <EuiLink
              href={entry.href(docLinks.links)}
              target="_blank"
              external
              data-test-subj={entry.id}
            >
              {entry.title}
            </EuiLink>
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued" grow={false}>
              <p>{entry.description}</p>
            </EuiText>
          </EuiFlexItem>
        ))}
      </EuiFlexGrid>
    </>
  );
};

/**
 * Shared page chrome for Elasticsearch home wizards: app header (title and Home back link),
 * intro, steps, documentation, and a footer with "Return to home".
 *
 * `AppHeader` registers the wizard title with project chrome so the page announcer reads it.
 */
export const WizardPage = ({
  wizardId,
  title,
  intro,
  steps,
  footerActions,
  documentation,
}: WizardPageProps) => {
  const { solutionNav } = useHomeConfig();
  const getAppHref = useHomeAppHref();
  const getTelemetryId = useTelemetryId();
  const homeHref = getAppHref(HOME_PATHS.home);
  const testSubjPrefix = `elasticsearchHome${upperFirst(wizardId)}`;
  const back = useMemo<AppHeaderBack>(
    () => ({
      href: homeHref,
      label: i18n.translate('xpack.elasticsearchHome.wizards.header.backLabel', {
        defaultMessage: 'Home',
      }),
    }),
    [homeHref]
  );

  return (
    <KibanaPageTemplate
      grow={false}
      solutionNav={solutionNav}
      data-test-subj={`${testSubjPrefix}Wizard`}
    >
      <AppHeader title={title} back={back} />
      <KibanaPageTemplate.Section paddingSize="xl" grow={false} restrictWidth>
        {intro}
        <EuiSpacer size="xl" />
        <EuiSteps headingElement="h2" titleSize="xs" steps={steps} />
        <EuiHorizontalRule margin="l" />
        <EuiFlexGroup justifyContent="flexEnd" alignItems="center" gutterSize="m" wrap>
          <EuiFlexItem grow={false}>
            <EuiButton
              color="text"
              href={homeHref}
              data-test-subj={`${testSubjPrefix}ReturnHomeButton`}
              data-telemetry-id={getTelemetryId(`${wizardId}-returnHome`)}
            >
              {i18n.translate('xpack.elasticsearchHome.wizards.returnHomeButtonLabel', {
                defaultMessage: 'Return to home',
              })}
            </EuiButton>
          </EuiFlexItem>
          {footerActions}
        </EuiFlexGroup>
        {documentation != null && documentation.length > 0 && (
          <>
            <EuiSpacer size="xl" />
            <WizardDocumentation entries={documentation} />
          </>
        )}
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
