/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiLink,
  EuiText,
} from '@elastic/eui';
import type { Criteria, EuiBasicTableColumn, PropertySort } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import type { CrashGroupSeen, MobileCrashGroup } from '../../../../common/types/mobile';
import { DataPanel } from '../../../components/data_panel';
import { MOBILE_CRASHES_EBT_ELEMENTS } from '../../../ebt_constants';
import { useFormatters } from '../../../hooks/use_formatters';
import {
  EVENTS_LABEL,
  LAST_SEEN_LABEL,
  SESSIONS_LABEL,
  UNKNOWN_ERROR_TYPE_LABEL,
  USERS_LABEL,
  newInReleaseLabel,
} from '../../../labels';
import { metricColumnPreset } from '../../../utils/column_presets';
import { CRASH_KIND_LABELS } from './crash_kind_labels';

const FIRST_SEEN_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.table.firstSeen', {
  defaultMessage: 'First seen',
});

const JAVASCRIPT_SOURCE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.table.javascriptSource',
  { defaultMessage: 'JavaScript' }
);

const JAVASCRIPT_SOURCE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.table.javascriptSourceTooltip',
  {
    defaultMessage:
      'A fatal error in the JavaScript code of the app. The crash rate and the crash-free shares do not count it.',
  }
);

const NATIVE_SOURCE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.table.nativeSource',
  { defaultMessage: 'Native' }
);

const NATIVE_SOURCE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.table.nativeSourceTooltip',
  { defaultMessage: 'A crash in the native code of the app.' }
);

const PAGE_SIZE = 10;

/** Wide enough for a release and how long ago, e.g. "4.12.0 · 23 hours ago". */
const SEEN_COLUMN_WIDTH = '13em';

/** Counts and times: a first click puts the most, or the latest, on top. */
const DESCENDING_FIRST: ReadonlySet<string> = new Set([
  'users',
  'events',
  'sessions',
  'firstSeen',
  'lastSeen',
]);

const INITIAL_SORT: PropertySort = { field: 'users', direction: 'desc' };

/** When a group crashed, and on which release: the release, then how long ago. */
function Seen({ seen: { time, release } }: { seen: CrashGroupSeen }) {
  const { formatDate } = useFormatters();
  return (
    <span title={formatDate(time)}>
      {release ? `${release} · ` : ''}
      <FormattedRelative value={new Date(time)} />
    </span>
  );
}

/**
 * A freeze group's first frame, which stays as new freezes arrive, its latest message on hover; a
 * crash group's latest message.
 */
function GroupSubtitle({ message, topFrame }: Pick<MobileCrashGroup, 'message' | 'topFrame'>) {
  const subtitle = topFrame ?? message;
  if (!subtitle) {
    return null;
  }
  return (
    <EuiText
      size="xs"
      color="subdued"
      className="eui-textTruncate"
      title={topFrame && message ? `${topFrame}\n${message}` : subtitle}
      data-test-subj="digitalExperienceMobileCrashGroupSubtitle"
    >
      {subtitle}
    </EuiText>
  );
}

/**
 * A mobile application's crash or freeze groups, the most affected users first, each opening its
 * detail. Groups only the newest release had are marked new in it.
 */
