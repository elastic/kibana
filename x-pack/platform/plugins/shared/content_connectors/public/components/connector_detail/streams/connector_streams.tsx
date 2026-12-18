/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';

import { useActions, useValues } from 'kea';

import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiCheckbox,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedDate, FormattedTime } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type {
  ConnectorConfiguration,
  ConnectorSyncJob,
  DiscoveredStream,
  SelectedStream,
  StreamSelectionRow,
  StreamSyncMode,
} from '@kbn/search-connectors';
import {
  DISCOVERY_REQUESTED_AT_FIELD,
  NO_STREAM_SELECTION,
  STREAM_SELECTION_FIELD,
  buildStreamSelection,
  getDiscoveryRefreshState,
  getDiscoveryRequestedAt,
  getRemovedStreams,
  getStreamDisplayName,
  getStreamSelectionRow,
  parseDiscoveredStreams,
  parseStreamSelection,
  serializeStreamSelection,
} from '@kbn/search-connectors';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import { Status } from '../../../../common/types/api';
import { isStreamingEnabled } from '../../../utils/streaming_helpers';
import { ConnectorViewLogic } from '../connector_view_logic';

const SYNC_MODE_LABELS: Record<StreamSyncMode, string> = {
  full: i18n.translate('xpack.contentConnectors.streams.syncMode.full', {
    defaultMessage: 'Full syncs',
  }),
  incremental: i18n.translate('xpack.contentConnectors.streams.syncMode.incremental', {
    defaultMessage: 'Incremental syncs',
  }),
  streaming: i18n.translate('xpack.contentConnectors.streams.syncMode.streaming', {
    defaultMessage: 'Streaming',
  }),
};

interface StreamRow {
  name: string;
  selection: StreamSelectionRow;
  status?: string;
  stream: DiscoveredStream;
}

export interface ConnectorStreamsTableProps {
  configuration: ConnectorConfiguration;
  isSaving: boolean;
  now?: () => number;
  saveConfiguration: (values: Record<string, string>) => void;
  streamingSyncJob: ConnectorSyncJob | null;
}

