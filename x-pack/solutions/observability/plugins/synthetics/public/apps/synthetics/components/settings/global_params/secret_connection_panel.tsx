/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiConfirmModal,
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
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  KbnDangerCallout,
  KbnInfoCallout,
  KbnSuccessCallout,
  KbnWarningCallout,
} from '@kbn/ui-callout';
import type { EuiBasicTableColumn } from '@elastic/eui';
import type { ClientPluginsStart } from '../../../../../plugin';
import type {
  HashiCorpVaultConfig,
  HashiCorpVaultSecrets,
  SecretConnectionAffectedMonitors,
  SecretConnectionStatus,
  SecretConnectionTestResult,
  SecretProviderType,
  VaultAuthMethod,
} from '../../../../../../common/runtime_types';
import { SECRET_PROVIDER_HASHICORP_VAULT } from '../../../../../../common/runtime_types';
import {
  isAllowedMonitorHostShape,
  MAX_ALLOWED_MONITOR_HOSTS,
  normalizeAllowedMonitorHost,
} from '../../../../../../common/lib/allowed_monitor_hosts';
import { isLoopbackVaultAddress } from '../../../../../../common/lib/vault_reference';
import { SYNTHETICS_API_URLS } from '../../../../../../common/constants';
import { getAffectedMonitors, testSecretConnection } from '../../../state/settings/api';
import {
  AffectedMonitorsBadge,
  AffectedMonitorsPreview,
  useAffectedMonitorsPreview,
} from './affected_monitors';

// Selectable secret-provider backends. Only HashiCorp Vault is implemented today;
// adding a provider means adding an option here and a matching field section below.
const PROVIDER_OPTIONS: Array<{ value: SecretProviderType; text: string }> = [
  { value: 'hashicorp_vault', text: 'HashiCorp Vault' },
];
const providerLabel = (type?: SecretProviderType) =>
  PROVIDER_OPTIONS.find((o) => o.value === type)?.text ?? type ?? 'HashiCorp Vault';

interface FormState {
  name: string;
  type: SecretProviderType;
  address: string;
  authMethod: VaultAuthMethod;
  namespace: string;
  kvMount: string;
  roleId: string;
  token: string;
  secretId: string;
  tlsSkipVerify: boolean;
  allowedMonitorHosts: string[];
  isNew: boolean;
  hasSecret: boolean;
}

const blankForm = (): FormState => ({
  name: '',
  type: SECRET_PROVIDER_HASHICORP_VAULT,
  address: '',
  authMethod: 'approle',
  namespace: '',
  kvMount: 'secret',
  roleId: '',
  token: '',
  secretId: '',
  tlsSkipVerify: false,
  allowedMonitorHosts: [],
  isNew: true,
  hasSecret: false,
});

const toForm = (c: SecretConnectionStatus): FormState => ({
  name: c.name ?? '',
  type: c.type ?? SECRET_PROVIDER_HASHICORP_VAULT,
  address: c.config?.address ?? '',
  authMethod: c.config?.authMethod ?? 'approle',
  namespace: c.config?.namespace ?? '',
  kvMount: c.config?.kvMount ?? 'secret',
  roleId: c.config?.roleId ?? '',
  token: '',
  secretId: '',
  tlsSkipVerify: c.config?.tlsSkipVerify ?? false,
  allowedMonitorHosts: c.config?.allowedMonitorHosts ?? [],
  isNew: false,
  hasSecret: c.hasSecret ?? false,
});

/** Splits the form into the non-secret config and the secrets for the active auth method. */
const toConnectionPayload = (
  form: FormState
): { config: HashiCorpVaultConfig; secrets: HashiCorpVaultSecrets } => {
  const isToken = form.authMethod === 'token';
  return {
    config: {
      address: form.address.trim(),
      authMethod: form.authMethod,
      namespace: form.namespace.trim() || undefined,
      kvMount: form.kvMount.trim() || undefined,
      tlsSkipVerify: form.tlsSkipVerify,
      // An empty list is sent as such so a saved restriction can be removed.
      allowedMonitorHosts: form.allowedMonitorHosts,
      ...(!isToken && { roleId: form.roleId.trim() }),
    },
    // Blank = keep the stored value (handled server-side).
    secrets: isToken
      ? { token: form.token || undefined }
      : { secretId: form.secretId || undefined },
  };
};

