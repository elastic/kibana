/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import { EuiButton, EuiLink, EuiText, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { RELAY_APP_CONNECTION_STATUS } from '@kbn/elastic-apps-common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useIsFetching } from '@kbn/react-query';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  RELAY_APP_BINDINGS_QUERY_KEY,
  useAllRelayAppBindings,
} from '../../../data/relay_apps/use_relay_app_bindings';
import { useKibana } from '../../../hooks/use_kibana';
import { ConnectChannelModal } from '../../settings/components/apps_section/connect_channel_modal';
import { useRelayAppConnection } from '../../settings/components/apps_section/use_relay_app_connection';
import { ManageConnectionFlyout } from './manage_connection_flyout';

const noPermissionReason = i18n.translate(
  'xpack.nightshift.automations.connections.slack.noPermission',
  { defaultMessage: 'You need permission to configure Nightshift to connect Slack.' }
);

interface ConnectSlackChannelButtonProps {
  onConnected?: (channelIds: string[]) => void;
  size?: 's' | 'xs';
  label?: string;
}

export const ConnectSlackChannelButton = ({
  onConnected,
  size = 's',
  label,
}: ConnectSlackChannelButtonProps): React.ReactElement | null => {
  const { application } = useKibana().services;
  const canEdit = getNightshiftCapabilities(
    application.capabilities.nightshift
  ).canManageAndConfigure;
  const connection = useRelayAppConnection();
  const { isLoading, hasStatusRequestError, available, status, isMutating, connect } = connection;
  const isConnected =
    available && !hasStatusRequestError && status === RELAY_APP_CONNECTION_STATUS.connected;
  const { bindings } = useAllRelayAppBindings({ enabled: isConnected });
  const isFetchingBindings = useIsFetching({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }) > 0;

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isManaging, setIsManaging] = useState(false);
  const [isAwaitingBindings, setIsAwaitingBindings] = useState(false);
  const idsBeforeRef = useRef<ReadonlySet<string>>(new Set());

  // The bind invalidates the bindings query, so the new channels only show once the refetch ends.
  useEffect(() => {
    if (!isAwaitingBindings || isFetchingBindings) return;
    setIsAwaitingBindings(false);
    const before = idsBeforeRef.current;
    const added = bindings.flatMap(({ channel }) =>
      channel != null && !before.has(channel) ? [channel] : []
    );
    onConnected?.(added);
  }, [isAwaitingBindings, isFetchingBindings, bindings, onConnected]);

  if (isLoading || hasStatusRequestError || !available) return null;

  if (
    status === RELAY_APP_CONNECTION_STATUS.pendingConfirmation ||
    status === RELAY_APP_CONNECTION_STATUS.oauthInProgress
  ) {
    const isPending = status === RELAY_APP_CONNECTION_STATUS.pendingConfirmation;
    return (
      <EuiText size="xs" data-test-subj="nightshiftAutomationSlackPending">
        {isPending
          ? i18n.translate('xpack.nightshift.automations.connections.slack.confirmInSettings', {
              defaultMessage: 'Confirm the Slack workspace to finish connecting.',
            })
          : i18n.translate('xpack.nightshift.automations.connections.slack.authorizeInSlack', {
              defaultMessage: 'Finish authorizing Slack, then come back here.',
            })}{' '}
        <EuiLink
          data-test-subj="nightshiftConnectSlackChannelButtonOpenSettingsLink"
          onClick={() => setIsManaging(true)}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.OPEN_FEATURE_SETTINGS,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
          })}
        >
          {isPending
            ? i18n.translate('xpack.nightshift.automations.connections.slack.confirm', {
                defaultMessage: 'Confirm workspace',
              })
            : i18n.translate('xpack.nightshift.automations.connections.slack.openSettings', {
                defaultMessage: 'Open Settings',
              })}
        </EuiLink>
        {isManaging && <ManageConnectionFlyout id="slack" onClose={() => setIsManaging(false)} />}
      </EuiText>
    );
  }

  const openModal = () => {
    idsBeforeRef.current = new Set(
      bindings.flatMap(({ channel }) => (channel != null ? [channel] : []))
    );
    setIsModalOpen(true);
  };

  const button = isConnected ? (
    <EuiButton
      size={size}
      iconType="plus"
      isDisabled={!canEdit}
      onClick={openModal}
      data-test-subj="nightshiftAutomationConnectSlackChannelButton"
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.OPEN_CONNECT_SLACK_CHANNEL,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
      })}
    >
      {label ??
        i18n.translate('xpack.nightshift.automations.connections.slack.connectChannel', {
          defaultMessage: 'Connect a channel',
        })}
    </EuiButton>
  ) : (
    <EuiButton
      size={size}
      iconType="logoSlack"
      isDisabled={!canEdit || isMutating}
      isLoading={isMutating}
      onClick={() => void connect().catch(() => undefined)}
      data-test-subj="nightshiftAutomationConnectSlackButton"
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.CONNECT_SLACK,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
      })}
    >
      {i18n.translate('xpack.nightshift.automations.connections.slack.connect', {
        defaultMessage: 'Connect Slack',
      })}
    </EuiButton>
  );

  return (
    <>
      {canEdit ? button : <EuiToolTip content={noPermissionReason}>{button}</EuiToolTip>}
      {isConnected && isModalOpen && (
        <ConnectChannelModal
          onClose={() => setIsModalOpen(false)}
          onConnected={() => {
            setIsModalOpen(false);
            setIsAwaitingBindings(true);
          }}
        />
      )}
    </>
  );
};