export function MobileCrashGroupsTable({
  crashGroups,
  isLoading,
  onSelect,
  kind = 'crashes',
  showSource = false,
}: {
  crashGroups: MobileCrashGroup[];
  isLoading: boolean;
  onSelect: (fingerprint: string) => void;
  kind?: CrashGroupKind;
  /** Whether each group says if it crashed in JavaScript or native code. */
  showSource?: boolean;
}) {
  const { formatNumber } = useFormatters();
  const labels = CRASH_KIND_LABELS[kind];
  // Kept here, as the table remounts while a refresh loads, which would reset them.
  const [sort, setSort] = useState<PropertySort>(INITIAL_SORT);
  const [pageIndex, setPageIndex] = useState(0);
  const lastPageIndex = Math.max(0, Math.ceil(crashGroups.length / PAGE_SIZE) - 1);
  const onTableChange = ({ sort: nextSort, page }: Criteria<MobileCrashGroup>) => {
    if (nextSort) {
      const field = String(nextSort.field);
      const isNewField = field !== sort.field;
      setSort({
        field,
        direction: isNewField && DESCENDING_FIRST.has(field) ? 'desc' : nextSort.direction,
      });
    }
    if (page) {
      setPageIndex(page.index);
    }
  };

  const columns: Array<EuiBasicTableColumn<MobileCrashGroup>> = [
    {
      field: 'type',
      name: labels.group,
      nameTooltip: { content: labels.groupTooltip },
      render: (
        type: string | null,
        { fingerprint, message, topFrame, newInRelease, isJavascript }: MobileCrashGroup
      ) => (
        <div className="eui-textTruncate">
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            {/* Shrinks to 6em, so a long type ends in an ellipsis before the badge; narrower, the badge wraps under it. */}
            <EuiFlexItem
              grow={false}
              css={{ flex: '1 1 6em', minWidth: 0, maxWidth: 'max-content' }}
            >
              <EuiLink
                className="eui-textTruncate"
                title={type ?? UNKNOWN_ERROR_TYPE_LABEL}
                onClick={() => onSelect(fingerprint)}
                data-test-subj="digitalExperienceMobileCrashGroup"
                {...getEbtProps({
                  action: EBT_CLICK_ACTIONS.VIEW_ERROR,
                  element: MOBILE_CRASHES_EBT_ELEMENTS.CRASH_GROUP,
                })}
              >
                {type ?? UNKNOWN_ERROR_TYPE_LABEL}
              </EuiLink>
            </EuiFlexItem>
            {showSource && (
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color="hollow"
                  title={isJavascript ? JAVASCRIPT_SOURCE_TOOLTIP : NATIVE_SOURCE_TOOLTIP}
                  data-test-subj="digitalExperienceMobileCrashGroupSource"
                >
                  {isJavascript ? JAVASCRIPT_SOURCE_LABEL : NATIVE_SOURCE_LABEL}
                </EuiBadge>
              </EuiFlexItem>
            )}
            {newInRelease && (
              // Kept whole: only cut when the cell is narrower than the badge alone.
              <EuiFlexItem grow={false} css={{ minWidth: 0, maxWidth: '100%' }}>
                <EuiBadge
                  color="warning"
                  title={labels.newInReleaseTooltip}
                  data-test-subj="digitalExperienceMobileCrashGroupNew"
                >
                  {newInReleaseLabel(newInRelease)}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          <GroupSubtitle message={message} topFrame={topFrame} />
        </div>
      ),
    },
    {
      field: 'users',
      name: USERS_LABEL,
      nameTooltip: { content: labels.usersTooltip },
      sortable: true,
      ...metricColumnPreset<MobileCrashGroup>(),
      render: (users: number) => formatNumber(users),
    },
    {
      field: 'events',
      name: EVENTS_LABEL,
      sortable: true,
      ...metricColumnPreset<MobileCrashGroup>(),
      render: (events: number) => formatNumber(events),
    },
    {
      field: 'sessions',
      name: SESSIONS_LABEL,
      sortable: true,
      ...metricColumnPreset<MobileCrashGroup>(),
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'firstSeen',
      name: FIRST_SEEN_LABEL,
      nameTooltip: { content: labels.firstSeenTooltip },
      width: SEEN_COLUMN_WIDTH,
      className: 'eui-textNoWrap',
      sortable: ({ firstSeen }: MobileCrashGroup) => firstSeen.time,
      render: (firstSeen: CrashGroupSeen) => <Seen seen={firstSeen} />,
    },
    {
      field: 'lastSeen',
      name: LAST_SEEN_LABEL,
      width: SEEN_COLUMN_WIDTH,
      className: 'eui-textNoWrap',
      sortable: ({ lastSeen }: MobileCrashGroup) => lastSeen.time,
      render: (lastSeen: CrashGroupSeen) => <Seen seen={lastSeen} />,
    },
  ];

  return (
    <DataPanel
      title={labels.title}
      subtitle={
        crashGroups.length >= ERROR_GROUPS_ROWS ? labels.truncatedSubtitle : labels.subtitle
      }
      isLoading={isLoading}
      isEmpty={crashGroups.length === 0}
      data-test-subj="digitalExperienceMobileCrashGroups"
    >
      <EuiInMemoryTable<MobileCrashGroup>
        tableCaption={labels.title}
        items={crashGroups}
        itemId="fingerprint"
        columns={columns}
        tableLayout="fixed"
        sorting={{ sort }}
        // A second click reverses the order rather than dropping it.
        allowNeutralSort={false}
        pagination={{
          pageIndex: Math.min(pageIndex, lastPageIndex),
          pageSize: PAGE_SIZE,
          showPerPageOptions: false,
        }}
        onTableChange={onTableChange}
      />
    </DataPanel>
  );
}
