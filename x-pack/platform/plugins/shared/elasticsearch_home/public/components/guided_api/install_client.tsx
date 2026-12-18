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
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiTabbedContentTab } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { INSTALL_COMMANDS } from '../../code_examples/install';
import { LANGUAGES } from '../../code_examples/languages';
import type { Language } from '../../code_examples/languages';
import { useCodeLanguage } from '../../code_language_context';
import { useHomeServices, useTelemetryId } from '../../context';

const installCommand = (command: string) => (
  <>
    <EuiSpacer size="s" />
    <EuiCodeBlock
      language="bash"
      fontSize="m"
      paddingSize="m"
      isCopyable
      data-test-subj="elasticsearchHomeGuidedApiInstallCommand"
    >
      {command}
    </EuiCodeBlock>
  </>
);

// Maven and Gradle need a pinned client version, which would go stale here, so Java links to the docs.
const JavaInstall = () => {
  const { docLinks } = useHomeServices();
  const getTelemetryId = useTelemetryId();

  return (
    <>
      <EuiSpacer size="m" />
      <EuiText size="s">
        <p>
          <FormattedMessage
            id="xpack.elasticsearchHome.guidedApiWizard.javaInstallDescription"
            defaultMessage="The Java client is added through your project's build configuration. Find the dependency for the current version in the <link>Java client installation docs</link>."
            values={{
              link: (chunks) => (
                <EuiLink
                  href={docLinks.links.clients.javaInstallation}
                  target="_blank"
                  external
                  data-test-subj="elasticsearchHomeGuidedApiJavaInstallLink"
                  data-telemetry-id={getTelemetryId('guidedApi-javaInstallDocs')}
                >
                  {chunks}
                </EuiLink>
              ),
            }}
          />
        </p>
      </EuiText>
    </>
  );
};

const installContent = (id: Language) => {
  if (id === 'java') {
    return <JavaInstall />;
  }
  const command = INSTALL_COMMANDS[id];
  return command ? installCommand(command) : undefined;
};

const installTabs: EuiTabbedContentTab[] = LANGUAGES.flatMap(({ id, label, icon }) => {
  const content = installContent(id);
  return content
    ? [
        {
          id,
          name: label,
          prepend: <EuiIcon type={icon} size="m" aria-hidden={true} />,
          'data-test-subj': `elasticsearchHomeGuidedApiLanguageTab-${id}`,
          content,
        },
      ]
    : [];
});

export const InstallClient = () => {
  const { docLinks } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const { language, setLanguage } = useCodeLanguage();
  // cURL has no install tab, so it falls back to the first one.
  const selectedTab = installTabs.find(({ id }) => id === language) ?? installTabs[0];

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
        <EuiTabbedContent
          size="s"
          tabs={installTabs}
          selectedTab={selectedTab}
          onTabClick={({ id }) => setLanguage(id as Language)}
        />
      </EuiPanel>
      <EuiSpacer size="s" />
      <EuiLink
        href={docLinks.links.clients.guide}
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
