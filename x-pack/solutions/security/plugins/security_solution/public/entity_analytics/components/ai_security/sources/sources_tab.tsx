/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBasicTable,
  EuiHealth,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  SOURCE_CAPABILITIES,
  SOURCE_ORDER,
  type SourceCapabilities,
} from '../../../../../common/entity_analytics/ai_security/sessions/source_capabilities';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { useSessionsRead } from '../hooks/use_session_summaries';
import { useSourceData, type SourceProbe } from '../hooks/use_source_data';
import {
  EVIDENCE_SOURCES,
  useEvidenceSources,
  type EvidenceSourceId,
  type EvidenceSourceProbe,
} from '../hooks/use_evidence_sources';

import { useSourceIntegrationUrl } from '../hooks/use_source_packages';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.sourcesTab';

/** A record this recent makes a source's dot green. */
export const RECENT_SOURCE_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
  i18n.translate(`${ID}.${id}`, { defaultMessage, values });

export const SOURCES_TAB_TEST_ID = 'aiSecuritySources';

const UNIT: Record<SourceCapabilities['unit'], string> = {
  conversation: t('unit.conversation', 'conversations'),
  agent_run: t('unit.agentRun', 'agent runs'),
  mcp_connection: t('unit.mcp', 'MCP connections'),
  endpoint_launch: t('unit.launch', 'launches'),
  audit_event: t('unit.audit', 'audit events, no sessions'),
};

type Status = 'observed' | 'no_data' | 'mock';

type EvidenceRow = Readonly<{
  id: EvidenceSourceId;
  label: string;
  supplies: string;
  probe?: EvidenceSourceProbe;
}>;

const EVIDENCE_LABEL: Record<EvidenceSourceId, string> = {
  aws_cloudtrail: 'AWS CloudTrail',
};
const EVIDENCE_SUPPLIES: Record<EvidenceSourceId, string> = {
  aws_cloudtrail: t(
    'evidence.supplies.cloudtrail',
    'S3 object requests on the bucket a command names, as a candidate by bucket and time'
  ),
};

type SourceRow = Readonly<{
  capabilities: SourceCapabilities;
  status: Status;
  sessions: number;
  /** Records the source's own index holds in the window. For a source with no sessions this is what it sent. */
  records: number;
  lastRecordAt?: string;
  lastWrittenAt?: string;
}>;

/**
 * The dot and the words with it: green for a record in the last RECENT_SOURCE_HOURS hours, amber for mock data and grey
 * for older or none. The words say the same, so colour is never the only signal.
 */
const ObservedStatus = ({
  status,
  lastRecordAt,
  testId,
}: {
  status: Status;
  lastRecordAt?: string;
  testId: string;
}) => {
  const recent =
    !!lastRecordAt && Date.now() - Date.parse(lastRecordAt) <= RECENT_SOURCE_HOURS * HOUR_MS;
  const color = status === 'mock' ? 'warning' : recent ? 'success' : 'subdued';
  const words =
    status === 'mock'
      ? t('status.mock', 'Mock data')
      : !lastRecordAt
        ? t('none', 'No records in 30 days')
        : recent
          ? t('status.recent', 'In the last {hours} hours', { hours: RECENT_SOURCE_HOURS })
          : t('status.older', 'Not in the last {hours} hours', { hours: RECENT_SOURCE_HOURS });
  return (
    <div data-test-subj={testId} data-status={color}>
      <EuiHealth color={color}>
        {lastRecordAt ? (
          <EuiToolTip content={new Date(lastRecordAt).toLocaleString()} display="block">
            <span tabIndex={0}>
              <FormattedRelativePreferenceDate value={lastRecordAt} relativeThresholdInHrs={24} />
            </span>
          </EuiToolTip>
        ) : (
          words
        )}
      </EuiHealth>
      {lastRecordAt && (
        <EuiText size="xs" color="subdued" css={{ marginInlineStart: 16 }}>
          {words}
        </EuiText>
      )}
    </div>
  );
};

/**
 * One row per source: whether it is collecting, the last record it sent, what it supplies and what it
 * cannot. Whether the session list is read from the sources or from stored summaries is said above the table.
 */
