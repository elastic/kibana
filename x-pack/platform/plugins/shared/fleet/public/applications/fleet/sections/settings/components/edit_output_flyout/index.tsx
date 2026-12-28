/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { FormattedMessage } from '@kbn/i18n-react';

import {
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiTitle,
  EuiFlyoutFooter,
  EuiFlexGroup,
  EuiFlexItem,
  EuiButtonEmpty,
  EuiButton,
  EuiForm,
  EuiFormRow,
  EuiFieldText,
  EuiSelect,
  EuiSwitch,
  EuiSpacer,
  EuiLink,
  EuiComboBox,
  EuiText,
  EuiAccordion,
  EuiCode,
  useGeneratedHtmlId,
  EuiPanel,
  EuiIconTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import type { OutputType, ValueOf } from '../../../../../../../common/types';

import {
  outputTypeSupportPresets,
  outputTypeSupportsOtelExporter,
  outputYmlIncludesReservedPerformanceKey,
} from '../../../../../../../common/services/output_helpers';

import { outputType, RESERVED_CONFIG_YML_KEYS } from '../../../../../../../common/constants';

import { MAX_FLYOUT_WIDTH } from '../../../../constants';

import type { Output, FleetProxy } from '../../../../types';

import {
  useBreadcrumbs,
  useFleetStatus,
  useOtlpOutputEnabled,
  useStartServices,
} from '../../../../hooks';
import { useYaml } from '../../../../../../services';

import { ProxyWarning } from '../fleet_proxies_table/proxy_warning';

import { OutputFormKafkaSection } from './output_form_kafka';

import { YamlCodeEditorWithPlaceholder } from './yaml_code_editor_with_placeholder';
import { useOutputForm } from './use_output_form';
import { AdvancedOptionsSection } from './advanced_options_section';
import { OutputFormRemoteEsSection } from './output_form_remote_es';
import { OutputHealth } from './output_health';
import { OutputFormLogstashSection } from './output_form_logstash';
import { OutputFormElasticsearchSection } from './output_form_elasticsearch';
import { OutputFormOtlpSection } from './output_form_otlp';

export interface EditOutputFlyoutProps {
  defaultOutput?: Output;
  output?: Output;
  onClose: () => void;
  proxies: FleetProxy[];
}

export const EditOutputFlyout: React.FunctionComponent<EditOutputFlyoutProps> = ({
  defaultOutput,
  onClose,
  output,
  proxies,
}) => {
  useBreadcrumbs('settings');
  const yaml = useYaml();
  const form = useOutputForm(onClose, output, defaultOutput);
  const inputs = form.inputs;
  const parseFn = yaml?.parse;
  const { docLinks, cloud } = useStartServices();
  const fleetStatus = useFleetStatus();
  const isServerless = !!cloud?.isServerlessEnabled;
  const isOtlpOutputEnabled = useOtlpOutputEnabled();

  const [secretsToggleState, setSecretsToggleState] = useState<'disabled' | true | false>(
    'disabled'
  );

  if (fleetStatus.isSecretsStorageEnabled !== undefined && secretsToggleState === 'disabled') {
    setSecretsToggleState(fleetStatus.isSecretsStorageEnabled);
  }

  const onToggleSecretStorage = (secretEnabled: boolean) => {
    if (secretsToggleState === 'disabled') {
      return;
    }

    setSecretsToggleState(secretEnabled);
  };

  const useSecretsStorage = secretsToggleState === true;

  const proxiesOptions = useMemo(
    () => proxies.map((proxy) => ({ value: proxy.id, label: proxy.name })),
    [proxies]
  );

  const isRemoteESOutput = inputs.typeInput.value === outputType.RemoteElasticsearch;
  const isESOutput = inputs.typeInput.value === outputType.Elasticsearch;
  const isKafkaOutput = inputs.typeInput.value === outputType.Kafka;
  const isOtlpOutput = inputs.typeInput.value === outputType.Otlp;
  const supportsPresets = inputs.typeInput.value
    ? outputTypeSupportPresets({ type: inputs.typeInput.value as ValueOf<OutputType> })
    : false;
  const supportsOtelExporter = outputTypeSupportsOtelExporter(
    inputs.typeInput.value as ValueOf<OutputType> | undefined
  );

  const yamlConfigValue = inputs.additionalYamlConfigInput.value;
  const presetValue = inputs.presetInput.value;
  const setPresetValue = inputs.presetInput.setValue;
  useEffect(() => {
    if (
      yaml &&
      supportsPresets &&
      outputYmlIncludesReservedPerformanceKey(yamlConfigValue, yaml.parse) &&
      presetValue !== 'custom'
    ) {
      setPresetValue('custom');
    }
  }, [yaml, supportsPresets, yamlConfigValue, presetValue, setPresetValue]);

  const OUTPUT_TYPE_OPTIONS = [
    { value: outputType.Elasticsearch, text: 'Elasticsearch' },
    { value: outputType.RemoteElasticsearch, text: 'Remote Elasticsearch' },
    { value: outputType.Logstash, text: 'Logstash' },
    { value: outputType.Kafka, text: 'Kafka' },
    // an existing OTLP output keeps its type in the list, even with the feature flag off
    ...(isOtlpOutputEnabled || output?.type === outputType.Otlp
      ? [{ value: outputType.Otlp, text: 'OTLP' }]
      : []),
  ];

  const getAdvancedYamlConfigDocLink = () => {
    const { fleet } = docLinks.links;
    switch (inputs.typeInput.value) {
      case outputType.Logstash:
        return fleet.logstashSettings;
      case outputType.Kafka:
        return fleet.kafkaSettings;
      case outputType.RemoteElasticsearch:
        return fleet.remoteESOoutput;
      default:
        return fleet.esSettings;
    }
  };

  const renderLogstashSection = () => {
    return (
      <OutputFormLogstashSection
        inputs={inputs}
        useSecretsStorage={useSecretsStorage}
        onToggleSecretStorage={onToggleSecretStorage}
        hasEncryptedSavedObjectConfigured={form.hasEncryptedSavedObjectConfigured}
      />
    );
  };

  const renderElasticsearchSection = () => {
    return (
      <OutputFormElasticsearchSection
        inputs={inputs}
        useSecretsStorage={useSecretsStorage}
        onToggleSecretStorage={onToggleSecretStorage}
      />
    );
  };

  const renderRemoteElasticsearchSection = () => {
    return (
      <OutputFormRemoteEsSection
        inputs={inputs}
        useSecretsStorage={useSecretsStorage}
        onToggleSecretStorage={onToggleSecretStorage}
      />
    );
  };

  const renderKafkaSection = () => {
    return (
      <OutputFormKafkaSection
        inputs={inputs}
        useSecretsStorage={useSecretsStorage}
        onToggleSecretStorage={onToggleSecretStorage}
      />
    );
  };

  const renderOutputTypeSection = (type: string) => {
    switch (type) {
      case outputType.Otlp:
        return <OutputFormOtlpSection inputs={inputs} />;
      case outputType.Logstash:
        return renderLogstashSection();
      case outputType.Kafka:
        return renderKafkaSection();
      case outputType.RemoteElasticsearch:
        return renderRemoteElasticsearchSection();
      case outputType.Elasticsearch:
      default:
        return renderElasticsearchSection();
    }
  };

  const renderTypeSpecificWarning = () => {
    if (!isESOutput && !isRemoteESOutput) {
      return null;
    }

    const warningMessage = i18n.translate(
      'xpack.fleet.settings.editOutputFlyout.esOutputTypeCallout',
      {
        defaultMessage:
          'This output type does not support connectivity to a remote Elasticsearch cluster, please use the Remote Elasticsearch type for that.',
      }
    );
    return (
      <>
        {isESOutput && !isServerless ? (
          <>
            <EuiSpacer size="xs" />
            <KbnWarningCallout
              announceOnMount
              data-test-subj={`settingsOutputsFlyout.${inputs.typeInput.value}OutputTypeCallout`}
              title={warningMessage}
              size="s"
              heading="p"
            />
          </>
        ) : null}
        {isRemoteESOutput ? (
          <>
            <EuiSpacer size="m" />
            <EuiText size="s">
              <FormattedMessage
                id="xpack.fleet.settings.editOutputFlyout.remoteESTypeText"
                defaultMessage="Enter your output hosts, service token for your remote cluster, and any advanced YAML configuration. Learn more about how to use these parameters in {doc}."
                values={{
                  doc: (
                    <EuiLink href={docLinks.links.fleet.remoteESOoutput} target="_blank">
                      {i18n.translate('xpack.fleet.settings.editOutputFlyout.docLabel', {
                        defaultMessage: 'our documentation',
                      })}
                    </EuiLink>
                  ),
                }}
              />
            </EuiText>
          </>
        ) : null}
      </>
    );
  };

  const modalTitleId = useGeneratedHtmlId();

  return (
    <EuiFlyout onClose={onClose} maxWidth={MAX_FLYOUT_WIDTH} aria-labelledby={modalTitleId}>
      <EuiFlyoutHeader hasBorder={true}>
        <EuiTitle size="m">
          <h2 id={modalTitleId}>
            {!output ? (
              <FormattedMessage
                id="xpack.fleet.settings.editOutputFlyout.createTitle"
                defaultMessage="Add new output"
              />
            ) : (
              <FormattedMessage
                id="xpack.fleet.settings.editOutputFlyout.editTitle"
                defaultMessage="Edit output"
              />
            )}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {output?.is_preconfigured && (
          <>
            <KbnInfoCallout
              announceOnMount
              title={
                <FormattedMessage
                  id="xpack.fleet.settings.editOutputFlyout.preconfiguredOutputCalloutTitle"
                  defaultMessage="This output is managed outside of Fleet"
                />
              }
              text={
                <FormattedMessage
                  id="xpack.fleet.settings.editOutputFlyout.preconfiguredOutputCalloutDescription"
                  defaultMessage="Most actions related to this output are unavailable. Refer to your kibana config for more
                  detail."
                />
              }
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiForm>
          <EuiFormRow
            fullWidth
            label={
              <FormattedMessage
                id="xpack.fleet.settings.editOutputFlyout.nameInputLabel"
                defaultMessage="Name"
              />
            }
            {...inputs.nameInput.formRowProps}
          >
            <EuiFieldText
              data-test-subj="settingsOutputsFlyout.nameInput"
              fullWidth
              {...inputs.nameInput.props}
              placeholder={i18n.translate(
                'xpack.fleet.settings.editOutputFlyout.nameInputPlaceholder',
                {
                  defaultMessage: 'Specify name',
                }
              )}
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={
              <>
                <FormattedMessage
                  id="xpack.fleet.settings.editOutputFlyout.typeInputLabel"
                  defaultMessage="Type"
                />
              </>
            }
          >
            <>
              <EuiSelect
                fullWidth
                data-test-subj="settingsOutputsFlyout.typeInput"
                aria-label={i18n.translate('xpack.fleet.settings.editOutputFlyout.typeInputLabel', {
                  defaultMessage: 'Type',
                })}
                {...inputs.typeInput.props}
                options={OUTPUT_TYPE_OPTIONS}
              />
              {renderTypeSpecificWarning()}
            </>
          </EuiFormRow>

          {renderOutputTypeSection(inputs.typeInput.value)}
          {isRemoteESOutput || isKafkaOutput || isOtlpOutput ? null : (
            <EuiFormRow
              fullWidth
              label={
                <FormattedMessage
                  id="xpack.fleet.settings.editOutputFlyout.proxyIdLabel"
                  defaultMessage="Proxy"
                />
              }
            >
              <>
                <EuiComboBox
                  fullWidth
                  data-test-subj="settingsOutputsFlyout.proxyIdInput"
                  {...inputs.proxyIdInput.props}
                  onChange={(options) => inputs.proxyIdInput.setValue(options?.[0]?.value ?? '')}
                  selectedOptions={
                    inputs.proxyIdInput.value !== ''
                      ? proxiesOptions.filter(
                          (option) => option.value === inputs.proxyIdInput.value
                        )
                      : []
                  }
                  options={proxiesOptions}
                  singleSelection={{ asPlainText: true }}
                  isDisabled={inputs.proxyIdInput.props.disabled}
                  isClearable={true}
                  placeholder={i18n.translate(
                    'xpack.fleet.settings.editOutputFlyout.proxyIdPlaceholder',
                    {
                      defaultMessage: 'Select proxy',
                    }
                  )}
                />
                <EuiSpacer size="xs" />
                <ProxyWarning />
              </>
            </EuiFormRow>
          )}

          {/* An OTLP output can be the default neither for data nor for monitoring */}
          {!isOtlpOutput && (
            <>
              <EuiFormRow fullWidth {...inputs.defaultOutputInput.formRowProps}>
                <EuiSwitch
                  {...inputs.defaultOutputInput.props}
                  label={
                    <FormattedMessage
                      id="xpack.fleet.settings.editOutputFlyout.defaultOutputSwitchLabel"
                      defaultMessage="Make this output the default for {boldAgentIntegrations}."
                      values={{
                        boldAgentIntegrations: (
                          <strong>
                            <FormattedMessage
                              id="xpack.fleet.settings.editOutputFlyout.agentIntegrationsBold"
                              defaultMessage="agent integrations"
                            />
                          </strong>
                        ),
                      }}
                    />
                  }
                />
              </EuiFormRow>
              <EuiFormRow fullWidth {...inputs.defaultMonitoringOutputInput.formRowProps}>
                <EuiSwitch
                  {...inputs.defaultMonitoringOutputInput.props}
                  label={
                    <FormattedMessage
                      id="xpack.fleet.settings.editOutputFlyout.defaultMontoringOutputSwitchLabel"
                      defaultMessage="Make this output the default for {boldAgentMonitoring}."
                      values={{
                        boldAgentMonitoring: (
                          <strong>
                            <FormattedMessage
                              id="xpack.fleet.settings.editOutputFlyout.agentMonitoringBold"
                              defaultMessage="agent monitoring"
                            />
                          </strong>
                        ),
                      }}
                    />
                  }
                />
              </EuiFormRow>
            </>
          )}
          {supportsPresets && (
            <>
              <EuiSpacer size="l" />
              <EuiFormRow
                fullWidth
                label={
                  <FormattedMessage
                    id="xpack.fleet.settings.editOutputFlyout.performanceTuningLabel"
                    defaultMessage="Performance tuning"
                  />
                }
                helpText={
                  <FormattedMessage
                    id="xpack.fleet.settings.editOutputFlyout.performanceTuningHelpText"
                    defaultMessage="Performance tuning presets are curated output settings for common use cases. You can also select {custom} to specify your own settings in the Advanced YAML Configuration box below. For a detailed list of settings configured by each preset, see {link}."
                    values={{
                      custom: <strong>Custom</strong>,
                      link: (
                        <EuiLink
                          href={docLinks.links.fleet.performancePresets}
                          external
                          target="_blank"
                        >
                          <FormattedMessage
                            id="xpack.fleet.settings.editOutputFlyout.performanceTuningHelpTextLink"
                            defaultMessage="our documentation"
                          />
                        </EuiLink>
                      ),
                    }}
                  />
                }
              >
                <EuiSelect
                  fullWidth
                  data-test-subj="settingsOutputsFlyout.presetInput"
                  {...inputs.presetInput.props}
                  onChange={(e) => inputs.presetInput.setValue(e.target.value)}
                  disabled={
                    inputs.presetInput.props.disabled ||
                    (!!parseFn &&
                      outputYmlIncludesReservedPerformanceKey(
                        inputs.additionalYamlConfigInput.value,
                        parseFn
                      ))
                  }
                  options={[
                    { value: 'balanced', text: 'Balanced' },
                    { value: 'custom', text: 'Custom' },
                    { value: 'throughput', text: 'Throughput' },
                    { value: 'scale', text: 'Scale' },
                    { value: 'latency', text: 'Latency' },
                  ]}
                />
              </EuiFormRow>
            </>
          )}
          {(isESOutput || isRemoteESOutput) && (
            <EuiFormRow
              helpText={
                <FormattedMessage
                  id="xpack.fleet.settings.editOutputFlyout.writeToStreamsHelpText"
                  defaultMessage="When enabled, agents will be granted additional permissions to write data to {streamsLink}. To learn more, refer to the {learnMore} documentation."
                  values={{
                    streamsLink: (
                      <EuiLink href={docLinks.links.observability.logsStreams} target="_blank">
                        <FormattedMessage
                          id="xpack.fleet.settings.editOutputFlyout.streamsLink"
                          defaultMessage="Streams"
                        />
                      </EuiLink>
                    ),
                    learnMore: (
                      <EuiLink href={docLinks.links.observability.wiredStreams} target="_blank">
                        <FormattedMessage
                          id="xpack.fleet.settings.editOutputFlyout.learnMore"
                          defaultMessage="wired streams"
                        />
                      </EuiLink>
                    ),
                  }}
                />
              }
            >
              <EuiSwitch
                label={
                  <FormattedMessage
                    id="xpack.fleet.settings.editOutputFlyout.writeToStreamsLabel"
                    defaultMessage="Allow agents to write to Streams"
                  />
                }
                disabled={inputs.writeToStreams.props.disabled}
                checked={inputs.writeToStreams.value}
                onChange={(e) => inputs.writeToStreams.setValue(e.target.checked)}
              />
            </EuiFormRow>
          )}
          {supportsPresets &&
            !!parseFn &&
            outputYmlIncludesReservedPerformanceKey(
              inputs.additionalYamlConfigInput.value,
              parseFn
            ) && (
              <>
                <EuiSpacer size="s" />
                <KbnWarningCallout
                  announceOnMount
                  size="s"
                  title={
                    <FormattedMessage
                      id="xpack.fleet.settings.editOutputFlyout.performanceTuningMustBeCustomWarning"
                      defaultMessage='Performance tuning preset must be "Custom" due to presence of reserved key in advanced YAML configuration'
                    />
                  }
                >
                  <EuiAccordion
                    id="performanceTuningMustBeCustomWarningDetails"
                    buttonContent={
                      <FormattedMessage
                        id="xpack.fleet.settings.editOutputFlyout.performanceTuningMustBeCustomWarningDetails"
                        defaultMessage="Show reserved keys"
                      />
                    }
                  >
                    <ul>
                      {RESERVED_CONFIG_YML_KEYS.map((key) => (
                        <li key={key}>
                          <EuiCode>{key}</EuiCode>
                        </li>
                      ))}
                    </ul>
                  </EuiAccordion>
                </KbnWarningCallout>
              </>
            )}
          {!isOtlpOutput && (
            <EuiFormRow
              label={
                <EuiLink href={getAdvancedYamlConfigDocLink()} external target="_blank">
                  {i18n.translate('xpack.fleet.settings.editOutputFlyout.yamlConfigInputLabel', {
                    defaultMessage: 'Advanced YAML configuration',
                  })}
                </EuiLink>
              }
              {...inputs.additionalYamlConfigInput.formRowProps}
              fullWidth
            >
              <div data-test-subj="settingsOutputsFlyout.yamlConfigInput">
                <YamlCodeEditorWithPlaceholder
                  value={inputs.additionalYamlConfigInput.value}
                  onChange={(value) => {
                    if (parseFn && outputYmlIncludesReservedPerformanceKey(value, parseFn)) {
                      inputs.presetInput.setValue('custom');
                    }

                    inputs.additionalYamlConfigInput.setValue(value);
                  }}
                  disabled={inputs.additionalYamlConfigInput.props.disabled}
                  placeholder={i18n.translate(
                    'xpack.fleet.settings.editOutputFlyout.yamlConfigInputPlaceholder',
                    {
                      defaultMessage:
                        '# YAML settings here will be added to the output section of each agent policy.',
                    }
                  )}
                />
              </div>
            </EuiFormRow>
          )}
          {!isOtlpOutput && (
            <AdvancedOptionsSection enabled={form.isShipperEnabled} inputs={inputs} />
          )}
          {supportsOtelExporter && (
            <>
              <EuiSpacer size="l" />
              <EuiAccordion
                id="FleetEditOutputFlyoutOtelExporterConfigAccordion"
                buttonContent={
                  <EuiTitle size="xs">
                    <h3>
                      <FormattedMessage
                        id="xpack.fleet.settings.editOutputFlyout.otelExporterConfigTitle"
                        defaultMessage="OpenTelemetry exporter"
                      />
                    </h3>
                  </EuiTitle>
                }
                paddingSize="none"
              >
                <EuiPanel color="subdued" borderRadius="none" hasShadow={false} paddingSize="m">
                  <EuiFormRow fullWidth>
                    <EuiSwitch
                      label={
                        <>
                          <FormattedMessage
                            id="xpack.fleet.settings.editOutputFlyout.otelDisableBeatsauthLabel"
                            defaultMessage="Use exporter configuration without translating with beatsauth extension"
                          />{' '}
                          <EuiIconTip
                            type="question"
                            color="subdued"
                            content={
                              <FormattedMessage
                                id="xpack.fleet.settings.editOutputFlyout.otelDisableBeatsauthTooltip"
                                defaultMessage="When enabled, the exporter will only include the host and any advanced exporter parameters specified below, giving you complete control over the exporter configuration."
                              />
                            }
                          />
                        </>
                      }
                      {...inputs.otelDisableBeatsauthInput.props}
                      data-test-subj="settingsOutputsFlyout.otelDisableBeatsauthToggle"
                    />
                  </EuiFormRow>
                  <EuiSpacer size="m" />
                  <EuiFormRow
                    fullWidth
                    label={
                      <FormattedMessage
                        id="xpack.fleet.settings.editOutputFlyout.otelExporterConfigLabel"
                        defaultMessage="Advanced YAML configuration"
                      />
                    }
                    helpText={
                      <FormattedMessage
                        id="xpack.fleet.settings.editOutputFlyout.otelExporterConfigHelpText"
                        defaultMessage="Settings added here are merged into the Elasticsearch exporter configuration of any OTel-based agent policy that uses this output."
                      />
                    }
                    {...inputs.otelExporterConfigInput.formRowProps}
                  >
                    <YamlCodeEditorWithPlaceholder
                      value={inputs.otelExporterConfigInput.value}
                      onChange={(value) => inputs.otelExporterConfigInput.setValue(value)}
                      disabled={inputs.otelExporterConfigInput.props.disabled}
                      placeholder={i18n.translate(
                        'xpack.fleet.settings.editOutputFlyout.otelExporterConfigPlaceholder',
                        {
                          defaultMessage:
                            '# YAML settings defined here will be added to the exporter section of OTel policies.',
                        }
                      )}
                    />
                  </EuiFormRow>
                </EuiPanel>
              </EuiAccordion>
            </>
          )}

          <EuiSpacer size="l" />
        </EuiForm>
        {output?.id && output.type === 'remote_elasticsearch' && isRemoteESOutput ? (
          <OutputHealth output={output} />
        ) : null}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose} flush="left">
              <FormattedMessage
                id="xpack.fleet.settings.fleetServerHostsFlyout.cancelButtonLabel"
                defaultMessage="Cancel"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isLoading={form.isLoading}
              isDisabled={form.isDisabled}
              onClick={form.submit}
              data-test-subj="saveApplySettingsBtn"
            >
              <FormattedMessage
                id="xpack.fleet.settings.fleetServerHostsFlyout.saveButton"
                defaultMessage="Save and apply settings"
              />
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
