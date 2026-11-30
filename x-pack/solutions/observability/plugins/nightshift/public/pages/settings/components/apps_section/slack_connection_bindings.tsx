/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBasicTable,
  type EuiBasicTableColumn,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCode,
  EuiCopy,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type CriteriaWithPagination,
  type EuiTableSelectionType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { SlackChannelBinding } from '@kbn/significant-events-plugin/common';
import {
  formatChannelLabel,
  useAllRelayAppBindings,
  useUnbindChannel,
  useUnbindChannels,
} from '../../../../data/relay_apps/use_relay_app_bindings';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';
import { ChannelLabel } from '../../../../components/ui/channel_label';
import { ConfirmModal } from '../../../../components/ui/confirm_modal';
import { ChannelAffectedAutomationsWarning } from './affected_automations';

const PAGE_SIZE = 8;
const SEARCH_THRESHOLD = 5;

export const connectChannelsLabel = i18n.translate(
  'xpack.nightshift.settings.apps.slackConnectChannels',
  { defaultMessage: 'Connect channels' }
);

const labels = {
  searchChannels: i18n.translate('xpack.nightshift.settings.apps.slackChannelsSearch', {
    defaultMessage: 'Search channels',
  }),
};

interface SlackConnectionBindingsProps {
  canEdit: boolean;
  onOpenConnect: () => void;
}

export function SlackConnectionBindings({ canEdit, onOpenConnect }: SlackConnectionBindingsProps) {
  const { bindings, isLoading, isError } = useAllRelayAppBindings();

  const errorCallout = (
    <KbnDangerCallout
      announceOnMount
      size="s"
      data-test-subj="streamsSlackAppBindingsError"
      title={i18n.translate('xpack.nightshift.settings.apps.listBindingsError', {
        defaultMessage: 'Failed to load connected Slack channels',
      })}
    />
  );

  // A failed refetch keeps the cached rows, so the table and its selection stay.
  if (isError && bindings.length === 0) {
    return errorCallout;
  }

  if (!isLoading && bindings.length === 0) {
    return (
      <EuiEmptyPrompt
        iconType="users"
        paddingSize="m"
        titleSize="xs"
        title={
          <h4>
            {i18n.translate('xpack.nightshift.settings.apps.slackNoChannelsTitle', {
              defaultMessage: 'Connect Slack channels to this project',
            })}
          </h4>
        }
        body={
          <p data-test-subj="streamsSlackAppNoChannels">
            {i18n.translate('xpack.nightshift.settings.apps.slackNoChannelsBody', {
              defaultMessage:
                '@Elastic answers only in channels connected to this project. Invite @Elastic to a channel in Slack, then connect it here.',
            })}
          </p>
        }
        actions={
          <EuiButton
            size="s"
            iconType="plus"
            isDisabled={!canEdit}
            onClick={onOpenConnect}
            data-test-subj="streamsSlackAppOpenConnectChannelButton"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_CONNECT_SLACK_CHANNEL,
              element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
            })}
          >
            {connectChannelsLabel}
          </EuiButton>
        }
      />
    );
  }

  return (
    <>
      {isError && (
        <>
          {errorCallout}
          <EuiSpacer size="s" />
        </>
      )}
      <ChannelsTable bindings={bindings} isLoading={isLoading} canEdit={canEdit} />
    </>
  );
}

const matchesQuery = ({ displayName, channel }: SlackChannelBinding, query: string): boolean =>
  `${displayName ?? ''} ${channel ?? ''}`.toLowerCase().includes(query);

interface ChannelsTableProps {
  bindings: SlackChannelBinding[];
  isLoading: boolean;
  canEdit: boolean;
}

