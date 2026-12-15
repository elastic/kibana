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
  EuiDescriptionList,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { isNightshiftSupportedSpace } from '@kbn/nightshift-shared';
import { parseSlackChannelInput } from '@kbn/nightshift-investigations-plugin/common';
import type { SlackAppWorkspace } from '@kbn/elastic-apps-common';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useHistory, useLocation } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import { EMPTY } from 'rxjs';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';
import {
  useAllRelayAppBindings,
  useAvailableChannels,
  useBindChannels,
  type BindFailure,
} from '../../../../data/relay_apps/use_relay_app_bindings';
import { useKibana } from '../../../../hooks/use_kibana';
import { failureCopy } from './connect_channel_modal';

const TEAM_ID_PARAM = 'slackTeamId';
const CHANNEL_ID_PARAM = 'slackChannelId';
const CHANNEL_NAME_PARAM = 'slackChannelName';
const APPROVAL_PARAMS = [TEAM_ID_PARAM, CHANNEL_ID_PARAM, CHANNEL_NAME_PARAM] as const;
const MAX_NAME_LENGTH = 80;

type Blocker = 'invalid' | 'wrongWorkspace' | 'alreadyConnected' | 'noPermission';

interface SlackApprovalModalProps {
  canEdit: boolean;
  workspace?: SlackAppWorkspace;
}