export const ConnectorStreamsTable: React.FC<ConnectorStreamsTableProps> = ({
  configuration,
  isSaving,
  now = Date.now,
  saveConfiguration,
  streamingSyncJob,
}) => {
  const discovered = useMemo(() => parseDiscoveredStreams(configuration), [configuration]);
  const savedSelection = useMemo(() => parseStreamSelection(configuration), [configuration]);
  const [edits, setEdits] = useState<Record<string, Partial<StreamSelectionRow>>>({});
  const [requestedAt, setRequestedAt] = useState<string | undefined>(undefined);
  const [currentTime, setCurrentTime] = useState(now);
  const [isConfirming, setIsConfirming] = useState(false);

  const catalog = discovered.state === 'ready' ? discovered.catalog : undefined;
  const refreshState = getDiscoveryRefreshState({
    discoveredAt: catalog?.discoveredAt,
    now: currentTime,
    requestedAt: requestedAt ?? getDiscoveryRequestedAt(configuration),
  });

  useEffect(() => {
    if (refreshState !== 'refreshing') {
      return;
    }
    const interval = setInterval(() => setCurrentTime(now()), 1000);
    return () => clearInterval(interval);
  }, [now, refreshState]);

  const saved: SelectedStream[] = useMemo(
    () => (savedSelection.state === 'selected' ? savedSelection.selection : []),
    [savedSelection]
  );
  const rows: StreamRow[] = useMemo(
    () =>
      (catalog?.streams ?? []).map((stream) => ({
        name: stream.name,
        selection: { ...getStreamSelectionRow(stream, saved), ...edits[stream.name] },
        status: streamingSyncJob?.streams?.[stream.name]?.status ?? undefined,
        stream,
      })),
    [catalog, edits, saved, streamingSyncJob]
  );

  const editStream = (name: string, edit: Partial<StreamSelectionRow>) =>
    setEdits((current) => ({ ...current, [name]: { ...current[name], ...edit } }));

  const hasSelection = savedSelection.state === 'selected';
  const editedSelection = buildStreamSelection(rows);
  const editedValue = serializeStreamSelection(editedSelection);
  const savedValue = serializeStreamSelection(
    buildStreamSelection(
      (catalog?.streams ?? []).map((stream) => ({
        name: stream.name,
        selection: getStreamSelectionRow(stream, saved),
      }))
    )
  );
  const hasChanges = hasSelection ? editedValue !== savedValue : editedSelection.length > 0;
  const removedStreams = getRemovedStreams(
    hasSelection ? saved : undefined,
    editedSelection,
    catalog?.streams ?? []
  );
  const selectsStreaming = rows.some(
    ({ name, selection }) =>
      selection.selected &&
      selection.syncMode === 'streaming' &&
      !saved.some((stream) => stream.name === name && stream.sync_mode === 'streaming')
  );
  const save = () => {
    saveConfiguration({ [STREAM_SELECTION_FIELD]: editedValue });
    setEdits({});
    setIsConfirming(false);
  };
  const missingCursor = rows.some(
    ({ selection }) =>
      selection.selected && selection.syncMode === 'incremental' && !selection.cursorField
  );

  const columns: Array<EuiBasicTableColumn<StreamRow>> = [
    {
      name: i18n.translate('xpack.contentConnectors.streams.selectedColumn', {
        defaultMessage: 'Sync',
      }),
      render: ({ name, selection }: StreamRow) => (
        <EuiCheckbox
          id={`connectorStreamSelected-${name}`}
          data-test-subj={`connectorStreamSelected-${name}`}
          aria-label={i18n.translate('xpack.contentConnectors.streams.selectedAriaLabel', {
            defaultMessage: 'Sync {name}',
            values: { name: getStreamDisplayName(name) },
          })}
          checked={selection.selected}
          onChange={(event) => editStream(name, { selected: event.target.checked })}
        />
      ),
      width: '64px',
    },
    {
      name: i18n.translate('xpack.contentConnectors.streams.nameColumn', {
        defaultMessage: 'Stream',
      }),
      render: ({ name, stream }: StreamRow) => (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiText size="s">{getStreamDisplayName(name)}</EuiText>
          </EuiFlexItem>
          {stream.unreadableReason && (
            <EuiFlexItem grow={false}>
              <EuiToolTip content={stream.unreadableReason}>
                <EuiBadge
                  color="warning"
                  tabIndex={0}
                  data-test-subj={`connectorStreamUnreadable-${name}`}
                >
                  {i18n.translate('xpack.contentConnectors.streams.unreadableBadge', {
                    defaultMessage: 'Not found',
                  })}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          )}
          {!stream.supportedSyncModes.includes('streaming') && (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={
                  stream.streamingUnavailableReason ??
                  i18n.translate('xpack.contentConnectors.streams.cannotStreamTooltip', {
                    defaultMessage:
                      'The data source does not offer streaming for this stream. See the documentation of the connector for what streaming needs.',
                  })
                }
              >
                <EuiBadge
                  color="hollow"
                  tabIndex={0}
                  data-test-subj={`connectorStreamCannotStream-${name}`}
                >
                  {i18n.translate('xpack.contentConnectors.streams.cannotStreamBadge', {
                    defaultMessage: 'Cannot stream',
                  })}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      ),
    },
    {
      name: i18n.translate('xpack.contentConnectors.streams.primaryKeyColumn', {
        defaultMessage: 'Primary key',
      }),
      render: ({ stream }: StreamRow) => stream.primaryKey.join(', ') || '--',
    },
    {
      name: i18n.translate('xpack.contentConnectors.streams.syncModeColumn', {
        defaultMessage: 'Kept up to date by',
      }),
      render: ({ name, selection, stream }: StreamRow) => (
        <EuiSelect
          compressed
          data-test-subj={`connectorStreamSyncMode-${name}`}
          aria-label={i18n.translate('xpack.contentConnectors.streams.syncModeAriaLabel', {
            defaultMessage: 'How {name} is kept up to date',
            values: { name: getStreamDisplayName(name) },
          })}
          disabled={!selection.selected}
          options={stream.supportedSyncModes.map((mode) => ({
            text: SYNC_MODE_LABELS[mode],
            value: mode,
          }))}
          value={selection.syncMode}
          onChange={(event) => editStream(name, { syncMode: event.target.value as StreamSyncMode })}
        />
      ),
    },
    {
      name: i18n.translate('xpack.contentConnectors.streams.cursorFieldColumn', {
        defaultMessage: 'Cursor column',
      }),
      render: ({ name, selection, stream }: StreamRow) =>
        selection.selected && selection.syncMode === 'incremental' ? (
          <EuiSelect
            compressed
            hasNoInitialSelection
            data-test-subj={`connectorStreamCursorField-${name}`}
            aria-label={i18n.translate('xpack.contentConnectors.streams.cursorFieldAriaLabel', {
              defaultMessage: 'Cursor column of {name}',
              values: { name: getStreamDisplayName(name) },
            })}
            isInvalid={!selection.cursorField}
            options={(stream.fields.length > 0
              ? stream.fields
              : stream.defaultCursorField
                ? [{ name: stream.defaultCursorField, type: undefined }]
                : []
            ).map((field) => ({
              text: field.type ? `${field.name} (${field.type})` : field.name,
              value: field.name,
            }))}
            value={selection.cursorField ?? ''}
            onChange={(event) => editStream(name, { cursorField: event.target.value })}
          />
        ) : (
          '--'
        ),
    },
    {
      name: i18n.translate('xpack.contentConnectors.streams.statusColumn', {
        defaultMessage: 'Streaming status',
      }),
      render: ({ status }: StreamRow) =>
        status ? <EuiBadge color="hollow">{status}</EuiBadge> : '--',
    },
  ];

  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h2>
              {i18n.translate('xpack.contentConnectors.streams.title', {
                defaultMessage: 'Streams',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s" color="subdued" data-test-subj="connectorStreamsDiscoveredAt">
            {catalog?.discoveredAt ? (
              <>
                {i18n.translate('xpack.contentConnectors.streams.discoveredAtLabel', {
                  defaultMessage: 'Discovered',
                })}{' '}
                <FormattedDate
                  value={new Date(catalog.discoveredAt)}
                  year="numeric"
                  month="short"
                  day="numeric"
                />{' '}
                <FormattedTime value={new Date(catalog.discoveredAt)} />
              </>
            ) : (
              i18n.translate('xpack.contentConnectors.streams.notDiscoveredLabel', {
                defaultMessage: 'Not discovered yet',
              })
            )}
          </EuiText>
        </EuiFlexItem>
        {refreshState === 'refreshing' && (
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="m" data-test-subj="connectorStreamsRefreshing" />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            data-test-subj="connectorStreamsRefreshButton"
            iconType="refresh"
            isDisabled={refreshState === 'refreshing' || isSaving}
            onClick={() => {
              const requested = new Date(now()).toISOString();
              setRequestedAt(requested);
              setCurrentTime(now());
              saveConfiguration({ [DISCOVERY_REQUESTED_AT_FIELD]: requested });
            }}
          >
            {i18n.translate('xpack.contentConnectors.streams.refreshButton', {
              defaultMessage: 'Refresh',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
        {hasSelection && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="connectorStreamsClearSelectionButton"
              isDisabled={isSaving}
              onClick={() => {
                saveConfiguration({ [STREAM_SELECTION_FIELD]: NO_STREAM_SELECTION });
                setEdits({});
              }}
            >
              {i18n.translate('xpack.contentConnectors.streams.clearSelectionButton', {
                defaultMessage: 'Reset to all tables',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            data-test-subj="connectorStreamsResetButton"
            isDisabled={Object.keys(edits).length === 0 || isSaving}
            onClick={() => setEdits({})}
          >
            {i18n.translate('xpack.contentConnectors.streams.resetButton', {
              defaultMessage: 'Discard changes',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            fill
            data-test-subj="connectorStreamsSaveButton"
            isDisabled={!hasChanges || missingCursor}
            isLoading={isSaving}
            onClick={() => (removedStreams.length > 0 ? setIsConfirming(true) : save())}
          >
            {i18n.translate('xpack.contentConnectors.streams.saveButton', {
              defaultMessage: 'Save',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {isConfirming && (
        <EuiConfirmModal
          aria-label={i18n.translate('xpack.contentConnectors.streams.confirmTitle', {
            defaultMessage: 'Save the selection?',
          })}
          data-test-subj="connectorStreamsConfirmModal"
          buttonColor="danger"
          title={i18n.translate('xpack.contentConnectors.streams.confirmTitle', {
            defaultMessage: 'Save the selection?',
          })}
          cancelButtonText={i18n.translate('xpack.contentConnectors.streams.confirmCancelButton', {
            defaultMessage: 'Cancel',
          })}
          confirmButtonText={i18n.translate('xpack.contentConnectors.streams.confirmSaveButton', {
            defaultMessage: 'Save',
          })}
          onCancel={() => setIsConfirming(false)}
          onConfirm={save}
        >
          {i18n.translate('xpack.contentConnectors.streams.confirmBody', {
            defaultMessage:
              'Documents of {count, plural, one {# table} other {# tables}} that {count, plural, one {is} other {are}} not selected will be removed from the index at the next full sync: {names}',
            values: {
              count: removedStreams.length,
              names: removedStreams.slice(0, 10).map(getStreamDisplayName).join(', '),
            },
          })}
        </EuiConfirmModal>
      )}
      {refreshState === 'timed_out' && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            data-test-subj="connectorStreamsRefreshTimedOut"
            title={i18n.translate('xpack.contentConnectors.streams.refreshTimedOutTitle', {
              defaultMessage:
                'The connector has not discovered its streams again within a minute. Check that it is running, then refresh again.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {discovered.state === 'invalid' && (
        <>
          <KbnDangerCallout
            announceOnMount
            size="s"
            data-test-subj="connectorStreamsInvalid"
            title={i18n.translate('xpack.contentConnectors.streams.invalidCatalogTitle', {
              defaultMessage:
                'The streams the connector reported cannot be read. Refresh to discover them again.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {catalog?.error && (
        <>
          <KbnDangerCallout
            announceOnMount
            size="s"
            data-test-subj="connectorStreamsError"
            title={i18n.translate('xpack.contentConnectors.streams.discoveryErrorTitle', {
              defaultMessage: 'The connector reported a problem: {error}',
              values: { error: catalog.error },
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {catalog?.truncated && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            data-test-subj="connectorStreamsTruncated"
            title={i18n.translate('xpack.contentConnectors.streams.truncatedTitle', {
              defaultMessage:
                'The data source has too many streams to list their columns, so only the default cursor column can be chosen.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {savedSelection.state === 'invalid' && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            data-test-subj="connectorStreamsInvalidSelection"
            title={i18n.translate('xpack.contentConnectors.streams.invalidSelectionTitle', {
              defaultMessage:
                'The saved selection cannot be read. Select streams and save to replace it.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {savedSelection.state === 'none' && (
        <>
          <KbnInfoCallout
            announceOnMount={false}
            size="s"
            data-test-subj="connectorStreamsNoSelection"
            title={
              isStreamingEnabled({ configuration })
                ? i18n.translate('xpack.contentConnectors.streams.noSelectionStreamingTitle', {
                    defaultMessage:
                      'No explicit selection: all tables in the Tables setting are synced, and their changes are streamed. Select streams and save to choose per stream.',
                  })
                : i18n.translate('xpack.contentConnectors.streams.noSelectionTitle', {
                    defaultMessage:
                      'No explicit selection: all tables in the Tables setting are synced, and streaming is off. Select streams and save to choose per stream.',
                  })
            }
          />
          <EuiSpacer size="m" />
        </>
      )}
      {missingCursor && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.contentConnectors.streams.missingCursorTitle', {
              defaultMessage: 'Choose a cursor column for every stream with incremental syncs.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {selectsStreaming && (
        <>
          <KbnInfoCallout
            announceOnMount={false}
            size="s"
            data-test-subj="connectorStreamsStreamingNote"
            title={i18n.translate('xpack.contentConnectors.streams.streamingNoteTitle', {
              defaultMessage:
                'The connector runs one full sync before it starts streaming a stream.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiBasicTable
        data-test-subj="connectorStreamsTable"
        columns={columns}
        items={rows}
        itemId="name"
        noItemsMessage={
          discovered.state === 'pending'
            ? i18n.translate('xpack.contentConnectors.streams.pendingMessage', {
                defaultMessage: 'Waiting for the connector to report its streams.',
              })
            : i18n.translate('xpack.contentConnectors.streams.emptyMessage', {
                defaultMessage: 'The connector found no streams.',
              })
        }
        tableCaption={i18n.translate('xpack.contentConnectors.streams.tableCaption', {
          defaultMessage: 'Streams of the data source',
        })}
      />
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.contentConnectors.streams.emptySelectionHint', {
          defaultMessage:
            'Tables without a primary key are not listed. With a selection, a stream that is not selected is not synced, and the next full sync removes its documents from the index.',
        })}
      </EuiText>
    </>
  );
};

export const ConnectorStreams: React.FC = () => {
  const {
    services: { http },
  } = useKibana();
  const { connector, streamingSyncJob, updateConnectorConfigurationStatus } = useValues(
    ConnectorViewLogic({ http })
  );
  const { updateConnectorConfiguration } = useActions(ConnectorViewLogic({ http }));

  if (!connector) {
    return null;
  }

  return (
    <ConnectorStreamsTable
      key={connector.id}
      configuration={connector.configuration}
      isSaving={updateConnectorConfigurationStatus === Status.LOADING}
      saveConfiguration={(configuration) =>
        updateConnectorConfiguration({ configuration, connectorId: connector.id, http })
      }
      streamingSyncJob={streamingSyncJob}
    />
  );
};
