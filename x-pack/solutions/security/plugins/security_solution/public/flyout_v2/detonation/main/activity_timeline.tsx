/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import {
  ACTIVITY_ROWS,
  NETWORK_ROWS,
  SURICATA_MATCHES,
  YARA_MATCHES,
} from '../report_data';
import * as i18n from '../translations';

type EventKind = 'network' | 'file' | 'process' | 'registry' | 'detection';
type Level = 'danger' | 'high' | 'medium' | 'low';

interface TimelineEvent {
  id: string;
  /** Time of the day (UTC) the event happened during the detonation. */
  time: string;
  kind: EventKind;
  title: string;
  /** Main detail: the path, host or rule. */
  detail: string;
  /** Secondary detail shown after the main one. */
  extra?: string;
  level: Level;
  badge: string;
  badgeColor: string;
}

const LEVEL_COLOR: Record<Level, string> = {
  danger: '#d76d55',
  high: '#da8b45',
  medium: '#d1c066',
  low: '#6db19a',
};

const activity = (id: string) => ACTIVITY_ROWS.find((row) => row.id === id)!;
const network = (id: string) => NETWORK_ROWS.find((row) => row.id === id)!;

const ACTION_LEVEL: Record<string, Level> = {
  Dropped: 'danger',
  Written: 'medium',
  Modified: 'medium',
  Created: 'low',
  Deleted: 'low',
  Started: 'low',
};
const ACTION_BADGE: Record<string, string> = {
  Dropped: 'danger',
  Written: 'warning',
  Modified: 'warning',
  Created: 'default',
  Deleted: 'default',
  Started: 'default',
};
const KIND_TITLE: Record<'files' | 'processes' | 'registry', [EventKind, string]> = {
  files: ['file', 'File'],
  processes: ['process', 'Process'],
  registry: ['registry', 'Registry'],
};

const fromActivity = (id: string, time: string): TimelineEvent => {
  const row = activity(id);
  const [kind, label] = KIND_TITLE[row.kind];
  return {
    id,
    time,
    kind,
    title: `${label} ${row.action.toLowerCase()}`,
    detail: row.path,
    level: ACTION_LEVEL[row.action],
    badge: row.action,
    badgeColor: ACTION_BADGE[row.action],
  };
};

const fromNetwork = (id: string, time: string): TimelineEvent => {
  const row = network(id);
  return {
    id,
    time,
    kind: 'network',
    title: 'Network connection',
    detail: row.host,
    extra: `${row.detail} · port ${row.port}`,
    level: row.flag === 'C2' ? 'danger' : row.flag === 'Recon' ? 'medium' : 'low',
    badge: row.flag,
    badgeColor: row.flag === 'C2' ? 'danger' : row.flag === 'Recon' ? 'warning' : 'default',
  };
};

/** Everything the sandbox saw while the file ran, in order (fake times). */
const EVENTS: TimelineEvent[] = [
  fromActivity('a3', '09:41:05'),
  fromActivity('p2', '09:41:09'),
  fromActivity('a5', '09:41:14'),
  fromActivity('a2', '09:41:21'),
  fromActivity('a1', '09:41:26'),
  fromActivity('p1', '09:41:31'),
  fromActivity('r1', '09:41:38'),
  fromActivity('p3', '09:41:44'),
  {
    id: YARA_MATCHES[1].id,
    time: '09:41:52',
    kind: 'detection',
    title: 'YARA match',
    detail: YARA_MATCHES[1].rule,
    extra: YARA_MATCHES[1].detail,
    level: 'medium',
    badge: 'Med',
    badgeColor: 'warning',
  },
  fromNetwork('n3', '09:42:03'),
  fromNetwork('n5', '09:42:10'),
  fromNetwork('n4', '09:42:15'),
  fromNetwork('n2', '09:42:22'),
  fromNetwork('n1', '09:42:31'),
  {
    id: SURICATA_MATCHES[0].id,
    time: '09:42:33',
    kind: 'detection',
    title: 'Suricata match',
    detail: SURICATA_MATCHES[0].name,
    extra: `${SURICATA_MATCHES[0].sid} · ${SURICATA_MATCHES[0].target}`,
    level: 'danger',
    badge: 'High',
    badgeColor: 'danger',
  },
  fromActivity('a4', '09:42:50'),
  fromActivity('r2', '09:43:05'),
  fromActivity('r3', '09:43:12'),
  fromActivity('p4', '09:43:30'),
  fromActivity('a6', '09:43:48'),
  {
    id: YARA_MATCHES[0].id,
    time: '09:44:10',
    kind: 'detection',
    title: 'YARA match',
    detail: YARA_MATCHES[0].rule,
    extra: YARA_MATCHES[0].detail,
    level: 'danger',
    badge: 'High',
    badgeColor: 'danger',
  },
];

