/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedDate, FormattedTime } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type {
  Connector,
  ConnectorSyncJob,
  StreamingSyncJobStreamStatus,
} from '@kbn/search-connectors';
import {
  getDeadLetterSettings,
  getStreamingSyncJobStats,
  isSyncCancellable,
  syncStatusToColor,
  syncStatusToText,
} from '@kbn/search-connectors';

import { isStreamingEnabled } from '../../utils/streaming_helpers';

export interface StreamingSyncJobPanelProps {
  connector: Connector;
  onStopStreaming?: (syncJobId: string) => void;
  onViewDeadLetterDocuments?: (dataStream: string) => void;
  syncJob: ConnectorSyncJob | null;
}

interface StreamRow extends StreamingSyncJobStreamStatus {
  name: string;
}

const NO_VALUE = '--';

const dateTime = (value?: string | null) =>
  value ? (
    <>
      <FormattedDate value={new Date(value)} year="numeric" month="short" day="numeric" />{' '}
      <FormattedTime value={new Date(value)} />
    </>
  ) : (
    NO_VALUE
  );

const count = (value?: number | null) => value ?? NO_VALUE;

const streamColumns: Array<EuiBasicTableColumn<StreamRow>> = [
  {
    field: 'name',
    name: i18n.translate('xpack.contentConnectors.streamingSyncJob.streams.nameColumn', {
      defaultMessage: 'Table',
    }),
    render: (name: string, { error }: StreamRow) => (
      <div>
        <EuiText size="s">{name}</EuiText>
        {error && (
          <EuiText size="xs" color="danger">
            {error}
          </EuiText>
        )}
      </div>
    ),
  },
  {
    field: 'status',
    name: i18n.translate('xpack.contentConnectors.streamingSyncJob.streams.statusColumn', {
      defaultMessage: 'Status',
    }),
    render: (status?: string | null) =>
      status ? <EuiBadge color="hollow">{status}</EuiBadge> : NO_VALUE,
  },
  {
    field: 'indexed_document_count',
    name: i18n.translate('xpack.contentConnectors.streamingSyncJob.streams.upsertedColumn', {
      defaultMessage: 'Docs upserted',
    }),
    render: count,
  },
  {
    field: 'deleted_document_count',
    name: i18n.translate('xpack.contentConnectors.streamingSyncJob.streams.deletedColumn', {
      defaultMessage: 'Docs deleted',
    }),
    render: count,
  },
  {
    field: 'rejected_document_count',
    name: i18n.translate('xpack.contentConnectors.streamingSyncJob.streams.rejectedColumn', {
      defaultMessage: 'Docs rejected',
    }),
    render: count,
  },
];

