/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { onDemandRunsStrings } from './translations';

const MAX_VISIBLE = 2;
const EIS_PREFIX = 'eis/';

/** Model group as shown in a compact list: EIS models without the `eis/` prefix. */
export const toModelLabel = (modelGroup: string): string =>
  modelGroup.startsWith(EIS_PREFIX) ? modelGroup.slice(EIS_PREFIX.length) : modelGroup;

/** A run's model groups as badges, the first few shown and the rest behind a "+N" badge. */
export const ModelBadges: React.FC<{ modelGroups: string[] }> = ({ modelGroups }) => {
  if (modelGroups.length === 0) {
    return <>-</>;
  }
  const visible = modelGroups.slice(0, MAX_VISIBLE);
  const hidden = modelGroups.slice(MAX_VISIBLE);

  return (
    <EuiFlexGroup gutterSize="xs" wrap responsive={false} css={{ minWidth: 0 }}>
      {visible.map((modelGroup) => (
        <EuiFlexItem grow={false} key={modelGroup} css={{ minWidth: 0, maxWidth: '100%' }}>
          <EuiBadge color="hollow" title={modelGroup} css={{ maxWidth: '100%' }}>
            {toModelLabel(modelGroup)}
          </EuiBadge>
        </EuiFlexItem>
      ))}
      {hidden.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={
              <ul>
                {hidden.map((modelGroup) => (
                  <li key={modelGroup}>{modelGroup}</li>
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