export const SourcesTab = () => {
  const integrationUrl = useSourceIntegrationUrl();
  const read = useSessionsRead();
  const probes = useSourceData();
  const evidence = useEvidenceSources();
  const stored = read.data?.mode === 'stored';
  const rows = useMemo((): SourceRow[] => {
    const bySource = read.data?.stats?.bySource ?? {};
    return SOURCE_ORDER.map((source) => {
      const stats = bySource[source];
      const probe = (probes.data as ReadonlyMap<string, SourceProbe> | undefined)?.get(source);
      // What was seen decides the status: a record in the window, from a session or from the source's own index.
      const lastRecordAt = [stats?.lastRecordAt, probe?.latest]
        .filter((at): at is string => !!at)
        .sort()
        .pop();
      const status: Status = stats?.mockOnly
        ? 'mock'
        : lastRecordAt || (stats?.sessions ?? 0) > 0 || (probe?.events ?? 0) > 0
          ? 'observed'
          : 'no_data';
      return {
        capabilities: SOURCE_CAPABILITIES[source],
        status,
        sessions: stats?.sessions ?? 0,
        records: probe?.events ?? 0,
        lastRecordAt,
        lastWrittenAt: stats?.lastWrittenAt,
      };
    });
  }, [read.data, probes.data]);

  const evidenceRows = useMemo(
    (): EvidenceRow[] =>
      EVIDENCE_SOURCES.map((id) => ({
        id,
        label: EVIDENCE_LABEL[id],
        supplies: EVIDENCE_SUPPLIES[id],
        probe: (
          evidence.data as ReadonlyMap<string, EvidenceSourceProbe | undefined> | undefined
        )?.get(id),
      })),
    [evidence.data]
  );
  const evidenceColumns: Array<EuiBasicTableColumn<EvidenceRow>> = [
    {
      name: t('column.source', 'Source'),
      width: '14%',
      render: ({ label }: EvidenceRow) => <strong>{label}</strong>,
    },
    {
      name: t('column.last', 'Last observed'),
      width: '22%',
      render: ({ probe }: EvidenceRow) => (
        <ObservedStatus
          status={probe?.isMock ? 'mock' : probe?.latest ? 'observed' : 'no_data'}
          lastRecordAt={probe?.latest}
          testId="aiSecurityEvidenceStatus"
        />
      ),
    },
    {
      name: t('column.unit', 'In 30 days'),
      width: '12%',
      render: ({ probe }: EvidenceRow) =>
        `${probe?.records ?? 0} ${t('evidence.unit', 'S3 data events')}`,
    },
    {
      name: t('column.supplies', 'Supplies'),
      render: ({ supplies }: EvidenceRow) => supplies,
    },
  ];
  const columns: Array<EuiBasicTableColumn<SourceRow>> = [
    {
      name: t('column.source', 'Source'),
      render: ({ capabilities }: SourceRow) => {
        const href = integrationUrl(capabilities.source);
        return href ? (
          <EuiLink href={href}>
            <strong>{capabilities.label}</strong>
          </EuiLink>
        ) : (
          <strong>{capabilities.label}</strong>
        );
      },
      width: '14%',
    },
    {
      // Only what was recorded is said: when a record last arrived. A quiet source and a broken feed look the same here.
      name: t('column.last', 'Last observed'),
      width: '22%',
      render: ({ status, lastRecordAt }: SourceRow) => (
        <ObservedStatus
          status={status}
          lastRecordAt={lastRecordAt}
          testId="aiSecuritySourceStatus"
        />
      ),
    },
    {
      name: t('column.unit', 'In 30 days'),
      width: '12%',
      render: ({ capabilities, sessions, records }: SourceRow) =>
        `${capabilities.unit === 'audit_event' ? records : sessions} ${UNIT[capabilities.unit]}`,
    },
    {
      name: t('column.supplies', 'Supplies'),
      render: ({ capabilities }: SourceRow) => capabilities.supplies.join(' · '),
    },
    {
      name: t('column.cannot', "Can't supply"),
      render: ({ capabilities }: SourceRow) => capabilities.cannot.join(' · '),
    },
    ...(stored
      ? [
          {
            name: t('column.job', 'Job last wrote'),
            width: '12%',
            render: ({ lastWrittenAt }: SourceRow) =>
              lastWrittenAt ? new Date(lastWrittenAt).toLocaleString() : '-',
          },
        ]
      : []),
  ];
  if (read.isLoading) return <EuiLoadingSpinner size="l" />;
  const writtenAt = rows
    .map(({ lastWrittenAt }) => lastWrittenAt)
    .filter(Boolean)
    .sort()
    .pop();
  return (
    <div data-test-subj={SOURCES_TAB_TEST_ID}>
      <EuiTitle size="xs">
        <h3>{t('title', 'Sources')}</h3>
      </EuiTitle>
      <EuiText size="s" data-test-subj="aiSecuritySourcesMode">
        {stored
          ? i18n.translate(`${ID}.mode.stored`, {
              defaultMessage:
                'The session list is read from stored summaries, which the session job writes. Its last write was {when}.',
              values: { when: writtenAt ? new Date(writtenAt).toLocaleString() : 'never' },
            })
          : t(
              'mode.direct',
              'The session list is read directly from these sources each time it is asked for. Nothing is stored.'
            )}
      </EuiText>
      <EuiText size="xs" color="subdued">
        {t(
          'fixture',
          'A fixture shows the page can hold a shape. It does not show that a provider sends the field.'
        )}
      </EuiText>
      <EuiBasicTable<SourceRow>
        items={rows}
        columns={columns}
        tableCaption={t('title', 'Sources')}
        rowProps={({ capabilities }) => ({
          'data-test-subj': `aiSecuritySource-${capabilities.source}`,
        })}
      />
      <EuiSpacer size="l" />
      <EuiTitle size="xs">
        <h3>{t('evidence.title', 'Evidence for an action')}</h3>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        {t(
          'evidence.note',
          'These add evidence under an action. They add no session, no asset and no row to the inventory.'
        )}
      </EuiText>
      <EuiBasicTable<EvidenceRow>
        items={evidenceRows}
        columns={evidenceColumns}
        tableCaption={t('evidence.title', 'Evidence for an action')}
        rowProps={({ id }) => ({ 'data-test-subj': `aiSecurityEvidenceSource-${id}` })}
      />
    </div>
  );
};