export const StreamingSyncJobPanel: React.FC<StreamingSyncJobPanelProps> = ({
  connector,
  onStopStreaming,
  onViewDeadLetterDocuments,
  syncJob,
}) => {
  const streamingEnabled = isStreamingEnabled(connector);
  const deadLetterDataStream = getDeadLetterSettings(connector)?.dataStream;

  if (!syncJob && !streamingEnabled && !deadLetterDataStream) {
    return null;
  }

  const stats = syncJob ? getStreamingSyncJobStats(syncJob) : {};
  const streams: StreamRow[] = Object.entries(syncJob?.streams ?? {}).flatMap(([name, stream]) =>
    stream && typeof stream === 'object' ? [{ ...stream, name }] : []
  );

  const listItems = syncJob
    ? [
        {
          title: i18n.translate('xpack.contentConnectors.streamingSyncJob.upsertedLabel', {
            defaultMessage: 'Docs upserted',
          }),
          description: count(syncJob.indexed_document_count),
        },
        {
          title: i18n.translate('xpack.contentConnectors.streamingSyncJob.deletedLabel', {
            defaultMessage: 'Docs deleted',
          }),
          description: count(syncJob.deleted_document_count),
        },
        {
          title: i18n.translate('xpack.contentConnectors.streamingSyncJob.lastSeenLabel', {
            defaultMessage: 'Last seen',
          }),
          description: dateTime(syncJob.last_seen),
        },
        {
          title: i18n.translate('xpack.contentConnectors.streamingSyncJob.startedAtLabel', {
            defaultMessage: 'Started',
          }),
          description: dateTime(syncJob.started_at ?? syncJob.created_at),
        },
        ...(stats.lagSeconds !== undefined
          ? [
              {
                title: i18n.translate('xpack.contentConnectors.streamingSyncJob.lagLabel', {
                  defaultMessage: 'Lag',
                }),
                description: i18n.translate('xpack.contentConnectors.streamingSyncJob.lagValue', {
                  defaultMessage: '{seconds, plural, one {# second} other {# seconds}}',
                  values: { seconds: Math.round(stats.lagSeconds) },
                }),
              },
            ]
          : []),
        ...(stats.restartCount !== undefined
          ? [
              {
                title: i18n.translate('xpack.contentConnectors.streamingSyncJob.restartsLabel', {
                  defaultMessage: 'Restarts',
                }),
                description: stats.restartCount,
              },
            ]
          : []),
        ...(stats.rejectedDocumentCount !== undefined
          ? [
              {
                title: i18n.translate('xpack.contentConnectors.streamingSyncJob.rejectedLabel', {
                  defaultMessage: 'Docs rejected',
                }),
                description: stats.rejectedDocumentCount,
              },
            ]
          : []),
        ...(stats.deadLetterCount !== undefined
          ? [
              {
                title: i18n.translate('xpack.contentConnectors.streamingSyncJob.deadLetterLabel', {
                  defaultMessage: 'Dead letter docs',
                }),
                description: stats.deadLetterCount,
              },
            ]
          : []),
      ]
    : [];

  return (
    <>
      <EuiPanel hasBorder hasShadow={false} data-test-subj="streamingSyncJobPanel">
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h3>
                {i18n.translate('xpack.contentConnectors.streamingSyncJob.title', {
                  defaultMessage: 'Streaming',
                })}
              </h3>
            </EuiTitle>
          </EuiFlexItem>
          {syncJob && (
            <EuiFlexItem grow={false}>
              <EuiBadge
                color={syncStatusToColor(syncJob.status)}
                data-test-subj="streamingSyncJobStatus"
              >
                {syncStatusToText(syncJob.status)}
              </EuiBadge>
            </EuiFlexItem>
          )}
          {stats.health && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow" data-test-subj="streamingSyncJobHealth">
                {stats.health}
              </EuiBadge>
            </EuiFlexItem>
          )}
          <EuiFlexItem />
          {syncJob && onStopStreaming && isSyncCancellable(syncJob.status) && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="streamingSyncJobStopButton"
                color="danger"
                iconType="stop"
                size="s"
                onClick={() => onStopStreaming(syncJob.id)}
              >
                {i18n.translate('xpack.contentConnectors.streamingSyncJob.stopButton', {
                  defaultMessage: 'Stop streaming',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
          {deadLetterDataStream && onViewDeadLetterDocuments && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="streamingSyncJobViewDeadLetterButton"
                iconType="discoverApp"
                size="s"
                onClick={() => onViewDeadLetterDocuments(deadLetterDataStream)}
              >
                {i18n.translate('xpack.contentConnectors.streamingSyncJob.viewDeadLetterButton', {
                  defaultMessage: 'View rejected documents',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        {syncJob ? (
          <>
            <EuiDescriptionList
              compressed
              type="responsiveColumn"
              listItems={listItems}
              data-test-subj="streamingSyncJobStats"
            />
            {(syncJob.error || syncJob.dead_letter_error) && (
              <>
                <EuiSpacer size="s" />
                <KbnDangerCallout
                  announceOnMount={false}
                  size="s"
                  title={syncJob.error || syncJob.dead_letter_error}
                  data-test-subj="streamingSyncJobError"
                />
              </>
            )}
            {streams.length > 0 && (
              <>
                <EuiSpacer size="m" />
                <EuiBasicTable
                  data-test-subj="streamingSyncJobStreams"
                  columns={streamColumns}
                  items={streams}
                  tableCaption={i18n.translate(
                    'xpack.contentConnectors.streamingSyncJob.streams.tableCaption',
                    { defaultMessage: 'Streaming status per table' }
                  )}
                />
              </>
            )}
          </>
        ) : (
          <EuiText size="s" color="subdued" data-test-subj="streamingSyncJobEmpty">
            {streamingEnabled
              ? i18n.translate('xpack.contentConnectors.streamingSyncJob.waitingText', {
                  defaultMessage:
                    'Streaming is on. The streaming job appears here after a full sync has completed.',
                })
              : i18n.translate('xpack.contentConnectors.streamingSyncJob.offText', {
                  defaultMessage: 'Streaming is off.',
                })}
          </EuiText>
        )}
        {streamingEnabled && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.contentConnectors.streamingSyncJob.stopHint', {
                defaultMessage:
                  'To stop streaming, turn off "Stream changes (preview)" in the configuration.',
              })}
            </EuiText>
          </>
        )}
      </EuiPanel>
      <EuiSpacer />
    </>
  );
};