function ChannelsTable({ bindings, isLoading, canEdit }: ChannelsTableProps) {
  const [search, setSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<SlackChannelBinding[]>([]);
  const [isBulkConfirmOpen, setIsBulkConfirmOpen] = useState(false);
  const { unbindAll, isLoading: isBulkUnbinding } = useUnbindChannels();

  const query = search.trim().replace(/^#/, '').toLowerCase();
  const filtered = useMemo(
    () => (query ? bindings.filter((binding) => matchesQuery(binding, query)) : bindings),
    [bindings, query]
  );
  // EUI writes the row id into the checkbox's id and data-test-subj, and Kibana's click
  // telemetry collects every attribute, so rows get an opaque key instead of the channel ID.
  // EUI also keys rows by it, so a channel keeps its key across refreshes.
  const rowKeys = useRef(new Map<string | undefined, string>());
  const rowKey = (channel?: string): string => {
    const key = rowKeys.current.get(channel) ?? `row-${rowKeys.current.size}`;
    rowKeys.current.set(channel, key);
    return key;
  };
  // A channel disconnected elsewhere drops out of the selection.
  const selection = useMemo(
    () => selected.filter(({ channel }) => bindings.some((binding) => binding.channel === channel)),
    [bindings, selected]
  );

  const lastPageIndex = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const currentPageIndex = Math.min(pageIndex, lastPageIndex);
  const pageItems = filtered.slice(
    currentPageIndex * PAGE_SIZE,
    (currentPageIndex + 1) * PAGE_SIZE
  );
  const isPaged = bindings.length > PAGE_SIZE;

  // Keep the tallest height seen while paged, so a short page or search result doesn't make the
  // settings page jump.
  const tableRef = useRef<HTMLDivElement>(null);
  const [minHeight, setMinHeight] = useState<number>();
  useLayoutEffect(() => {
    if (!isPaged) {
      setMinHeight(undefined);
      return;
    }
    const height = tableRef.current?.offsetHeight ?? 0;
    setMinHeight((previous) => Math.max(previous ?? 0, height));
  }, [isPaged, pageItems.length]);

  const columns: Array<EuiBasicTableColumn<SlackChannelBinding>> = [
    {
      field: 'channel',
      name: i18n.translate('xpack.nightshift.settings.apps.slackTableChannel', {
        defaultMessage: 'Channel',
      }),
      render: (_: unknown, binding: SlackChannelBinding) => <ChannelCell binding={binding} />,
    },
    {
      field: 'actions',
      name: i18n.translate('xpack.nightshift.settings.apps.slackTableActions', {
        defaultMessage: 'Actions',
      }),
      align: 'right',
      width: '80px',
      render: (_: unknown, binding: SlackChannelBinding) => (
        <BindingActionCell binding={binding} canEdit={canEdit} />
      ),
    },
  ];

  const onBulkDisconnect = () => {
    const channelIds = selection.flatMap(({ channel }) => (channel != null ? [channel] : []));
    void unbindAll(channelIds)
      .then((failed) =>
        setSelected(selection.filter(({ channel }) => channel != null && failed.includes(channel)))
      )
      .catch(() => undefined)
      .finally(() => setIsBulkConfirmOpen(false));
  };

  const hasSearch = bindings.length > SEARCH_THRESHOLD || search !== '';
  const hasSelection = selection.length > 0;

  // The search field stays next to the bulk bar, so an active filter is never hidden.
  const toolbar = (hasSearch || hasSelection) && (
    <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
      {hasSearch && (
        <EuiFlexItem>
          <EuiFieldSearch
            fullWidth
            compressed
            incremental
            isClearable
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPageIndex(0);
              setSelected([]);
            }}
            placeholder={labels.searchChannels}
            aria-label={labels.searchChannels}
            append={
              query
                ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsSearchCount', {
                    defaultMessage: '{shown} of {total}',
                    values: { shown: filtered.length, total: bindings.length },
                  })
                : undefined
            }
            data-test-subj="streamsSlackAppChannelsSearch"
          />
        </EuiFlexItem>
      )}
      {hasSelection && (
        <EuiFlexItem grow={false}>
          <BulkBar
            count={selection.length}
            isDisabled={!canEdit || isBulkUnbinding}
            onDisconnect={() => setIsBulkConfirmOpen(true)}
            onClear={() => setSelected([])}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );

  const tableSelection: EuiTableSelectionType<SlackChannelBinding> = {
    selectable: () => canEdit,
    selectableMessage: (selectable, binding) => {
      if (!selectable) return '';
      return binding.displayName != null
        ? i18n.translate('xpack.nightshift.settings.apps.slackSelectChannel', {
            defaultMessage: 'Select {channel}',
            values: { channel: formatChannelLabel(binding) },
          })
        : i18n.translate('xpack.nightshift.settings.apps.slackSelectUnnamedChannel', {
            defaultMessage: 'Select channel',
          });
    },
    onSelectionChange: setSelected,
    selected: selection,
  };
  const tableProps = {
    css: { width: '100%' },
    items: pageItems,
    itemId: (binding: SlackChannelBinding) => rowKey(binding.channel),
    columns,
    loading: isLoading,
    tableLayout: 'auto' as const,
    selection: tableSelection,
  };
  const tableCaption = i18n.translate('xpack.nightshift.settings.apps.slackChannelsTableCaption', {
    defaultMessage: 'Slack channels bound to this deployment',
  });

  return (
    <>
      {toolbar && (
        <>
          {toolbar}
          <EuiSpacer size="s" />
        </>
      )}
      <div ref={tableRef} css={minHeight ? { minHeight } : undefined}>
        {filtered.length > PAGE_SIZE ? (
          <EuiBasicTable
            {...tableProps}
            tableCaption={tableCaption}
            pagination={{
              pageIndex: currentPageIndex,
              pageSize: PAGE_SIZE,
              totalItemCount: filtered.length,
              showPerPageOptions: false,
            }}
            onChange={({ page }: CriteriaWithPagination<SlackChannelBinding>) => {
              if (page.index === currentPageIndex) return;
              // EUI keeps only the current page's rows selected.
              setSelected([]);
              setPageIndex(page.index);
            }}
          />
        ) : (
          <EuiBasicTable {...tableProps} tableCaption={tableCaption} />
        )}
      </div>
      {isBulkConfirmOpen && (
        <BulkDisconnectModal
          channels={selection}
          isLoading={isBulkUnbinding}
          onCancel={() => setIsBulkConfirmOpen(false)}
          onConfirm={onBulkDisconnect}
        />
      )}
    </>
  );
}

