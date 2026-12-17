/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HttpSetup } from '@kbn/core/public';
import type { ActionScope } from '@kbn/connector-specs';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { OAuthRedirectMode, useConnectorOAuthConnect } from '@kbn/response-ops-oauth-hooks';
import type { ConnectorActionDef } from '../apis/fetch_connector_spec';
import { fetchConnectorAuthStatus } from '../apis/fetch_connector_auth_status';
import { ConnectorFormFlowContext } from '../contexts/connector_form_flow_context';
import { ConnectorActionSelector } from './connector_action_selector';

interface DiscoveredTool {
  name: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

interface ExecuteResponse {
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
  service_message?: string;
}

const scopeFromAnnotations = ({ annotations }: DiscoveredTool): ActionScope => {
  if (annotations?.readOnlyHint === true) return 'read';
  if (annotations?.destructiveHint === true) return 'destroy';
  return 'write';
};

const isDiscoveredTool = (value: unknown): value is DiscoveredTool =>
  typeof value === 'object' &&
  value !== null &&
  'name' in value &&
  typeof value.name === 'string' &&
  value.name !== '';

export interface DynamicConnectorActionsFieldProps {
  http: HttpSetup;
  /** The saved connector to ask for its tools; undefined until the connector has been created. */
  connectorId?: string;
  /** The action that lists the server's tools, as the connector spec declares it. */
  discoveryAction?: string;
  /**
   * True when the connector reaches the server as the user who authorized it (OAuth authorization
   * code). Its tools can only be listed after that authorization.
   */
  requiresAuthorization?: boolean;
  value: string[] | null;
  onChange: (value: string[] | null) => void;
  readOnly?: boolean;
  errorMessage?: string;
}

/**
 * Lets the user discover the tools a remote server offers and pick which ones to enable. Only the
 * selected names are stored; descriptions come from the live listing.
 */
export const DynamicConnectorActionsField: React.FC<DynamicConnectorActionsFieldProps> = ({
  http,
  connectorId: savedConnectorId,
  discoveryAction,
  requiresAuthorization = false,
  value,
  onChange,
  readOnly,
  errorMessage,
}) => {
  const { saveAndContinue, savedConnectorId: createdConnectorId } =
    useContext(ConnectorFormFlowContext);
  // A connector that is still being created has no id until a step saves it.
  const connectorId = savedConnectorId ?? createdConnectorId;

  // undefined while the status of a connector that needs authorization is still being read.
  const [isAuthorized, setIsAuthorized] = useState<boolean | undefined>(
    requiresAuthorization ? undefined : true
  );
  const [discovered, setDiscovered] = useState<ConnectorActionDef[]>();
  const [isLoading, setIsLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string>();

  const discover = useCallback(async () => {
    if (!connectorId || !discoveryAction) return;
    setIsLoading(true);
    setDiscoverError(undefined);
    try {
      const res = await http.post<ExecuteResponse>(
        `/api/actions/connector/${encodeURIComponent(connectorId)}/_execute`,
        {
          // The user asked for the listing, so skip Kibana's cache.
          body: JSON.stringify({
            params: { subAction: discoveryAction, subActionParams: { refresh: true } },
          }),
        }
      );
      if (res.status !== 'ok') {
        // `message` is generic; the cause is in `service_message`.
        throw new Error(
          res.service_message ??
            res.message ??
            i18n.translate('alertsUIShared.dynamicConnectorActions.unknownError', {
              defaultMessage: 'The server returned an error.',
            })
        );
      }
      const tools = Array.isArray(res.data) ? res.data.filter(isDiscoveredTool) : [];
      const found: ConnectorActionDef[] = tools.map((tool) => ({
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        isTool: true,
        scope: scopeFromAnnotations(tool),
      }));
      setDiscovered(found);
      // Nothing is enabled until names are selected, so a first discovery starts from the read-only
      // tools (or everything when none are marked read-only).
      if (value === null && found.length > 0) {
        const readScoped = found.filter(({ scope }) => scope === 'read');
        onChange((readScoped.length > 0 ? readScoped : found).map(({ name }) => name));
      }
    } catch (error) {
      setDiscoverError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoading(false);
    }
  }, [http, connectorId, discoveryAction, value, onChange]);

  // Whether the user has already authorized this connector.
  useEffect(() => {
    if (!requiresAuthorization || !connectorId) {
      setIsAuthorized(requiresAuthorization ? undefined : true);
      return;
    }
    let isCancelled = false;
    fetchConnectorAuthStatus({ http })
      .then((statuses) => {
        if (!isCancelled) {
          setIsAuthorized(statuses[connectorId]?.userAuthStatus === 'connected');
        }
      })
      .catch(() => {
        // Without a status the Authorize button stays available, so the flow can still be started.
        if (!isCancelled) {
          setIsAuthorized(false);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [http, connectorId, requiresAuthorization]);

  const { connect, cancelConnect, isConnecting, isAwaitingCallback } = useConnectorOAuthConnect({
    connectorId: connectorId ?? '',
    redirectMode: OAuthRedirectMode.NewTab,
    onSuccess: () => {
      setIsAuthorized(true);
      setDiscoverError(undefined);
      void discover();
    },
    onError: (error) => setDiscoverError(error.message),
  });

  const needsAuthorization = requiresAuthorization && isAuthorized !== true;
  const isAuthorizing = isConnecting || isAwaitingCallback;

  // While creating, every step saves the form first, since the server only knows the saved
  // settings. That also applies the changes made after an earlier save, e.g. a corrected URL.
  // Without a way to save, an unsaved connector can do neither step.
  const mode = saveAndContinue ? 'savesFirst' : connectorId ? 'saved' : 'unsaved';
  const [isSavingFirst, setIsSavingFirst] = useState(false);
  const [pendingStep, setPendingStep] = useState<'authorize' | 'discover'>();

  const runAfterSaving = async (step: 'authorize' | 'discover') => {
    if (!saveAndContinue) return;
    setIsSavingFirst(true);
    try {
      if (await saveAndContinue()) {
        setPendingStep(step);
      }
    } finally {
      setIsSavingFirst(false);
    }
  };

  // The step the user asked for runs once the saved connector's id (and status) is known here.
  useEffect(() => {
    const step = pendingStep;
    if (!connectorId || !step) return;
    if (step === 'authorize' && (!requiresAuthorization || isAuthorized === undefined)) return;
    setPendingStep(undefined);
    if (step === 'authorize' && needsAuthorization) {
      connect();
    } else {
      void discover();
    }
  }, [
    connectorId,
    pendingStep,
    requiresAuthorization,
    isAuthorized,
    needsAuthorization,
    connect,
    discover,
  ]);

  // Names saved earlier stay selectable before (or without) a discovery, so they can be unticked.
  const actions = useMemo<ConnectorActionDef[]>(() => {
    const known = new Set((discovered ?? []).map(({ name }) => name));
    const savedOnly = (value ?? [])
      .filter((name) => !known.has(name))
      .map((name) => ({ name, isTool: true, scope: 'write' as const }));
    return [...(discovered ?? []), ...savedOnly];
  }, [discovered, value]);

  const helpText =
    mode === 'savesFirst'
      ? i18n.translate('alertsUIShared.dynamicConnectorActions.saveAndContinueHelp', {
          defaultMessage: 'The connector is saved first, then it connects to list its tools.',
        })
      : mode === 'unsaved'
        ? i18n.translate('alertsUIShared.dynamicConnectorActions.saveFirstHelp', {
            defaultMessage: 'Create the connector first, then edit it to discover its tools.',
          })
        : needsAuthorization
          ? i18n.translate('alertsUIShared.dynamicConnectorActions.authorizeHelp', {
              defaultMessage:
                'Authorize this connector with your account before discovering its tools.',
            })
          : i18n.translate('alertsUIShared.dynamicConnectorActions.discoverHelp', {
              defaultMessage:
                'Connects with the saved settings. Save changes to the URL or credentials before discovering.',
            });

  return (
    <>
      <EuiFormRow
        fullWidth
        label={i18n.translate('alertsUIShared.dynamicConnectorActions.discoverLabel', {
          defaultMessage: 'Tools',
        })}
        helpText={helpText}
      >
        {needsAuthorization ? (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                iconType="link"
                onClick={mode === 'savesFirst' ? () => runAfterSaving('authorize') : connect}
                isLoading={
                  isAuthorizing ||
                  isSavingFirst ||
                  (isAuthorized === undefined && Boolean(connectorId))
                }
                isDisabled={mode === 'unsaved' || readOnly}
                data-test-subj="dynamicConnectorActionsAuthorizeButton"
              >
                {mode === 'saved'
                  ? i18n.translate('alertsUIShared.dynamicConnectorActions.authorizeButton', {
                      defaultMessage: 'Authorize',
                    })
                  : i18n.translate(
                      'alertsUIShared.dynamicConnectorActions.saveAndAuthorizeButton',
                      {
                        defaultMessage: 'Save and authorize',
                      }
                    )}
              </EuiButton>
            </EuiFlexItem>
            {isAwaitingCallback ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  onClick={cancelConnect}
                  data-test-subj="dynamicConnectorActionsCancelAuthorizationButton"
                >
                  {i18n.translate('alertsUIShared.dynamicConnectorActions.cancelAuthorization', {
                    defaultMessage: 'Cancel authorization',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        ) : (
          <div>
            <EuiButton
              size="s"
              iconType="refresh"
              onClick={mode === 'savesFirst' ? () => runAfterSaving('discover') : discover}
              isLoading={isLoading || isSavingFirst}
              isDisabled={mode === 'unsaved' || !discoveryAction || readOnly}
              data-test-subj="dynamicConnectorActionsDiscoverButton"
            >
              {mode === 'saved'
                ? i18n.translate('alertsUIShared.dynamicConnectorActions.discoverButton', {
                    defaultMessage: 'Discover tools',
                  })
                : i18n.translate('alertsUIShared.dynamicConnectorActions.saveAndDiscoverButton', {
                    defaultMessage: 'Save and discover tools',
                  })}
            </EuiButton>
          </div>
        )}
      </EuiFormRow>
      {discoverError ? (
        <>
          <EuiSpacer size="s" />
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.translate('alertsUIShared.dynamicConnectorActions.discoverError', {
              defaultMessage: 'Could not list the tools',
            })}
            text={<p>{discoverError}</p>}
            data-test-subj="dynamicConnectorActionsDiscoverError"
          />
        </>
      ) : null}
      {actions.length > 0 ? (
        <>
          <EuiSpacer size="s" />
          <ConnectorActionSelector
            value={value}
            onChange={onChange}
            actions={actions}
            readOnly={readOnly}
            errorMessage={errorMessage}
            requireExplicitSelection
          />
        </>
      ) : null}
    </>
  );
};