/**
 * The hosts the impact preview covers: the confirmed ones plus a host that was typed but not
 * confirmed with Enter yet, which Save also counts.
 */
const hostsToPreview = (confirmed: string[], typed: string): string[] => {
  const pending = normalizeAllowedMonitorHost(typed);
  // An IPv6 literal is left out: only the server can tell it from a half-typed one.
  const isPreviewable = isAllowedMonitorHostShape(pending) && !pending.includes(':');
  return isPreviewable && !confirmed.includes(pending) ? [...confirmed, pending] : confirmed;
};

export const SecretConnectionPanel = () => {
  const { http, notifications, application } = useKibana<ClientPluginsStart>().services;
  const canManage = (application?.capabilities.uptime.canManageSecretConnections ??
    false) as boolean;

  const [connections, setConnections] = useState<SecretConnectionStatus[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const initializedOpen = useRef(false);
  const [affectedBySaved, setAffectedBySaved] = useState<SecretConnectionAffectedMonitors>({});
  const [editing, setEditing] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SecretConnectionTestResult | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [hostError, setHostError] = useState<string | undefined>();
  // Text typed into the allowed hosts field that was not turned into a host yet.
  const [hostInput, setHostInput] = useState('');
  const hostsForPreview = hostsToPreview(editing?.allowedMonitorHosts ?? [], hostInput);
  const affectedPreview = useAffectedMonitorsPreview(editing?.name.trim() ?? '', hostsForPreview);

  const accordionId = useGeneratedHtmlId({ prefix: 'secretConnections' });
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'secretConnectionFlyout' });

  // Bumped whenever the form changes or the flyout closes, so a pending test's response
  // (made against the old values) is dropped instead of shown.
  const testRequestId = useRef(0);

  const invalidateTest = () => {
    testRequestId.current += 1;
    setTesting(false);
    setTestResult(null);
  };

  const closeFlyout = () => {
    invalidateTest();
    setHostError(undefined);
    setHostInput('');
    setEditing(null);
  };

  /** Returns false for an invalid host, which keeps the typed text visible next to the error. */
  const addAllowedMonitorHost = (value: string): boolean => {
    const host = normalizeAllowedMonitorHost(value);
    if (!isAllowedMonitorHostShape(host)) {
      setHostError(ALLOWED_MONITOR_HOSTS_INVALID);
      return false;
    }
    setHostError(undefined);
    setEditing((f) => {
      if (!f || f.allowedMonitorHosts.includes(host)) return f;
      if (f.allowedMonitorHosts.length >= MAX_ALLOWED_MONITOR_HOSTS) return f;
      return { ...f, allowedMonitorHosts: [...f.allowedMonitorHosts, host] };
    });
    return true;
  };

  const load = useCallback(async () => {
    try {
      const res = await http.get<SecretConnectionStatus[]>(SYNTHETICS_API_URLS.SECRET_CONNECTION);
      const next = Array.isArray(res) ? res : [];
      setConnections(next);
      if (!initializedOpen.current) {
        initializedOpen.current = true;
        setIsOpen(next.length === 0);
      }
      // Advisory and slower than the list, so it fills in when it arrives. It needs the same
      // privilege as editing a connection.
      if (canManage) {
        getAffectedMonitors()
          .then(setAffectedBySaved)
          .catch(() => setAffectedBySaved({}));
      }
    } catch (e) {
      // Surface the failure rather than showing an empty list (which reads as
      // "no connections configured").
      notifications?.toasts.addError(e as Error, { title: LOAD_ERROR_TOAST });
    } finally {
      setLoaded(true);
    }
  }, [http, notifications, canManage]);

  useEffect(() => {
    load();
  }, [load]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    // A field change invalidates any prior or pending test result.
    invalidateTest();
    setEditing((f) => (f ? { ...f, [key]: value } : f));
  };

  const onAddressChange = (value: string) => {
    invalidateTest();
    setEditing((f) => {
      if (!f) return f;
      const resetTlsSkip = f.isNew && f.tlsSkipVerify && !isLoopbackVaultAddress(value);
      return { ...f, address: value, ...(resetTlsSkip && { tlsSkipVerify: false }) };
    });
  };

  const onTest = async () => {
    if (!editing) return;
    setTesting(true);
    setTestResult(null);
    testRequestId.current += 1;
    const requestId = testRequestId.current;
    try {
      const result = await testSecretConnection({
        // Existing connection: let the server fall back to the stored secret
        // when the secret field is left blank.
        name: editing.isNew ? undefined : editing.name.trim(),
        type: editing.type,
        ...toConnectionPayload(editing),
      });
      if (requestId === testRequestId.current) setTestResult(result);
    } catch (e) {
      if (requestId === testRequestId.current) {
        setTestResult({ ok: false, message: (e as Error)?.message ?? 'Test failed' });
      }
    } finally {
      if (requestId === testRequestId.current) setTesting(false);
    }
  };

  const onSave = async () => {
    if (!editing) return;
    // A host typed but not confirmed with Enter still counts: dropping it would save the
    // connection without the restriction the admin asked for.
    const pendingHost = normalizeAllowedMonitorHost(hostInput);
    if (pendingHost && !isAllowedMonitorHostShape(pendingHost)) {
      setHostError(ALLOWED_MONITOR_HOSTS_INVALID);
      return;
    }
    const allowedMonitorHosts = [...new Set([...editing.allowedMonitorHosts, pendingHost])].filter(
      Boolean
    );
    setSaving(true);
    try {
      const body = {
        name: editing.name.trim(),
        type: editing.type,
        ...toConnectionPayload({ ...editing, allowedMonitorHosts }),
      };
      await http.put(SYNTHETICS_API_URLS.SECRET_CONNECTION, { body: JSON.stringify(body) });
      notifications?.toasts.addSuccess(SAVED_TOAST);
      closeFlyout();
      await load();
    } catch (e) {
      notifications?.toasts.addError(e as Error, { title: SAVE_ERROR_TOAST });
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (name: string) => {
    try {
      await http.delete(`${SYNTHETICS_API_URLS.SECRET_CONNECTION}/${encodeURIComponent(name)}`);
      await load();
    } catch (e) {
      notifications?.toasts.addError(e as Error, {
        title: DELETE_ERROR_TOAST,
        toastMessage: (e as IHttpFetchError<ResponseErrorBody>).body?.message,
      });
    }
  };

  const columns: Array<EuiBasicTableColumn<SecretConnectionStatus>> = [
    {
      field: 'name',
      name: NAME_LABEL,
      render: (n: string) => <EuiBadge iconType="lock">{n}</EuiBadge>,
    },
    {
      field: 'type',
      name: PROVIDER_LABEL,
      render: (ty?: SecretProviderType) => providerLabel(ty),
    },
    {
      name: ADDRESS_LABEL,
      render: (c: SecretConnectionStatus) => c.config?.address ?? '',
    },
    {
      name: AUTH_METHOD_LABEL,
      render: (c: SecretConnectionStatus) => c.config?.authMethod ?? '',
    },
    {
      name: ALLOWED_MONITOR_HOSTS_LABEL,
      render: (c: SecretConnectionStatus) => {
        const hosts = c.config?.allowedMonitorHosts ?? [];
        if (hosts.length === 0) {
          return (
            <EuiText size="s" color="subdued" data-test-subj="syntheticsVaultAnyHost">
              {ANY_MONITOR_HOST_LABEL}
            </EuiText>
          );
        }
        const affected = c.name ? affectedBySaved[c.name] : undefined;
        return (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={hosts.join(', ')}>
                <EuiBadge color="hollow" tabIndex={0} data-test-subj="syntheticsVaultHostsBadge">
                  {i18n.translate('xpack.synthetics.secretConnection.hostsBadge', {
                    defaultMessage: '{count, plural, one {# host} other {# hosts}}',
                    values: { count: hosts.length },
                  })}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
            {affected && affected.total > 0 && (
              <EuiFlexItem grow={false}>
                <AffectedMonitorsBadge result={affected} />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        );
      },
    },
    {
      name: ACTIONS_LABEL,
      actions: [
        {
          name: EDIT_LABEL,
          description: EDIT_LABEL,
          icon: 'pencil',
          type: 'icon',
          'data-test-subj': 'syntheticsVaultEditConnection',
          onClick: (c: SecretConnectionStatus) => {
            setTestResult(null);
            setEditing(toForm(c));
          },
          enabled: () => canManage,
        },
        {
          name: DELETE_LABEL,
          description: DELETE_LABEL,
          icon: 'trash',
          color: 'danger',
          type: 'icon',
          // Confirm before deleting (and never issue a delete for an empty name).
          onClick: (c: SecretConnectionStatus) => {
            if (c.name) setDeleteTarget(c.name);
          },
          enabled: () => canManage,
        },
      ],
    },
  ];

  const totalAffected = Object.values(affectedBySaved).reduce((sum, { total }) => sum + total, 0);
  const isLoopbackAddress = editing ? isLoopbackVaultAddress(editing.address) : false;

  return (
    <EuiPanel hasBorder paddingSize="m">
      <EuiAccordion
        id={accordionId}
        isLoading={!loaded}
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={setIsOpen}
        buttonProps={{ 'data-test-subj': 'syntheticsVaultAccordionToggle' }}
        buttonContent={
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>{TITLE}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiBadge color={connections.length ? 'success' : 'hollow'}>
                {i18n.translate('xpack.synthetics.secretConnection.count', {
                  defaultMessage: '{n} connected',
                  values: { n: connections.length },
                })}
              </EuiBadge>
            </EuiFlexItem>
            {!isOpen && totalAffected > 0 && (
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color="warning"
                  iconType="warning"
                  data-test-subj="syntheticsVaultHeaderAffectedBadge"
                >
                  {i18n.translate('xpack.synthetics.secretConnection.headerAffectedBadge', {
                    defaultMessage: '{total, plural, one {# monitor} other {# monitors}} down',
                    values: { total: totalAffected },
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        }
      >
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          {DESCRIPTION}
        </EuiText>
        <EuiSpacer size="m" />

        {connections.length > 0 && (
          <>
            <EuiBasicTable
              tableCaption={TITLE}
              items={connections}
              columns={columns}
              itemId="name"
            />
            <EuiSpacer size="m" />
          </>
        )}

        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              iconType="plusCircle"
              data-test-subj="syntheticsVaultAddConnection"
              isDisabled={!canManage || !!editing}
              onClick={() => {
                setTestResult(null);
                setEditing(blankForm());
              }}
            >
              {ADD_LABEL}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>

        {editing && (
          <EuiFlyout
            ownFocus
            size="m"
            onClose={closeFlyout}
            aria-labelledby={flyoutTitleId}
            data-test-subj="syntheticsSecretConnectionFlyout"
          >
            <EuiFlyoutHeader hasBorder>
              <EuiTitle size="m">
                <h2 id={flyoutTitleId}>{editing.isNew ? ADD_LABEL : EDIT_TITLE}</h2>
              </EuiTitle>
            </EuiFlyoutHeader>
            <EuiFlyoutBody>
              <EuiForm
                component="form"
                onSubmit={(e) => {
                  // Without this, pressing Enter triggers a native form submit that
                  // reloads the page and discards the typed secret.
                  e.preventDefault();
                  if (editing.name && editing.address && !saving) onSave();
                }}
              >
                <EuiFormRow fullWidth label={PROVIDER_LABEL} helpText={PROVIDER_HELP}>
                  {PROVIDER_OPTIONS.length === 1 ? (
                    <EuiText size="s" data-test-subj="syntheticsVaultProvider">
                      <strong>{providerLabel(editing.type)}</strong>
                    </EuiText>
                  ) : (
                    <EuiSelect
                      fullWidth
                      data-test-subj="syntheticsVaultProvider"
                      value={editing.type}
                      options={PROVIDER_OPTIONS}
                      disabled={!editing.isNew}
                      onChange={(e) => set('type', e.target.value as SecretProviderType)}
                    />
                  )}
                </EuiFormRow>
                <EuiSpacer size="l" />
                {/* Fields below are the HashiCorp Vault provider's. When another
                    provider is added, render its own field section keyed on
                    editing.type. */}
                <EuiFormRow fullWidth label={NAME_LABEL} helpText={NAME_HELP}>
                  <EuiFieldText
                    fullWidth
                    data-test-subj="syntheticsVaultName"
                    disabled={!editing.isNew}
                    value={editing.name}
                    onChange={(e) => set('name', e.target.value)}
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                <EuiFlexGroup gutterSize="m" alignItems="flexStart">
                  <EuiFlexItem grow={2}>
                    <EuiFormRow fullWidth label={ADDRESS_LABEL}>
                      <EuiFieldText
                        fullWidth
                        data-test-subj="syntheticsVaultAddress"
                        placeholder="https://vault.internal:8200"
                        value={editing.address}
                        onChange={(e) => onAddressChange(e.target.value)}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                  <EuiFlexItem grow={1}>
                    <EuiFormRow fullWidth label={KV_MOUNT_LABEL}>
                      <EuiFieldText
                        fullWidth
                        data-test-subj="syntheticsVaultKvMount"
                        value={editing.kvMount}
                        onChange={(e) => set('kvMount', e.target.value)}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiSpacer size="m" />
                <EuiFormRow fullWidth label={NAMESPACE_LABEL} helpText={NAMESPACE_HELP}>
                  <EuiFieldText
                    fullWidth
                    data-test-subj="syntheticsVaultNamespace"
                    placeholder="admin/team"
                    value={editing.namespace}
                    onChange={(e) => set('namespace', e.target.value)}
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                <EuiFormRow fullWidth label={AUTH_METHOD_LABEL}>
                  <EuiSelect
                    fullWidth
                    data-test-subj="syntheticsVaultAuthMethod"
                    value={editing.authMethod}
                    options={[
                      { value: 'approle', text: 'AppRole' },
                      { value: 'token', text: 'Token' },
                    ]}
                    onChange={(e) => set('authMethod', e.target.value as VaultAuthMethod)}
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                {editing.authMethod === 'token' ? (
                  <EuiFormRow
                    fullWidth
                    label={TOKEN_LABEL}
                    helpText={editing.hasSecret ? SECRET_SAVED_HELP : undefined}
                  >
                    <EuiFieldPassword
                      fullWidth
                      type="dual"
                      data-test-subj="syntheticsVaultToken"
                      placeholder={editing.hasSecret ? '••••••••' : ''}
                      value={editing.token}
                      onChange={(e) => set('token', e.target.value)}
                    />
                  </EuiFormRow>
                ) : (
                  <EuiFlexGroup gutterSize="m" alignItems="flexStart">
                    <EuiFlexItem>
                      <EuiFormRow fullWidth label={ROLE_ID_LABEL}>
                        <EuiFieldText
                          fullWidth
                          data-test-subj="syntheticsVaultRoleId"
                          value={editing.roleId}
                          onChange={(e) => set('roleId', e.target.value)}
                        />
                      </EuiFormRow>
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiFormRow
                        fullWidth
                        label={SECRET_ID_LABEL}
                        helpText={editing.hasSecret ? SECRET_SAVED_HELP : undefined}
                      >
                        <EuiFieldPassword
                          fullWidth
                          type="dual"
                          data-test-subj="syntheticsVaultSecretId"
                          placeholder={editing.hasSecret ? '••••••••' : ''}
                          value={editing.secretId}
                          onChange={(e) => set('secretId', e.target.value)}
                        />
                      </EuiFormRow>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                )}
                <EuiSpacer size="l" />
                <EuiFormRow fullWidth helpText={TLS_SKIP_HELP}>
                  <EuiSwitch
                    label={TLS_SKIP_LABEL}
                    data-test-subj="syntheticsVaultTlsSkip"
                    checked={editing.tlsSkipVerify}
                    disabled={!isLoopbackAddress && !editing.tlsSkipVerify}
                    onChange={(e) => set('tlsSkipVerify', e.target.checked)}
                  />
                </EuiFormRow>
                <EuiSpacer size="l" />
                <EuiFormRow
                  fullWidth
                  label={ALLOWED_MONITOR_HOSTS_LABEL}
                  helpText={ALLOWED_MONITOR_HOSTS_HELP}
                  isInvalid={Boolean(hostError)}
                  error={hostError}
                >
                  <EuiComboBox
                    fullWidth
                    noSuggestions
                    data-test-subj="syntheticsVaultAllowedMonitorHosts"
                    placeholder={ALLOWED_MONITOR_HOSTS_PLACEHOLDER}
                    isInvalid={Boolean(hostError)}
                    selectedOptions={editing.allowedMonitorHosts.map((host) => ({ label: host }))}
                    onCreateOption={addAllowedMonitorHost}
                    onChange={(options) => {
                      setHostError(undefined);
                      setEditing((f) =>
                        f ? { ...f, allowedMonitorHosts: options.map(({ label }) => label) } : f
                      );
                    }}
                    onSearchChange={(value) => {
                      setHostInput(value);
                      setHostError(undefined);
                    }}
                  />
                </EuiFormRow>
                {hostsForPreview.length > 0 && (
                  <>
                    <EuiSpacer size="s" />
                    <AffectedMonitorsPreview state={affectedPreview} />
                  </>
                )}
                {testResult && (
                  <>
                    <EuiSpacer size="l" />
                    {testResult.ok ? (
                      <KbnSuccessCallout size="s" title={testResult.message} />
                    ) : (
                      <KbnDangerCallout size="s" title={testResult.message} />
                    )}
                  </>
                )}
                <EuiSpacer size="l" />
                <KbnWarningCallout size="s" title={ACCESS_NOTE_TITLE}>
                  {ACCESS_NOTE}
                </KbnWarningCallout>
                <EuiSpacer size="m" />
                <KbnInfoCallout size="s" title={TEST_NOTE_TITLE}>
                  {TEST_NOTE}
                </KbnInfoCallout>
              </EuiForm>
            </EuiFlyoutBody>
            <EuiFlyoutFooter>
              <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    iconType="cross"
                    flush="left"
                    data-test-subj="syntheticsSecretConnectionPanelButton"
                    onClick={closeFlyout}
                  >
                    {CANCEL_LABEL}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiButton
                        data-test-subj="syntheticsVaultTestConnection"
                        iconType="plugs"
                        isLoading={testing}
                        isDisabled={!editing.address}
                        onClick={onTest}
                      >
                        {TEST_LABEL}
                      </EuiButton>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiButton
                        fill
                        data-test-subj="syntheticsVaultSaveConnection"
                        isLoading={saving}
                        isDisabled={!editing.name || !editing.address}
                        onClick={onSave}
                      >
                        {SAVE_LABEL}
                      </EuiButton>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlyoutFooter>
          </EuiFlyout>
        )}
      </EuiAccordion>
      {deleteTarget && (
        <EuiConfirmModal
          title={DELETE_CONFIRM_TITLE}
          aria-label={DELETE_CONFIRM_TITLE}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={async () => {
            const name = deleteTarget;
            setDeleteTarget(null);
            await onDelete(name);
          }}
          cancelButtonText={CANCEL_LABEL}
          confirmButtonText={DELETE_LABEL}
          buttonColor="danger"
          data-test-subj="syntheticsVaultDeleteConfirm"
        >
          <p>
            {i18n.translate('xpack.synthetics.secretConnection.deleteConfirmBody', {
              defaultMessage:
                'Delete the Vault connection "{name}"? A connection can only be deleted once no parameter or monitor references it.',
              values: { name: deleteTarget },
            })}
          </p>
        </EuiConfirmModal>
      )}
    </EuiPanel>
  );
};

const TITLE = i18n.translate('xpack.synthetics.secretConnection.title', {
  defaultMessage: 'HashiCorp Vault connections',
});
const DESCRIPTION = i18n.translate('xpack.synthetics.secretConnection.description', {
  defaultMessage:
    "Connect one or more HashiCorp Vault accounts. Connections are stored encrypted and propagated to your private-location agents (Heartbeat), which resolve vault-backed parameters at runtime. Secret values never leave Vault's trust boundary. Reference a secret from a parameter value as {reference}. Requires Elastic Agent 9.6 or later on your private locations.",
  values: { reference: 'vault://<connection>@<path>#<field>' },
});
const PROVIDER_LABEL = i18n.translate('xpack.synthetics.secretConnection.provider', {
  defaultMessage: 'Provider',
});
const PROVIDER_HELP = i18n.translate('xpack.synthetics.secretConnection.providerHelp', {
  defaultMessage: 'The secret-management backend this connection resolves secrets from.',
});
const NAME_LABEL = i18n.translate('xpack.synthetics.secretConnection.name', {
  defaultMessage: 'Name',
});
const NAME_HELP = i18n.translate('xpack.synthetics.secretConnection.nameHelp', {
  defaultMessage: 'Referenced by params, e.g. "prod". Cannot be changed after creation.',
});
const ADDRESS_LABEL = i18n.translate('xpack.synthetics.secretConnection.address', {
  defaultMessage: 'Vault address',
});
const AUTH_METHOD_LABEL = i18n.translate('xpack.synthetics.secretConnection.authMethod', {
  defaultMessage: 'Auth method',
});
const KV_MOUNT_LABEL = i18n.translate('xpack.synthetics.secretConnection.kvMount', {
  defaultMessage: 'KV v2 mount',
});
const NAMESPACE_LABEL = i18n.translate('xpack.synthetics.secretConnection.namespace', {
  defaultMessage: 'Namespace',
});
const NAMESPACE_HELP = i18n.translate('xpack.synthetics.secretConnection.namespaceHelp', {
  defaultMessage: 'Optional. Vault Enterprise namespace.',
});
const TOKEN_LABEL = i18n.translate('xpack.synthetics.secretConnection.token', {
  defaultMessage: 'Token',
});
const ROLE_ID_LABEL = i18n.translate('xpack.synthetics.secretConnection.roleId', {
  defaultMessage: 'Role ID',
});
const SECRET_ID_LABEL = i18n.translate('xpack.synthetics.secretConnection.secretId', {
  defaultMessage: 'Secret ID',
});
const TLS_SKIP_LABEL = i18n.translate('xpack.synthetics.secretConnection.tlsSkip', {
  defaultMessage: 'Skip TLS verification (dev only)',
});
const TLS_SKIP_HELP = i18n.translate('xpack.synthetics.secretConnection.tlsSkipHelp', {
  defaultMessage:
    'Only allowed for loopback addresses (localhost, 127.0.0.1, ::1). For other hosts, trust the Vault CA in the Elastic Agent host trust store.',
});
const ALLOWED_MONITOR_HOSTS_LABEL = i18n.translate(
  'xpack.synthetics.secretConnection.allowedMonitorHosts',
  {
    defaultMessage: 'Allowed monitor hosts',
  }
);
const ANY_MONITOR_HOST_LABEL = i18n.translate('xpack.synthetics.secretConnection.anyMonitorHost', {
  defaultMessage: 'Any host',
});
const ALLOWED_MONITOR_HOSTS_PLACEHOLDER = i18n.translate(
  'xpack.synthetics.secretConnection.allowedMonitorHostsPlaceholder',
  {
    defaultMessage: 'api.example.com',
  }
);
const ALLOWED_MONITOR_HOSTS_HELP = i18n.translate(
  'xpack.synthetics.secretConnection.allowedMonitorHostsHelp',
  {
    defaultMessage:
      'Optional. Only HTTP, TCP and ICMP monitors whose targets and proxies are all on this list can use this connection, so secrets are only sent to these hosts. Monitors that target another host, follow redirects, use Kerberos or run in a browser report down without sending the secret. Leave empty to allow any host. Enter host names or IP addresses without a scheme, port, path or wildcard.',
  }
);
const ALLOWED_MONITOR_HOSTS_INVALID = i18n.translate(
  'xpack.synthetics.secretConnection.allowedMonitorHostsInvalid',
  {
    defaultMessage:
      'Enter a host name or IP address without a scheme, port, path or wildcard. Use the punycode form for international names.',
  }
);
const SECRET_SAVED_HELP = i18n.translate('xpack.synthetics.secretConnection.secretSaved', {
  defaultMessage: 'A secret is already stored. Leave blank to keep it.',
});
const ACTIONS_LABEL = i18n.translate('xpack.synthetics.secretConnection.actions', {
  defaultMessage: 'Actions',
});
const ADD_LABEL = i18n.translate('xpack.synthetics.secretConnection.add', {
  defaultMessage: 'Add connection',
});
const EDIT_TITLE = i18n.translate('xpack.synthetics.secretConnection.editTitle', {
  defaultMessage: 'Edit connection',
});
const EDIT_LABEL = i18n.translate('xpack.synthetics.secretConnection.edit', {
  defaultMessage: 'Edit',
});
const DELETE_LABEL = i18n.translate('xpack.synthetics.secretConnection.delete', {
  defaultMessage: 'Delete',
});
const SAVE_LABEL = i18n.translate('xpack.synthetics.secretConnection.save', {
  defaultMessage: 'Save connection',
});
const CANCEL_LABEL = i18n.translate('xpack.synthetics.secretConnection.cancel', {
  defaultMessage: 'Cancel',
});
const TEST_LABEL = i18n.translate('xpack.synthetics.secretConnection.test', {
  defaultMessage: 'Test connection',
});
const ACCESS_NOTE_TITLE = i18n.translate('xpack.synthetics.secretConnection.accessNoteTitle', {
  defaultMessage: 'Use a dedicated, least-privilege credential',
});
const ACCESS_NOTE = i18n.translate('xpack.synthetics.secretConnection.accessNote', {
  defaultMessage:
    'Anyone who can edit monitors or global parameters in this space can reference any secret this credential can read. Use a token or AppRole that can only read the paths your monitors need.',
});
const TEST_NOTE_TITLE = i18n.translate('xpack.synthetics.secretConnection.testNoteTitle', {
  defaultMessage: 'Testing runs from Kibana',
});
const TEST_NOTE = i18n.translate('xpack.synthetics.secretConnection.testNote', {
  defaultMessage:
    'Test connection checks that Kibana can reach and authenticate with Vault. At runtime, Heartbeat resolves secrets from the private location’s network, so make sure it can reach this address too.',
});
const SAVED_TOAST = i18n.translate('xpack.synthetics.secretConnection.savedToast', {
  defaultMessage: 'Vault connection saved',
});
const SAVE_ERROR_TOAST = i18n.translate('xpack.synthetics.secretConnection.saveErrorToast', {
  defaultMessage: 'Failed to save Vault connection',
});
const DELETE_ERROR_TOAST = i18n.translate('xpack.synthetics.secretConnection.deleteErrorToast', {
  defaultMessage: 'Failed to delete Vault connection',
});
const DELETE_CONFIRM_TITLE = i18n.translate(
  'xpack.synthetics.secretConnection.deleteConfirmTitle',
  {
    defaultMessage: 'Delete Vault connection?',
  }
);
const LOAD_ERROR_TOAST = i18n.translate('xpack.synthetics.secretConnection.loadErrorToast', {
  defaultMessage: 'Failed to load Vault connections',
});
