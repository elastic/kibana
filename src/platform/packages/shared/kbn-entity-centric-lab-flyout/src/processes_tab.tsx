/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiCode,
  EuiDescriptionList,
  EuiDescriptionListDescription,
  EuiDescriptionListTitle,
  EuiFieldSearch,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type EuiBasicTableColumn,
  type Criteria,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { inferEntityKind } from './kind_templates';
import { useEntityFlyoutServices } from './services_context';
import { useFlyoutTableFont } from './flyout_table_font';

type ProcessState = 'running' | 'sleeping' | 'stopped' | 'idle' | 'dead' | 'zombie' | 'unknown';

interface FakeProcess {
  readonly id: string;
  readonly command: string;
  readonly pid: number;
  readonly user: string;
  readonly state: ProcessState;
  readonly cpu: number;
  readonly memory: number;
  readonly startTime: number;
}

interface ProcessesTabProps {
  readonly entityName: string;
}

const STATE_LABELS: Record<ProcessState, string> = {
  running: 'Running',
  sleeping: 'Sleeping',
  stopped: 'Stopped',
  idle: 'Idle',
  dead: 'Dead',
  zombie: 'Zombie',
  unknown: 'Unknown',
};

const STATE_BADGE_COLOR: Record<ProcessState, string> = {
  running: 'success',
  sleeping: 'default',
  stopped: 'warning',
  idle: 'default',
  dead: 'danger',
  zombie: 'danger',
  unknown: 'hollow',
};

const STATE_ORDER: readonly ProcessState[] = [
  'running',
  'sleeping',
  'stopped',
  'idle',
  'dead',
  'zombie',
  'unknown',
];

/** OS processes typical on a Kubernetes worker (kubelet, CRI, …). */
const NODE_PROCESS_POOL: ReadonlyArray<Omit<FakeProcess, 'startTime' | 'id'>> = [
  {
    command:
      '/usr/bin/kubelet --config=/var/lib/kubelet/config.yaml --kubeconfig=/etc/kubernetes/kubelet.conf',
    pid: 2104,
    user: 'root',
    state: 'running',
    cpu: 4.2,
    memory: 3.6,
  },
  {
    command: '/usr/bin/kube-proxy --config=/var/lib/kube-proxy/config.conf',
    pid: 1988,
    user: 'root',
    state: 'running',
    cpu: 0.6,
    memory: 1.1,
  },
  {
    command: '/usr/bin/containerd',
    pid: 1123,
    user: 'root',
    state: 'running',
    cpu: 2.8,
    memory: 3.2,
  },
  {
    command:
      'containerd-shim -namespace k8s.io -workdir /run/containerd/io.containerd.runtime.v2.task/k8s.io',
    pid: 8842,
    user: 'root',
    state: 'sleeping',
    cpu: 0.2,
    memory: 0.4,
  },
];

