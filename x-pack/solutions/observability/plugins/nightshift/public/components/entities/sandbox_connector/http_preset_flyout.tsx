/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldPassword,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../../../hooks/use_kibana';
import { useRefreshSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import {
  useAgentConnectors,
  type ConnectorRef,
} from '../../../data/sandbox_connectors/use_agent_connectors';
import { useCheckAndScan } from './use_check_and_scan';
import { buildHttpPresetConnector, type HttpPreset } from './http_presets';

const CREATE_CONNECTOR_API_PATH = '/api/actions/connector';

const nameRequired = i18n.translate('xpack.nightshift.httpPresetFlyout.nameRequired', {
  defaultMessage: 'Enter a name.',
});

export function HttpPresetFlyout({
  preset,
  onClose,
  onCreated,
}: {
  preset: HttpPreset;
  onClose: () => void;
  onCreated: (connector: ConnectorRef) => void;
}): React.ReactElement {
  const { http, notifications } = useKibana().services;
  const titleId = useGeneratedHtmlId({ prefix: 'nightshiftHttpPresetFlyout' });
  const [name, setName] = useState(preset.name);
  const [apiKey, setApiKey] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const keyRequired = i18n.translate('xpack.nightshift.httpPresetFlyout.keyRequired', {
    defaultMessage: 'Enter the {label}.',
    values: { label: preset.keyLabel },
  });
  const nameError = name.trim() ? undefined : nameRequired;
  const keyError = apiKey.trim() ? undefined : keyRequired;

  const save = async () => {
    setShowErrors(true);
    if (nameError || keyError) return;
    setIsSaving(true);
    try {
      const created = await http.post<ConnectorRef>(CREATE_CONNECTOR_API_PATH, {
        body: JSON.stringify(buildHttpPresetConnector(preset, { name, apiKey })),
      });
      onCreated({ id: created.id, name: created.name });
      onClose();
    } catch (error) {
      notifications.toasts.addError(error as Error, {
        title: i18n.translate('xpack.nightshift.httpPresetFlyout.createError', {
          defaultMessage: 'Could not create the {service} connector',
          values: { service: preset.name },
        }),
      });
      setIsSaving(false);
    }
  };

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      aria-labelledby={titleId}
      data-test-subj={`${preset.id}-flyout`}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type={preset.icon} size="l" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiTitle size="s">
              <h2 id={titleId}>
                {i18n.translate('xpack.nightshift.httpPresetFlyout.title', {
                  defaultMessage: 'Connect {service}',
                  values: { service: preset.name },
                })}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiText size="s" color="subdued">
          <p>{preset.description}</p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiForm
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.httpPresetFlyout.nameLabel', {
              defaultMessage: 'Connector name',
            })}
            isInvalid={showErrors && nameError !== undefined}
            error={nameError}
          >
            <EuiFieldText
              fullWidth
              value={name}
              onChange={(event) => setName(event.target.value)}
              isInvalid={showErrors && nameError !== undefined}
              data-test-subj={`${preset.id}-name`}
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={preset.keyLabel}
            isInvalid={showErrors && keyError !== undefined}
            error={keyError}
            helpText={
              <>
                {preset.keyHelpText}{' '}
                <EuiLink href={preset.keyHelpUrl} target="_blank" external>
                  {preset.keyHelpLinkLabel}
                </EuiLink>
              </>
            }
          >
            <EuiFieldPassword
              fullWidth
              type="dual"
              autoComplete="new-password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              isInvalid={showErrors && keyError !== undefined}
              data-test-subj={`${preset.id}-apiKey`}
            />
          </EuiFormRow>
          {/* Lets Enter in a field submit the form. */}
          <button type="submit" hidden />
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose} data-test-subj={`${preset.id}-cancel`}>
              {i18n.translate('xpack.nightshift.httpPresetFlyout.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isLoading={isSaving}
              onClick={() => void save()}
              data-test-subj={`${preset.id}-save`}
            >
              {i18n.translate('xpack.nightshift.httpPresetFlyout.save', {
                defaultMessage: 'Save',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}

/** Opens the preset form; a connector it creates is assigned to the investigation agent. */
export function useHttpPresetFlyout({
  onCreated,
}: {
  onCreated?: (connector: ConnectorRef) => void;
} = {}): {
  openPreset: (preset: HttpPreset) => void;
  presetFlyout: React.ReactNode;
} {
  const { assign } = useAgentConnectors();
  const refresh = useRefreshSandboxConnectors();
  const { checkAndScan, editFlyout } = useCheckAndScan();
  const [preset, setPreset] = useState<HttpPreset | undefined>();

  const presetForm = useMemo(() => {
    if (!preset) return null;
    return (
      <HttpPresetFlyout
        key={preset.id}
        preset={preset}
        onClose={() => setPreset(undefined)}
        onCreated={(connector) => {
          assign(connector);
          refresh();
          onCreated?.(connector);
          // Connecting is the go-ahead for the first scan, once the source accepts the key.
          if (preset.importer) checkAndScan(preset.importer, connector);
        }}
      />
    );
  }, [assign, checkAndScan, onCreated, preset, refresh]);

  const presetFlyout = (
    <>
      {presetForm}
      {editFlyout}
    </>
  );

  return { openPreset: setPreset, presetFlyout };
}
