/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexGrid,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiSteps,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { upperFirst } from 'lodash';
import { HOME_PATHS } from '../../common/constants';
import { useHomeConfig, useHomeServices, useTelemetryId } from '../context';
import { useHomeAppHref } from '../hooks/use_home_app_href';
import type { WizardDocumentationEntry, WizardHomeCard, WizardStep } from './types';

interface WizardPageProps {
  card: WizardHomeCard;
  /** Page heading. Defaults to the home card title. */
  pageTitle?: string;
  description: string;
  /** Extra content below the description, such as setup prerequisites. */
  intro?: ReactNode;
  /** Content shown beside the heading, description, and intro. */
  introAside?: ReactNode;
  steps: WizardStep[];
  /** Actions after "Return to home". Pass `EuiFlexItem` elements. */
  footerActions?: ReactNode;
  /** Documentation links from the wizard content file. Hrefs are filled from the doc link map. */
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
 * Shared page chrome for Elasticsearch home wizards: back link, heading, intro, steps,
 * documentation, and a footer with "Return to home".
 */
export const WizardPage = ({
  card,
  pageTitle = card.title,
  description,
  intro,
  introAside,
  steps,
  footerActions,
  documentation,
}: WizardPageProps) => {
  const { solutionNav } = useHomeConfig();
  const getAppHref = useHomeAppHref();
  const getTelemetryId = useTelemetryId();
  const homeHref = getAppHref(HOME_PATHS.home);
  const testSubjPrefix = `elasticsearchHome${upperFirst(card.key)}`;

  const header = (
    <>
      <EuiTitle size="m">
        <h1 data-test-subj={`${testSubjPrefix}Title`}>{pageTitle}</h1>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiText>
        <p>{description}</p>
      </EuiText>
      {intro != null && (
        <>
          <EuiSpacer size="l" />
          {intro}
        </>
      )}
    </>
  );

  return (
    <KibanaPageTemplate
      grow={false}
      solutionNav={solutionNav}
      data-test-subj={`${testSubjPrefix}Wizard`}
    >
      <KibanaPageTemplate.Section paddingSize="xl" grow={false} restrictWidth>
        <EuiButtonEmpty iconType="chevronSingleLeft" href={homeHref} flush="both">
          {i18n.translate('xpack.elasticsearchHome.wizards.header.backLabel', {
            defaultMessage: 'Home',
          })}
        </EuiButtonEmpty>
        <EuiSpacer size="m" />
        {introAside != null ? (
          <EuiFlexGroup alignItems="stretch" gutterSize="xl">
            <EuiFlexItem>{header}</EuiFlexItem>
            <EuiFlexItem>{introAside}</EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          header
        )}
        <EuiSpacer size="xl" />
        <EuiSteps headingElement="h2" titleSize="xs" steps={steps} />
        <EuiHorizontalRule margin="l" />
        <EuiFlexGroup justifyContent="flexEnd" alignItems="center" gutterSize="m" wrap>
          <EuiFlexItem grow={false}>
            <EuiButton
              color="text"
              href={homeHref}
              data-test-subj={`${testSubjPrefix}ReturnHomeButton`}
              data-telemetry-id={getTelemetryId(`${card.key}-returnHome`)}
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
