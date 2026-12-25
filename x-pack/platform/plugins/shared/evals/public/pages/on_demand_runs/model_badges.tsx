/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { onDemandRunsStrings } from './translations';

const EIS_PREFIX = 'eis/';
const MAX_MODELS = 3;
const MAX_SUITES = 4;

/** Model group as shown in a compact list: EIS models without the `eis/` prefix. */
export const toModelLabel = (modelGroup: string): string =>
  modelGroup.startsWith(EIS_PREFIX) ? modelGroup.slice(EIS_PREFIX.length) : modelGroup;

/**
 * Values as badges in a table cell. Up to `maxVisible` show in full; beyond that the first
 * `maxVisible - 1` show and a "+N" badge lists the rest on hover, so a cell stays a few lines.
 */
const BadgeList: React.FC<{
  values: string[];
  maxVisible: number;
  toLabel?: (value: string) => string;
}> = ({ values, maxVisible, toLabel = (value) => value }) => {
  if (values.length === 0) {
    return <>-</>;
  }
  const visibleCount = values.length > maxVisible ? Math.max(maxVisible - 1, 1) : values.length;
  const visible = values.slice(0, visibleCount);
  const hidden = values.slice(visibleCount);

  return (
    <EuiFlexGroup gutterSize="xs" wrap responsive={false} css={{ minWidth: 0 }}>
      {visible.map((value) => (
        <EuiFlexItem grow={false} key={value} css={{ minWidth: 0, maxWidth: '100%' }}>
          <EuiBadge color="hollow" title={value} css={{ maxWidth: '100%' }}>
            {toLabel(value)}
          </EuiBadge>
        </EuiFlexItem>
      ))}
      {hidden.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={
              <ul>
                {hidden.map((value) => (
                  <li key={value}>{value}</li>
                ))}
              </ul>
            }
          >
            <EuiBadge color="default" tabIndex={0}>
              {onDemandRunsStrings.getMoreModels(hidden.length)}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

/** A run's model groups as badges, without the `eis/` prefix. */
export const ModelBadges: React.FC<{ modelGroups: string[] }> = ({ modelGroups }) => (
  <BadgeList values={modelGroups} maxVisible={MAX_MODELS} toLabel={toModelLabel} />
);

/** A run's suites as badges; scheduled runs with many suites collapse into "+N". */
export const SuiteBadges: React.FC<{ suiteIds: string[] }> = ({ suiteIds }) => (
  <BadgeList values={suiteIds} maxVisible={MAX_SUITES} />
);