interface BulkBarProps {
  count: number;
  isDisabled: boolean;
  onDisconnect: () => void;
  onClear: () => void;
}

function BulkBar({ count, isDisabled, onDisconnect, onClear }: BulkBarProps) {
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj="streamsSlackAppChannelsBulkBar"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <strong>
            {i18n.translate('xpack.nightshift.settings.apps.slackChannelsSelected', {
              defaultMessage: '{count} selected',
              values: { count },
            })}
          </strong>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          color="danger"
          iconType="linkSlash"
          isDisabled={isDisabled}
          onClick={onDisconnect}
          data-test-subj="streamsSlackAppBulkDisconnectButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.OPEN_DISCONNECT_SLACK_CHANNELS,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.slackBulkDisconnect', {
            defaultMessage: 'Disconnect',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          onClick={onClear}
          data-test-subj="streamsSlackAppClearSelectionButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CLEAR_SLACK_CHANNEL_SELECTION,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.slackClearSelection', {
            defaultMessage: 'Clear selection',
          })}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

interface BulkDisconnectModalProps {
  channels: SlackChannelBinding[];
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function BulkDisconnectModal({
  channels,
  isLoading,
  onCancel,
  onConfirm,
}: BulkDisconnectModalProps) {
  const refs = channels.flatMap(({ channel, displayName }) =>
    channel != null ? [{ id: channel, displayName }] : []
  );

  return (
    <ConfirmModal
      title={i18n.translate('xpack.nightshift.settings.apps.slackBulkDisconnectTitle', {
        defaultMessage: 'Disconnect {count, plural, one {# channel} other {# channels}}?',
        values: { count: channels.length },
      })}
      onCancel={onCancel}
      onConfirm={onConfirm}
      cancelButtonText={i18n.translate('xpack.nightshift.settings.apps.slackBulkDisconnectCancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate(
        'xpack.nightshift.settings.apps.slackBulkDisconnectConfirm',
        {
          defaultMessage: 'Disconnect {count, plural, one {channel} other {channels}}',
          values: { count: channels.length },
        }
      )}
      confirmEbt={{
        action: NIGHTSHIFT_EBT_ACTIONS.DISCONNECT_SLACK_CHANNELS,
        element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
      }}
      cancelEbt={{
        action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_DISCONNECT_SLACK_CHANNELS,
        element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
      }}
      buttonColor="danger"
      isLoading={isLoading}
      data-test-subj="streamsSlackAppBulkDisconnectModal"
    >
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.nightshift.settings.apps.slackBulkDisconnectBody', {
            defaultMessage:
              "@Elastic stops answering in these channels for this project. It stays in them until someone removes it in Slack, and replies that the channel isn't connected when it's @mentioned.",
          })}
        </p>
        <ul data-test-subj="streamsSlackAppBulkDisconnectList">
          {channels.map((binding) => (
            <li key={binding.channel}>
              <ChannelLabel
                label={formatChannelLabel(binding)}
                channelId={binding.channel}
                isPrivate={isPrivateChannel(binding)}
              />
            </li>
          ))}
        </ul>
      </EuiText>
      <ChannelAffectedAutomationsWarning channels={refs} />
    </ConfirmModal>
  );
}