const PROCESS_POOL: ReadonlyArray<Omit<FakeProcess, 'startTime' | 'id'>> = [
  {
    command: '/usr/bin/metricbeat -c /etc/metricbeat.yml -d autodiscover -e',
    pid: 1842,
    user: 'root',
    state: 'running',
    cpu: 2.4,
    memory: 1.8,
  },
  {
    command: '/usr/sbin/sshd -D',
    pid: 982,
    user: 'root',
    state: 'sleeping',
    cpu: 0.0,
    memory: 0.3,
  },
  {
    command: '/usr/lib/systemd/systemd-journald',
    pid: 312,
    user: 'root',
    state: 'running',
    cpu: 0.8,
    memory: 2.1,
  },
  {
    command: 'node /opt/app/server.js --port 3000 --env production',
    pid: 4521,
    user: 'app',
    state: 'running',
    cpu: 12.3,
    memory: 8.7,
  },
  {
    command: '/usr/sbin/nginx -g daemon off;',
    pid: 1203,
    user: 'www-data',
    state: 'sleeping',
    cpu: 0.1,
    memory: 0.5,
  },
  {
    command: 'java -Xmx4g -jar /opt/elasticsearch/elasticsearch.jar',
    pid: 2891,
    user: 'elastic',
    state: 'running',
    cpu: 18.7,
    memory: 24.3,
  },
  {
    command: '/usr/bin/dockerd --containerd /run/containerd/containerd.sock',
    pid: 1456,
    user: 'root',
    state: 'running',
    cpu: 3.2,
    memory: 4.1,
  },
  {
    command: 'postgres: writer process',
    pid: 3421,
    user: 'postgres',
    state: 'idle',
    cpu: 0.0,
    memory: 1.2,
  },
  {
    command: '/usr/bin/containerd',
    pid: 1123,
    user: 'root',
    state: 'running',
    cpu: 1.1,
    memory: 2.8,
  },
  {
    command: '/usr/bin/python3 /opt/collector/main.py --config /etc/collector.yml',
    pid: 5678,
    user: 'otel',
    state: 'running',
    cpu: 5.6,
    memory: 3.4,
  },
  {
    command: '/usr/sbin/rsyslogd -n -iNONE',
    pid: 654,
    user: 'syslog',
    state: 'sleeping',
    cpu: 0.0,
    memory: 0.2,
  },
  {
    command: 'redis-server *:6379',
    pid: 7890,
    user: 'redis',
    state: 'running',
    cpu: 1.9,
    memory: 5.2,
  },
  {
    command: '/usr/sbin/chronyd -F 1',
    pid: 421,
    user: 'chrony',
    state: 'sleeping',
    cpu: 0.0,
    memory: 0.1,
  },
  {
    command: '/usr/bin/filebeat -c /etc/filebeat.yml -e --strict.perms=false',
    pid: 2234,
    user: 'root',
    state: 'running',
    cpu: 1.4,
    memory: 1.5,
  },
  {
    command: '/usr/lib/systemd/systemd-resolved',
    pid: 498,
    user: 'systemd-resolve',
    state: 'sleeping',
    cpu: 0.0,
    memory: 0.4,
  },
];

const generateProcesses = (hostName: string): readonly FakeProcess[] => {
  const seed = hostName.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const now = Date.now();
  const isNode = inferEntityKind(hostName) === 'node';
  const pool = isNode ? [...NODE_PROCESS_POOL, ...PROCESS_POOL] : PROCESS_POOL;

  const count = 8 + (seed % 5);
  const result: FakeProcess[] = [];
  for (let idx = 0; idx < count; idx++) {
    const base = pool[(seed + idx) % pool.length];
    const runtimeMs = ((seed * (idx + 1) * 7919) % 86400000) + 60000;
    const pid = base.pid + ((seed * idx) % 100);
    result.push({
      ...base,
      id: `${pid}-${idx}`,
      pid,
      cpu: Math.round((base.cpu + ((seed * idx) % 30) * 0.1) * 100) / 100,
      memory: Math.round((base.memory + ((seed * idx) % 20) * 0.1) * 100) / 100,
      startTime: now - runtimeMs,
    });
  }
  return result.sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));
};

const formatRuntime = (startTime: number, now: number): string => {
  let remaining = now - startTime;
  const hours = Math.floor(remaining / 3600000);
  remaining -= hours * 3600000;
  const minutes = Math.floor(remaining / 60000);
  remaining -= minutes * 60000;
  const seconds = Math.floor(remaining / 1000);

  const hh = hours > 0 ? `${hours}:` : '';
  const mm = minutes < 10 ? `0${minutes}:` : `${minutes}:`;
  const ss = seconds < 10 ? `0${seconds}` : `${seconds}`;
  return `${hh}${mm}${ss}`;
};

const STATE_PANEL_COLOR: Record<string, string> = {
  running: 'var(--euiColorSuccess, #00BFB3)',
  sleeping: 'var(--euiColorMediumShade, #98A2B3)',
  stopped: 'var(--euiColorWarning, #F5A700)',
  idle: 'var(--euiColorMediumShade, #98A2B3)',
  dead: 'var(--euiColorDanger, #BD271E)',
  zombie: 'var(--euiColorDanger, #BD271E)',
  unknown: 'var(--euiColorMediumShade, #98A2B3)',
};

