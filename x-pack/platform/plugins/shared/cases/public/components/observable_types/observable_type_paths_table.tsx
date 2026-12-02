/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiBasicTable, EuiSwitch } from '@elastic/eui';
import type { ObservableTypePath } from '../../../common/observables/default_observable_types';
import * as i18n from './translations';

export interface ObservableTypePathsTableProps {
  typeKey: string;
  paths: readonly ObservableTypePath[];
  disabled: boolean;
  onChange: (paths: ObservableTypePath[]) => void;
}

const fullWidthCss = css`
  inline-size: 100%;
`;

const ObservableTypePathsTableComponent: React.FC<ObservableTypePathsTableProps> = ({
  typeKey,
  paths,
  disabled,
  onChange,
}) => {
  const columns: Array<EuiBasicTableColumn<ObservableTypePath>> = useMemo(
    () => [
      {
        field: 'path',
        name: i18n.FIELD_NAME_ARIA_LABEL,
        'data-test-subj': 'observable-type-path-name',
      },
      {
        name: i18n.EXTRACT_COLUMN,
        width: '80px',
        render: ({ path, enabled }: ObservableTypePath) => (
          <EuiSwitch
            label={i18n.EXTRACT_FROM_FIELD(path)}
            showLabel={false}
            checked={enabled}
            disabled={disabled}
            compressed
            onChange={(event) =>
              onChange(
                paths.map((entry) =>
                  entry.path === path ? { ...entry, enabled: event.target.checked } : entry
                )
              )
            }
            data-test-subj={`observable-type-path-switch-${typeKey}-${path}`}
          />
        ),
      },
    ],
    [disabled, onChange, paths, typeKey]
  );

  return (
    <div css={fullWidthCss}>
      <EuiBasicTable
        tableCaption={i18n.FIELDS_TABLE_CAPTION}
        items={[...paths]}
        itemId="path"
        columns={columns}
        noItemsMessage={i18n.NO_FIELDS}
        compressed
        data-test-subj={`observable-type-paths-${typeKey}`}
      />
    </div>
  );
};

ObservableTypePathsTableComponent.displayName = 'ObservableTypePathsTable';

export const ObservableTypePathsTable = memo(ObservableTypePathsTableComponent);