const KindIcon = ({ kind }: { kind: EventKind }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    css={{ flexShrink: 0 }}
  >
    {kind === 'network' && (
      <>
        <circle cx="8" cy="8" r="6" />
        <path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" />
      </>
    )}
    {kind === 'file' && <path d="M4 1.5h5l3 3v10H4zM9 1.5v3h3" />}
    {kind === 'process' && (
      <>
        <rect x="2" y="3" width="12" height="10" rx="1.5" />
        <path d="M6 6.5 9.5 8 6 9.5z" />
      </>
    )}
    {kind === 'registry' && (
      <>
        <rect x="2" y="2" width="5" height="5" />
        <rect x="9" y="2" width="5" height="5" />
        <rect x="2" y="9" width="5" height="5" />
        <rect x="9" y="9" width="5" height="5" />
      </>
    )}
    {kind === 'detection' && (
      <>
        <path d="M8 1.5 14.5 13H1.5z" />
        <path d="M8 6v3.5" />
        <circle cx="8" cy="11.2" r="0.3" fill="currentColor" />
      </>
    )}
  </svg>
);

const TIME_COLUMN = 76;
const LINE_COLUMN = 28;

/**
 * Chronological timeline of everything the sandbox saw while the file ran: network connections,
 * file, process and registry activity and the detections, grouped by day. Laid out like the
 * timeline of an attack: time, marker on a vertical line, title, detail and a badge on the right.
 */
export const ActivityTimeline = memo(() => {
  const { euiTheme } = useEuiTheme();
  const [oldestFirst, setOldestFirst] = useState(true);
  const events = useMemo(() => (oldestFirst ? EVENTS : [...EVENTS].reverse()), [oldestFirst]);

  return (
    <div data-test-subj="detonationActivityTimeline">
      <EuiFlexGroup
        alignItems="center"
        gutterSize="m"
        responsive={false}
        css={{ paddingBottom: euiTheme.size.s, borderBottom: `1px solid ${euiTheme.colors.lightShade}` }}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{i18n.TIMELINE_DAY}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {i18n.TIMELINE_SUMMARY(EVENTS.length)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            onClick={() => setOldestFirst((current) => !current)}
            data-test-subj="detonationTimelineSort"
          >
            {oldestFirst ? i18n.OLDEST_FIRST : i18n.NEWEST_FIRST}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <div css={{ position: 'relative' }}>
        <div
          css={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: TIME_COLUMN + LINE_COLUMN / 2,
            width: 1,
            background: euiTheme.colors.lightShade,
          }}
          aria-hidden="true"
        />
        {events.map((event) => (
          <div
            key={event.id}
            css={{ display: 'flex', alignItems: 'flex-start', padding: `${euiTheme.size.s} 0` }}
            data-test-subj={`detonationTimelineEvent-${event.id}`}
          >
            <EuiText
              size="xs"
              color="subdued"
              css={{ width: TIME_COLUMN, flexShrink: 0, fontVariantNumeric: 'tabular-nums', paddingTop: 2 }}
            >
              {event.time}
            </EuiText>
            <div
              css={{ width: LINE_COLUMN, flexShrink: 0, display: 'flex', justifyContent: 'center', paddingTop: 5 }}
            >
              <span
                css={{
                  position: 'relative',
                  width: 10,
                  height: 10,
                  transform: 'rotate(45deg)',
                  background: LEVEL_COLOR[event.level],
                  boxShadow: `0 0 0 3px ${euiTheme.colors.emptyShade}`,
                }}
                aria-hidden="true"
              />
            </div>
            <div css={{ flex: 1, minWidth: 0 }}>
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false} css={{ color: euiTheme.colors.subduedText }}>
                  <KindIcon kind={event.kind} />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <strong>{event.title}</strong>
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiText size="xs" color="subdued" css={{ wordBreak: 'break-all' }}>
                <code css={{ fontSize: 'inherit' }}>{event.detail}</code>
                {event.extra && <span>{` · ${event.extra}`}</span>}
              </EuiText>
            </div>
            <div css={{ flexShrink: 0, paddingLeft: euiTheme.size.s }}>
              <EuiBadge color={event.badgeColor}>{event.badge}</EuiBadge>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});

ActivityTimeline.displayName = 'ActivityTimeline';
