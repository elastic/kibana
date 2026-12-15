/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiCodeBlock,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiTabbedContent,
  EuiTitle,
} from '@elastic/eui';
import type { EuiTabbedContentTab } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { INSTALL_COMMANDS } from '../../code_examples/install';
import type { InstallCommand } from '../../code_examples/install';
import { LANGUAGES } from '../../code_examples/languages';
import { useHomeServices, useTelemetryId } from '../../context';

const installCommand = ({ syntax, command }: InstallCommand) => (
  <>
    <EuiSpacer size="s" />
    <EuiCodeBlock
      language={syntax}
      fontSize="m"
      paddingSize="m"
      isCopyable
      data-test-subj="elasticsearchHomeGuidedApiInstallCommand"
    >
      {command}
    </EuiCodeBlock>
  </>
);

const installTabs: EuiTabbedContentTab[] = LANGUAGES.flatMap(({ id, label, icon }) => {
  const install = INSTALL_COMMANDS[id];
  return install
    ? [
        {
          id,
          name: label,
          prepend: <EuiIcon type={icon} size="m" aria-hidden={true} />,
          'data-test-subj': `elasticsearchHomeGuidedApiLanguageTab-${id}`,
          content: installCommand(install),
        },
      ]
    : [];
});

export const InstallClient = () => {
  const { docLinks } = useHomeServices();
  const getTelemetryId = useTelemetryId();

  return (
    <EuiAccordion
      id="elasticsearchHomeGuidedApiInstallClient"
      arrowDisplay="left"
      buttonContent={
        <EuiTitle size="xxs">
          <h4>
            {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.installClientButtonLabel', {
              defaultMessage: 'Install the Elasticsearch client library',
            })}
          </h4>
        </EuiTitle>
      }
      data-test-subj="elasticsearchHomeGuidedApiInstallClient"
    >
      <EuiSpacer size="s" />
      <EuiPanel hasBorder={false} paddingSize="l" css={{ paddingTop: 0 }}>
        <EuiTabbedContent size="s" tabs={installTabs} initialSelectedTab={installTabs[0]} />
      </EuiPanel>
      <EuiSpacer size="s" />
      <EuiLink
        href={docLinks.links.enterpriseSearch.languageClients}
        target="_blank"
        external
        data-telemetry-id={getTelemetryId('guidedApi-clientLibraries')}
      >
        {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.clientLibrariesLinkText', {
          defaultMessage: 'Elasticsearch client libraries',
        })}
      </EuiLink>
    </EuiAccordion>
  );
};
