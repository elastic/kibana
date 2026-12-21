/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type ReactNode } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiInMemoryTable,
  EuiProgress,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HostTraceCoverage } from '../../../../common/types/network';
import { useFormatters } from '../../../hooks/use_formatters';

/** The request hosts of an application, with the share of their traces that have backend spans. */
export function HostCoverage({
  hosts,
  help,
  hint,
  note,
  hasDivider = true,
  'data-test-subj': dataTestSubj = 'digitalExperienceHostCoverage',
}: {
  hosts: HostTraceCoverage[];
  /** What the share is a share of, under the title. */
  help: string;
  /** What to check when a host has traces without backend spans. */
  hint?: ReactNode;
  /** Anything else to say about the counts, e.g. that they are cut short. */
  note?: ReactNode;
  /** A rule above the title, where the coverage follows a table in the same panel. */
  hasDivider?: boolean;
  'data-test-subj'?: string;
}) {
  const { formatPercent } = useFormatters();
  if (!hosts.length) return null;
  const rows = hosts.map((row) => ({
    ...row,
    coverage: row.checked ? row.reached / row.checked : null,
  }));
  const title = i18n.translate('xpack.digitalExperience.network.hostCoverageTitle', {
    defaultMessage: 'Traces with backend spans, by request host',
  });
  const columns: Array<EuiBasicTableColumn<(typeof rows)[number]>> = [
    {
      field: 'host',
      name: i18n.translate('xpack.digitalExperience.network.host', {
        defaultMessage: 'Request host',
      }),
      sortable: true,
      render: (host: string) => <span css={{ overflowWrap: 'anywhere' }}>{host}</span>,
    },
    {
      field: 'coverage',
      name: i18n.translate('xpack.digitalExperience.network.coverage', {
        defaultMessage: 'Share with backend spans',
      }),
      sortable: true,
      render: (coverage: number | null) =>
        coverage === null ? (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.digitalExperience.network.unavailable', {
              defaultMessage: 'Unavailable',
            })}
          </EuiText>
        ) : (
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem>
              <div aria-hidden="true">
                <EuiProgress size="s" color="primary" value={coverage} max={1} />
              </div>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{formatPercent(coverage)}</EuiFlexItem>
          </EuiFlexGroup>
        ),
    },
    {
      field: 'reached',
      name: i18n.translate('xpack.digitalExperience.network.reached', {
        defaultMessage: 'With backend spans',
      }),
      sortable: true,
      dataType: 'number',
    },
    {
      field: 'checked',
      name: i18n.translate('xpack.digitalExperience.network.checked', {
        defaultMessage: 'Checked',
      }),
      sortable: true,
      dataType: 'number',
    },
    {
      field: 'unchecked',
      name: i18n.translate('xpack.digitalExperience.network.unchecked', {
        defaultMessage: 'Unchecked',
      }),
      sortable: true,
      dataType: 'number',
    },
  ];
  return (
    <section data-test-subj={dataTestSubj} aria-label={title}>
      {hasDivider && <EuiHorizontalRule margin="m" />}
      <EuiTitle size="xxs">
        <h3>{title}</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        {help}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiInMemoryTable
        pagination={rows.length > 10}
        tableCaption={title}
        items={rows}
        columns={columns}
        compressed
        rowHeader="host"
        scrollableInline
        sorting={{ sort: { field: 'host', direction: 'asc' } }}
      />
      {rows.some((row) => row.unchecked > 0) && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.digitalExperience.network.uncheckedHelp', {
              defaultMessage:
                'Some traces could not be checked. Retry the search or check your access to backend trace data.',
            })}
          </EuiText>
        </>
      )}
      {note && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued">
            {note}
          </EuiText>
        </>
      )}
      {hint && rows.some((row) => row.reached < row.checked) && (
        <>
          <EuiSpacer size="s" />
          {hint}
        </>
      )}
    </section>
  );
}