export function SlackApprovalModal({ canEdit, workspace }: SlackApprovalModalProps) {
  const { search, pathname } = useLocation();
  const history = useHistory();
  const { spaces, http } = useKibana().services;
  const activeSpace = useObservable(useMemo(() => spaces?.getActiveSpace$() ?? EMPTY, [spaces]));

  const params = new URLSearchParams(search);
  if (!APPROVAL_PARAMS.some((key) => params.has(key))) return null;
  // Slack only runs in the default space; wait for the space to resolve before showing anything.
  if (spaces && (!activeSpace || !isNightshiftSupportedSpace(activeSpace.id))) return null;

  const clearLink = () => {
    const next = new URLSearchParams(search);
    APPROVAL_PARAMS.forEach((key) => next.delete(key));
    const remaining = next.toString();
    history.replace({ pathname, search: remaining ? `?${remaining}` : '' });
  };

  return (
    <ApprovalDialog
      teamId={params.get(TEAM_ID_PARAM) ?? ''}
      channelId={params.get(CHANNEL_ID_PARAM) ?? ''}
      linkName={(params.get(CHANNEL_NAME_PARAM) ?? '').replace(/^#/, '').slice(0, MAX_NAME_LENGTH)}
      canEdit={canEdit}
      workspace={workspace}
      kibanaLocation={`${window.location.host}${http?.basePath.get() ?? ''}`}
      onDone={clearLink}
    />
  );
}

interface ApprovalDialogProps {
  teamId: string;
  channelId: string;
  linkName: string;
  canEdit: boolean;
  workspace?: SlackAppWorkspace;
  kibanaLocation: string;
  onDone: () => void;
}

function ApprovalDialog({
  teamId,
  channelId,
  linkName,
  canEdit,
  workspace,
  kibanaLocation,
  onDone,
}: ApprovalDialogProps) {
  const { bindAll, isLoading } = useBindChannels();
  const { channels } = useAvailableChannels();
  const { bindings } = useAllRelayAppBindings();
  const [failure, setFailure] = useState<BindFailure>();
  const titleId = useGeneratedHtmlId();

  const isChannelIdValid = channelId !== '' && parseSlackChannelInput(channelId) === channelId;
  // The name in the link is a hint: a listed channel's own name wins, an unlisted one stays unverified.
  const verifiedName = channels.find(({ channel }) => channel === channelId)?.displayName;
  const channelLabel = verifiedName ? `#${verifiedName}` : undefined;

  const blocker: Blocker | undefined =
    !isChannelIdValid || teamId === ''
      ? 'invalid'
      : workspace?.tenantKey !== teamId
        ? 'wrongWorkspace'
        : bindings.some(({ channel }) => channel === channelId)
          ? 'alreadyConnected'
          : !canEdit
            ? 'noPermission'
            : undefined;

  const onConfirm = () => {
    if (blocker || isLoading) return;
    bindAll([{ channelId, label: channelLabel ?? (linkName ? `#${linkName}` : channelId) }])
      .then((failed) => {
        if (failed.length === 0) return onDone();
        setFailure(failed[0].failure);
      })
      .catch(() => undefined);
  };

  const listItems = [
    {
      title: i18n.translate('xpack.nightshift.settings.apps.approvalChannel', {
        defaultMessage: 'Channel',
      }),
      description:
        channelLabel ??
        (linkName
          ? i18n.translate('xpack.nightshift.settings.apps.approvalChannelUnverified', {
              defaultMessage: '#{name} (name from the link, not verified)',
              values: { name: linkName },
            })
          : i18n.translate('xpack.nightshift.settings.apps.approvalChannelNoName', {
              defaultMessage: 'Name not available',
            })),
    },
    {
      title: i18n.translate('xpack.nightshift.settings.apps.approvalChannelId', {
        defaultMessage: 'Channel ID',
      }),
      description: channelId || '-',
    },
    {
      title: i18n.translate('xpack.nightshift.settings.apps.approvalWorkspace', {
        defaultMessage: 'Workspace',
      }),
      description: [workspace?.name, workspace?.tenantKey].filter(Boolean).join(' · ') || '-',
    },
    {
      title: i18n.translate('xpack.nightshift.settings.apps.approvalProject', {
        defaultMessage: 'Project',
      }),
      description: kibanaLocation,
    },
  ];

  return (
    <EuiModal
      onClose={() => !isLoading && onDone()}
      aria-labelledby={titleId}
      initialFocus={`[id="${titleId}"]`}
      data-test-subj="nightshiftSlackApprovalModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId} tabIndex={-1}>
          {i18n.translate('xpack.nightshift.settings.apps.approvalTitle', {
            defaultMessage: 'Connect this Slack channel to this project?',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiDescriptionList type="column" compressed listItems={listItems} />
        <EuiSpacer size="m" />
        <EuiText size="s" data-test-subj="nightshiftSlackApprovalImpact">
          {i18n.translate('xpack.nightshift.settings.apps.approvalImpact', {
            defaultMessage:
              'This applies to the whole channel. Everyone in it can ask @Elastic questions that use this project’s data, and automations can post updates there. @Elastic must already be in the channel.',
          })}
        </EuiText>
        {(blocker || failure) && <EuiSpacer size="m" />}
        {blocker && <BlockerCallout blocker={blocker} workspace={workspace} />}
        {failure && (
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={failureCopy(failure)}
            data-test-subj="nightshiftSlackApprovalFailure"
          />
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onDone}
          isDisabled={isLoading}
          data-test-subj="nightshiftSlackApprovalCancel"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_SLACK_CHANNEL_APPROVAL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.approvalCancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isDisabled={blocker !== undefined}
          isLoading={isLoading}
          onClick={onConfirm}
          data-test-subj="nightshiftSlackApprovalConfirm"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CONFIRM_SLACK_CHANNEL_APPROVAL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.approvalConfirm', {
            defaultMessage: 'Connect channel',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}

function BlockerCallout({
  blocker,
  workspace,
}: {
  blocker: Blocker;
  workspace?: SlackAppWorkspace;
}) {
  const testSubj = `nightshiftSlackApprovalBlocked-${blocker}`;
  switch (blocker) {
    case 'invalid':
      return (
        <KbnDangerCallout
          size="s"
          data-test-subj={testSubj}
          title={i18n.translate('xpack.nightshift.settings.apps.approvalInvalid', {
            defaultMessage:
              'This link is invalid or out of date. Start again from the channel in Slack.',
          })}
        />
      );
    case 'wrongWorkspace':
      return (
        <KbnWarningCallout
          size="s"
          data-test-subj={testSubj}
          title={i18n.translate('xpack.nightshift.settings.apps.approvalWrongWorkspace', {
            defaultMessage:
              'This channel belongs to a different Slack workspace than the one connected to this project ({workspace}).',
            values: { workspace: workspace?.name ?? workspace?.tenantKey ?? '-' },
          })}
        />
      );
    case 'alreadyConnected':
      return (
        <KbnInfoCallout
          size="s"
          data-test-subj={testSubj}
          title={i18n.translate('xpack.nightshift.settings.apps.approvalAlreadyConnected', {
            defaultMessage: 'This channel is already connected to this project.',
          })}
        />
      );
    case 'noPermission':
      return (
        <KbnWarningCallout
          size="s"
          data-test-subj={testSubj}
          title={i18n.translate('xpack.nightshift.settings.apps.approvalNoPermission', {
            defaultMessage:
              'You don’t have permission to connect channels. Ask a Nightshift admin to approve this.',
          })}
        />
      );
  }
}
