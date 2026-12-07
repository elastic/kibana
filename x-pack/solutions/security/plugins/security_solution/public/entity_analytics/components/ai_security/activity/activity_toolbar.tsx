/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSelect,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ActivityScope, ActivitySort } from './activity_scope';
import { hasScope } from './activity_scope';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.activityToolbar';
const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
  i18n.translate(`${ID}.${id}`, { defaultMessage, values });

export const ACTIVITY_TOOLBAR_TEST_ID = 'aiSecurityActivityToolbar';

const ALL_MACHINES = '';

export interface MachineOption {
  readonly value: string;
  readonly label: string;
}

/**
 * The Activity list's controls: a machine, only the sessions with an alert or finding, and the sort. What is
 * narrowing the list shows beneath them, each part with its own way to remove it.
 */
export const ActivityToolbar = ({
  scope,
  sort,
  machines,
  assetLabel,
  shown,
  total,
  onScope,
  onSort,
}: {
  scope: ActivityScope;
  sort: ActivitySort;
  machines: readonly MachineOption[];
  /** The name of the asset the list is scoped to, when it is. */
  assetLabel?: string;
  shown: number;
  total: number;
  onScope: (next: ActivityScope) => void;
  onSort: (next: ActivitySort) => void;
}) => {
  const machine = scope.hostId ?? scope.hostName ?? ALL_MACHINES;
  const machineLabel =
    machines.find(({ value }) => value === machine)?.label ?? scope.hostName ?? scope.hostId;
  const chips: Array<{ id: string; label: string; remove: () => void }> = [
    ...(scope.assetKey
      ? [
          {
            id: 'asset',
            label: assetLabel ?? scope.assetKey,
            remove: () => onScope({ ...scope, assetKey: undefined }),
          },
        ]
      : []),
    ...(machineLabel && (scope.hostId || scope.hostName)
      ? [
          {
            id: 'machine',
            label: t('chip.machine', 'Machine: {machine}', { machine: machineLabel }),
            remove: () => onScope({ ...scope, hostId: undefined, hostName: undefined }),
          },
        ]
      : []),
    ...(scope.withEvidence
      ? [
          {
            id: 'evidence',
            label: t('chip.evidence', 'With an alert or finding'),
            remove: () => onScope({ ...scope, withEvidence: undefined }),
          },
        ]
      : []),
    ...(scope.sessionIds?.length
      ? [
          {
            id: 'sessions',
            label: t('chip.sessions', 'Behind the leads ({count})', {
              count: scope.sessionIds.length,
            }),
            remove: () => onScope({ ...scope, sessionIds: undefined }),
          },
        ]
      : []),
  ];
  return (
    <div data-test-subj={ACTIVITY_TOOLBAR_TEST_ID}>
      <EuiFlexGroup gutterSize="m" alignItems="flexEnd" wrap responsive={false}>
        <EuiFlexItem grow={false} css={{ minWidth: 220 }}>
          <EuiFormRow label={t('machine', 'Machine')} display="rowCompressed">
            <EuiSelect
              compressed
              fullWidth
              value={machine}
              options={[
                { value: ALL_MACHINES, text: t('allMachines', 'All machines') },
                ...machines.map(({ value, label }) => ({ value, text: label })),
              ]}
              onChange={({ target }) =>
                onScope({
                  ...scope,
                  hostId: target.value || undefined,
                  hostName: undefined,
                })
              }
              aria-label={t('machine', 'Machine')}
              data-test-subj="aiSecurityActivityMachine"
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFormRow display="rowCompressed" hasEmptyLabelSpace>
            <EuiSwitch
              compressed
              label={t('evidence', 'Has alert or finding')}
              checked={!!scope.withEvidence}
              onChange={({ target }) =>
                onScope({ ...scope, withEvidence: target.checked || undefined })
              }
              data-test-subj="aiSecurityActivityEvidence"
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFormRow label={t('sort', 'Sort by')} display="rowCompressed">
            <EuiButtonGroup
              isDisabled={false}
              buttonSize="compressed"
              legend={t('sort', 'Sort by')}
              options={[
                { id: 'started', label: t('sort.started', 'Started') },
                { id: 'severity', label: t('sort.severity', 'Highest severity') },
              ]}
              idSelected={sort}
              onChange={(id) => onSort(id as ActivitySort)}
              data-test-subj="aiSecurityActivitySort"
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      {hasScope(scope) && (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          wrap
          responsive={false}
          css={{ marginTop: 8 }}
          data-test-subj="aiSecurityActivityScope"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" data-test-subj="aiSecurityActivityShown">
              {t('shown', 'Showing {shown} of {total} sessions', { shown, total })}
            </EuiText>
          </EuiFlexItem>
          {chips.map(({ id, label, remove }) => (
            <EuiFlexItem grow={false} key={id}>
              <EuiBadge
                color="hollow"
                iconType="cross"
                iconSide="right"
                iconOnClick={remove}
                iconOnClickAriaLabel={t('remove', 'Remove {label}', { label })}
                data-test-subj={`aiSecurityActivityChip-${id}`}
              >
                {label}
              </EuiBadge>
            </EuiFlexItem>
          ))}
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              onClick={() => onScope({})}
              data-test-subj="aiSecurityClearGroupFilter"
            >
              {t('clear', 'Clear all')}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </div>
  );
};