/** A private channel's name is withheld by the Relay, so it is shown by id. */
const isPrivateChannel = ({ visibility, displayName }: SlackChannelBinding): boolean =>
  visibility === 'private' && displayName == null;

function ChannelCell({ binding }: { binding: SlackChannelBinding }) {
  const { channel } = binding;
  const isPrivate = isPrivateChannel(binding);
  const copyLabel = i18n.translate('xpack.nightshift.settings.apps.slackCopyChannelId', {
    defaultMessage: 'Copy channel ID',
  });

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <ChannelLabel
            label={formatChannelLabel(binding)}
            channelId={channel}
            isPrivate={isPrivate}
          />
        </EuiText>
      </EuiFlexItem>
      {channel != null && binding.displayName != null && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <EuiCode transparentBackground>{channel}</EuiCode>
          </EuiText>
        </EuiFlexItem>
      )}
      {channel != null && (
        <EuiFlexItem grow={false}>
          <EuiCopy textToCopy={channel}>
            {(copy) => (
              <EuiToolTip content={copyLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="copy"
                  size="xs"
                  color="text"
                  onClick={copy}
                  aria-label={copyLabel}
                  data-test-subj="streamsSlackAppCopyChannelId"
                />
              </EuiToolTip>
            )}
          </EuiCopy>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}

interface BindingActionCellProps {
  binding: SlackChannelBinding;
  canEdit: boolean;
}

function BindingActionCell({ binding, canEdit }: BindingActionCellProps) {
  const { unbind, isLoading: isUnbinding } = useUnbindChannel();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const channelName = formatChannelLabel(binding);
  const isPrivate = isPrivateChannel(binding);
  const disconnectLabel = i18n.translate('xpack.nightshift.settings.apps.slackDisconnectChannel', {
    defaultMessage: 'Disconnect channel',
  });

  return (
    <>
      <EuiToolTip content={disconnectLabel} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="linkSlash"
          color="danger"
          isDisabled={!canEdit || isUnbinding}
          onClick={() => setConfirmOpen(true)}
          aria-label={disconnectLabel}
          data-test-subj="streamsSlackAppUnbindChannelButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.OPEN_DISCONNECT_SLACK_CHANNEL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        />
      </EuiToolTip>
      {confirmOpen && (
        <ConfirmModal
          title={
            isPrivate
              ? i18n.translate('xpack.nightshift.settings.apps.slackUnbindPrivateConfirmTitle', {
                  defaultMessage: 'Disconnect private channel?',
                })
              : i18n.translate('xpack.nightshift.settings.apps.slackUnbindConfirmTitle', {
                  defaultMessage: 'Disconnect {channel}?',
                  values: { channel: channelName },
                })
          }
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            if (binding.channel != null) {
              unbind(binding.channel)
                // Failure is surfaced via a toast in useUnbindChannel; swallow here so the
                // modal still closes without an unhandled rejection.
                .catch(() => undefined)
                .finally(() => setConfirmOpen(false));
            } else {
              setConfirmOpen(false);
            }
          }}
          cancelButtonText={i18n.translate(
            'xpack.nightshift.settings.apps.slackUnbindConfirmCancel',
            { defaultMessage: 'Cancel' }
          )}
          confirmButtonText={disconnectLabel}
          confirmEbt={{
            action: NIGHTSHIFT_EBT_ACTIONS.DISCONNECT_SLACK_CHANNEL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          }}
          cancelEbt={{
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_DISCONNECT_SLACK_CHANNEL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          }}
          buttonColor="danger"
          data-test-subj="streamsSlackAppUnbindConfirmModal"
        >
          <EuiText size="s">
            {i18n.translate('xpack.nightshift.settings.apps.slackUnbindConfirmChannelBody', {
              defaultMessage:
                "@Elastic stops answering in {channel} for this project. It stays in the channel until someone removes it in Slack, and replies that the channel isn't connected when it's @mentioned.",
              values: {
                channel: isPrivate
                  ? i18n.translate('xpack.nightshift.settings.apps.slackUnbindThisChannel', {
                      defaultMessage: 'this channel',
                    })
                  : channelName,
              },
            })}
          </EuiText>
          {binding.channel != null && (
            <ChannelAffectedAutomationsWarning
              channels={[{ id: binding.channel, displayName: binding.displayName }]}
            />
          )}
        </ConfirmModal>
      )}
    </>
  );
}
