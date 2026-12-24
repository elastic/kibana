/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { useActions, useValues } from 'kea';

import {
  EuiButton,
  EuiButtonEmpty,
  EuiCode,
  EuiCodeBlock,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import { FormattedMessage } from '@kbn/i18n-react';

import { useKibanaContextForPlugin } from '../../../../utils/use_kibana';
import { CREATE_CONNECTOR_PLUGIN } from '../../../../../common/constants';
import { NewConnectorLogic } from '../../../new_index/method_connector/new_connector_logic';

import type { SelfManagePreference } from '../create_connector';

const CLI_LABEL = i18n.translate(
  'xpack.contentConnectors.createConnector.manualConfiguration.cliLabel',
  {
    defaultMessage: 'Command-line interface',
  }
);

const CLI_LINK_TEXT = i18n.translate(
  'xpack.contentConnectors.createConnector.manualConfiguration.cliLinkText',
  {
    defaultMessage: 'Connectors CLI',
  }
);

export interface ManualConfigurationFlyoutProps {
  flyoutContent: string | undefined;
  selfManagePreference: SelfManagePreference;
  setIsFlyoutVisible: (value: boolean) => void;
}
export const ManualConfigurationFlyout: React.FC<ManualConfigurationFlyoutProps> = ({
  flyoutContent,
  selfManagePreference,
  setIsFlyoutVisible,
}) => {
  const simpleFlyoutTitleId = useGeneratedHtmlId({
    prefix: 'simpleFlyoutTitle',
  });
  const {
    services: { http, application },
  } = useKibanaContextForPlugin();

  const { connectorName } = useValues(
    NewConnectorLogic({ http, navigateToApp: application?.navigateToApp })
  );
  const { setRawName, createConnector } = useActions(
    NewConnectorLogic({ http, navigateToApp: application?.navigateToApp })
  );
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlyout
      ownFocus
      onClose={() => setIsFlyoutVisible(false)}
      aria-labelledby={simpleFlyoutTitleId}
      size="s"
      // This fixes an a11y issue where the flyout was rendered below the Popover
      // Now we let get the focus back to the Popover is we close the Flyout
      maskProps={{ style: `z-index: ${Number(euiTheme.levels.menu) + 1}` }}
    >
      {flyoutContent === 'manual_config' && (
        <>
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2 id={simpleFlyoutTitleId}>
                {i18n.translate(
                  'xpack.contentConnectors.createConnector.manualConfiguration.h2.cliLabel',
                  {
                    defaultMessage: 'Manual configuration',
                  }
                )}
              </h2>
            </EuiTitle>
            <EuiSpacer size="s" />
            <EuiText color="subdued" size="s">
              <p>
                <FormattedMessage
                  id="xpack.contentConnectors..createConnector.flyoutManualConfigContent.p.thisManualOptionIsLabel"
                  defaultMessage="This manual option enables you to use an existing index and/or API key. It's an alternative to the automated {generateConfig} process."
                  values={{
                    generateConfig: (
                      <b>
                        {i18n.translate(
                          'xpack.contentConnectors.createConnector.manualConfiguration.generateConfigLinkLabel',
                          {
                            defaultMessage: 'Generate configuration',
                          }
                        )}
                      </b>
                    ),
                  }}
                />
              </p>
            </EuiText>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <EuiFlexItem>
              <EuiPanel hasBorder>
                <EuiTitle size="s">
                  <h3>
                    {i18n.translate(
                      'xpack.contentConnectors.createConnector.manualConfiguration.connectorName',
                      {
                        defaultMessage: 'Content crawler',
                      }
                    )}
                  </h3>
                </EuiTitle>
                <EuiSpacer size="m" />
                <EuiFormRow
                  fullWidth
                  label={i18n.translate(
                    'xpack.contentConnectors.createConnector.startStep.euiFormRow.connectorNameLabel',
                    { defaultMessage: 'Content crawler name' }
                  )}
                >
                  <EuiFieldText
                    data-test-subj="enterpriseSearchStartStepFieldText"
                    fullWidth
                    name="first"
                    value={connectorName}
                    onChange={(e) => {
                      setRawName(e.target.value);
                    }}
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                <EuiText size="xs">
                  <p>
                    {i18n.translate(
                      'xpack.contentConnectors.createConnector.manualConfiguration.p.connectorNameDescription',
                      {
                        defaultMessage:
                          "You'll be redirected to the content crawler page to complete your configuration.",
                      }
                    )}
                  </p>
                </EuiText>
              </EuiPanel>
            </EuiFlexItem>
          </EuiFlyoutBody>
          <EuiFlyoutFooter>
            <EuiFlexGroup justifyContent="spaceBetween">
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  data-test-subj="enterpriseSearchFlyoutManualConfigContentCloseButton"
                  iconType="cross"
                  onClick={() => setIsFlyoutVisible(false)}
                  flush="left"
                >
                  {i18n.translate(
                    'xpack.contentConnectors.createConnector.flyoutManualConfigContent.closeButtonEmptyLabel',
                    { defaultMessage: 'Close' }
                  )}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  data-test-subj="enterpriseSearchFlyoutManualConfigContentSaveButton"
                  onClick={() => {
                    createConnector({
                      isSelfManaged: selfManagePreference === 'selfManaged',
                      shouldGenerateAfterCreate: false,
                      shouldNavigateToConnectorAfterCreate: true,
                    });
                  }}
                  fill
                >
                  {i18n.translate(
                    'xpack.contentConnectors.createConnector.flyoutManualConfigContent.saveConfigurationButtonLabel',
                    { defaultMessage: 'Save configuration' }
                  )}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlyoutFooter>
        </>
      )}
      {flyoutContent === 'client' && (
        <>
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2 id={simpleFlyoutTitleId}>{CLI_LABEL}</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <EuiText size="s">
              <p>
                <FormattedMessage
                  id="xpack.contentConnectors.createConnector.manualConfiguration.p.youCanAlsoUseLabel"
                  defaultMessage="You can also use the {cliLink} to create and manage content crawlers. The following command creates a new content crawler using the {myIndex} index. Configuration is defined in your {configFile} file."
                  values={{
                    cliLink: (
                      <EuiLink
                        data-test-subj="enterpriseSearchManualConfigurationConnectorsCliLink"
                        href="https://github.com/elastic/connectors/blob/main/docs/CLI.md"
                        target="_blank"
                        external
                      >
                        {CLI_LINK_TEXT}
                      </EuiLink>
                    ),
                    myIndex: <EuiCode>my-index</EuiCode>,
                    configFile: <EuiCode>config.yml</EuiCode>,
                  }}
                />
              </p>
            </EuiText>
            <EuiSpacer size="m" />
            <EuiCodeBlock language="bash" isCopyable>
              {CREATE_CONNECTOR_PLUGIN.CLI_SNIPPET}
            </EuiCodeBlock>
          </EuiFlyoutBody>
        </>
      )}
    </EuiFlyout>
  );
};