const ProcessSummary = ({ processes }: { readonly processes: readonly FakeProcess[] }) => {
  const counts = useMemo(() => {
    const map: Record<string, number> = { total: processes.length };
    for (const state of STATE_ORDER) {
      map[state] = processes.filter((p) => p.state === state).length;
    }
    return map;
  }, [processes]);

  const items = useMemo(
    () =>
      [
        { key: 'total', label: 'Total processes', value: counts.total },
        ...STATE_ORDER.map((s) => ({ key: s, label: STATE_LABELS[s], value: counts[s] })),
      ].filter((item) => item.value > 0 || item.key === 'total'),
    [counts]
  );

  return (
    <EuiFlexGroup gutterSize="s" responsive={false} wrap>
      {items.map((item) => (
        <EuiFlexItem key={item.key}>
          <EuiPanel hasBorder hasShadow={false} paddingSize="s">
            <EuiText size="xs" color="subdued">
              {item.label}
            </EuiText>
            <EuiTitle size="s">
              <span
                css={
                  item.key !== 'total' && item.value > 0
                    ? css`
                        color: ${STATE_PANEL_COLOR[item.key]};
                      `
                    : undefined
                }
              >
                {item.value}
              </span>
            </EuiTitle>
          </EuiPanel>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

export const ProcessesTab = ({ entityName }: ProcessesTabProps) => {
  const { euiTheme } = useEuiTheme();
  const { density } = useEntityFlyoutServices();
  const { textSize, tableCss } = useFlyoutTableFont();
  const allProcesses = useMemo(() => generateProcesses(entityName), [entityName]);
  const now = useMemo(() => Date.now(), []);
  const [searchText, setSearchText] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [{ pageIndex, pageSize }, setPagination] = useState({ pageIndex: 0, pageSize: 10 });

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchText(e.target.value);
  }, []);

  const filteredProcesses = useMemo(() => {
    if (!searchText.trim()) return allProcesses;
    const lower = searchText.toLowerCase();
    return allProcesses.filter(
      (p) =>
        p.command.toLowerCase().includes(lower) ||
        p.user.toLowerCase().includes(lower) ||
        String(p.pid).includes(lower)
    );
  }, [allProcesses, searchText]);

  const toggleExpand = useCallback((item: FakeProcess) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
  }, []);

  const columns = useMemo<Array<EuiBasicTableColumn<FakeProcess>>>(
    () => [
      {
        width: '28px',
        isExpander: true,
        name: '',
        render: (item: FakeProcess) => (
          <EuiButtonIcon
            iconType={expandedIds.has(item.id) ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => toggleExpand(item)}
            aria-label={expandedIds.has(item.id) ? 'Collapse' : 'Expand'}
            color="text"
          />
        ),
      },
      {
        field: 'state',
        name: i18n.translate('entityCentricLabFlyout.flyout.processes.colState', {
          defaultMessage: 'State',
        }),
        width: '76px',
        render: (state: ProcessState) => (
          <EuiBadge color={STATE_BADGE_COLOR[state]}>{STATE_LABELS[state]}</EuiBadge>
        ),
      },
      {
        field: 'command',
        name: i18n.translate('entityCentricLabFlyout.flyout.processes.colCommand', {
          defaultMessage: 'Command',
        }),
        truncateText: true,
        render: (command: string) => (
          <EuiText size={textSize}>
            <code>{command}</code>
          </EuiText>
        ),
      },
      {
        field: 'startTime',
        name: i18n.translate('entityCentricLabFlyout.flyout.processes.colTime', {
          defaultMessage: 'Time',
        }),
        width: '70px',
        align: 'right' as const,
        render: (startTime: number) => (
          <EuiText
            size={textSize}
            css={css`
              white-space: nowrap;
            `}
          >
            {formatRuntime(startTime, now)}
          </EuiText>
        ),
      },
      {
        field: 'cpu',
        name: i18n.translate('entityCentricLabFlyout.flyout.processes.colCpu', {
          defaultMessage: 'CPU',
        }),
        width: '50px',
        align: 'right' as const,
        render: (cpu: number) => (
          <EuiText
            size={textSize}
            css={css`
              white-space: nowrap;
            `}
          >{`${cpu.toFixed(1)}%`}</EuiText>
        ),
      },
      {
        field: 'memory',
        name: i18n.translate('entityCentricLabFlyout.flyout.processes.colMemory', {
          defaultMessage: 'Mem.',
        }),
        width: '50px',
        align: 'right' as const,
        render: (mem: number) => (
          <EuiText
            size={textSize}
            css={css`
              white-space: nowrap;
            `}
          >{`${mem.toFixed(1)}%`}</EuiText>
        ),
      },
    ],
    [now, expandedIds, toggleExpand, textSize]
  );

  const expandedRowMap = useMemo(() => {
    const map: Record<string, React.ReactNode> = {};
    for (const id of expandedIds) {
      const proc = filteredProcesses.find((p) => p.id === id);
      if (!proc) continue;
      map[id] = (
        <div
          css={css`
            padding: ${euiTheme.size.m};
          `}
        >
          <EuiDescriptionList compressed>
            <EuiFlexGroup gutterSize="s">
              <EuiFlexItem>
                <EuiDescriptionListTitle>
                  {i18n.translate('entityCentricLabFlyout.flyout.processes.expandedCommand', {
                    defaultMessage: 'Command',
                  })}
                </EuiDescriptionListTitle>
                <EuiDescriptionListDescription>
                  <EuiCode transparentBackground>{proc.command}</EuiCode>
                </EuiDescriptionListDescription>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="s" />
            <EuiFlexGrid columns={2} gutterSize="s" responsive={false}>
              <EuiFlexItem>
                <EuiDescriptionListTitle>
                  {i18n.translate('entityCentricLabFlyout.flyout.processes.expandedPid', {
                    defaultMessage: 'PID',
                  })}
                </EuiDescriptionListTitle>
                <EuiDescriptionListDescription>
                  <EuiCode transparentBackground>{proc.pid}</EuiCode>
                </EuiDescriptionListDescription>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiDescriptionListTitle>
                  {i18n.translate('entityCentricLabFlyout.flyout.processes.expandedUser', {
                    defaultMessage: 'User',
                  })}
                </EuiDescriptionListTitle>
                <EuiDescriptionListDescription>
                  <EuiCode transparentBackground>{proc.user}</EuiCode>
                </EuiDescriptionListDescription>
              </EuiFlexItem>
            </EuiFlexGrid>
          </EuiDescriptionList>
        </div>
      );
    }
    return map;
  }, [expandedIds, filteredProcesses, euiTheme.size.m]);

  return (
    <>
      <ProcessSummary processes={allProcesses} />
      <EuiSpacer size="s" />
      <EuiTitle size="xxs">
        <span>
          {i18n.translate('entityCentricLabFlyout.flyout.processes.topTitle', {
            defaultMessage: 'Top {count} processes',
            values: { count: allProcesses.length },
          })}
        </span>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiFieldSearch
        fullWidth
        placeholder={i18n.translate('entityCentricLabFlyout.flyout.processes.searchPlaceholder', {
          defaultMessage: 'Search for processes…',
        })}
        value={searchText}
        isClearable
        onChange={handleSearchChange}
      />
      <EuiSpacer size="s" />
      <div css={tableCss}>
        <EuiBasicTable
          items={
            filteredProcesses.slice(
              pageIndex * pageSize,
              pageIndex * pageSize + pageSize
            ) as FakeProcess[]
          }
          compressed={density === 'compact'}
          itemId="id"
          columns={columns}
          isExpandable
          itemIdToExpandedRowMap={expandedRowMap}
          tableLayout="auto"
          scrollableInline
          pagination={{
            pageIndex,
            pageSize,
            totalItemCount: filteredProcesses.length,
            pageSizeOptions: [10, 25, 50],
          }}
          onChange={({ page }: Criteria<FakeProcess>) => {
            if (page) {
              setPagination({ pageIndex: page.index, pageSize: page.size });
            }
          }}
        />
      </div>
      {filteredProcesses.length === 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued" textAlign="center">
            {i18n.translate('entityCentricLabFlyout.flyout.processes.noResults', {
              defaultMessage: 'No processes found',
            })}
          </EuiText>
        </>
      )}
    </>
  );
};
