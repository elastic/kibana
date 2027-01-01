/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormFieldset,
  EuiPanel,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { Dispatch } from 'react';
import type { ActiveColumn, PlaygroundAction } from './playground_state';
import { ACTION_DEFINITIONS, COLUMN_DEFINITIONS } from './playground_state';

const panelCss = css({ marginLeft: -24 });

interface ComponentControlsProps {
  columns: ActiveColumn[];
  dispatch: Dispatch<PlaygroundAction>;
}

export const ComponentControls = ({ columns, dispatch }: ComponentControlsProps) => {
  const idPrefix = useGeneratedHtmlId({ prefix: 'playground-components' });
  const actions = columns.find(({ type }) => type === 'actions')?.actions ?? [];

  return (
    <EuiPanel paddingSize="s" color="subdued" hasBorder css={panelCss}>
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem grow={false}>
          <EuiFormFieldset legend={{ children: 'Columns' }}>
            <EuiFlexGroup wrap responsive={false} gutterSize="s">
              {COLUMN_DEFINITIONS.map(({ type, label }) => {
                if (type === 'actions') {
                  return null;
                }
                const column = columns.find((current) => current.type === type);
                return (
                  <EuiFlexItem grow={false} key={type}>
                    <EuiCheckbox
                      id={`${idPrefix}-column-${type}`}
                      label={label}
                      checked={Boolean(column)}
                      onChange={() =>
                        dispatch(
                          column
                            ? { type: 'REMOVE_COLUMN', instanceId: column.instanceId }
                            : { type: 'ADD_COLUMN', columnType: type }
                        )
                      }
                    />
                  </EuiFlexItem>
                );
              })}
            </EuiFlexGroup>
          </EuiFormFieldset>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFormFieldset legend={{ children: 'Row actions' }}>
            <EuiFlexGroup wrap responsive={false} gutterSize="s">
              {ACTION_DEFINITIONS.map(({ type, label }) => {
                const action = actions.find((current) => current.type === type);
                return (
                  <EuiFlexItem grow={false} key={type}>
                    <EuiCheckbox
                      id={`${idPrefix}-action-${type}`}
                      label={label}
                      checked={Boolean(action)}
                      onChange={() =>
                        dispatch(
                          action
                            ? { type: 'REMOVE_ACTION', instanceId: action.instanceId }
                            : { type: 'ADD_ACTION', actionType: type }
                        )
                      }
                    />
                  </EuiFlexItem>
                );
              })}
            </EuiFlexGroup>
          </EuiFormFieldset>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
