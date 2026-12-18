/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { css } from '@emotion/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { REQUEST_FLYOUT_EBT_ACTIONS, REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { useRequestFlyoutChild } from './request_flyout_child';

const titleLabelStyles = css`
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/** Header title of a bidirectional edge: the shown direction, and a switch to the other one. */
export function RequestFlyoutDirectionTitle({
  title,
  other,
  onSwitch,
}: {
  title: string;
  other: { sourceLabel: string; targetLabel: string };
  onSwitch: () => void;
}) {
  const { closeChild } = useRequestFlyoutChild();
  const directionLabel = i18n.translate('xpack.apm.requestFlyout.switchDirectionButtonAriaLabel', {
    defaultMessage: 'Switch direction: {source} → {target}',
    values: { source: other.sourceLabel, target: other.targetLabel },
  });

  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem css={titleLabelStyles}>{title}</EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={directionLabel} disableScreenReaderOutput>
          <EuiButtonEmpty
            iconType="merge"
            size="s"
            aria-label={directionLabel}
            onClick={() => {
              closeChild();
              onSwitch();
            }}
            data-test-subj="requestFlyoutDirectionSwitch"
            {...getEbtProps({
              action: REQUEST_FLYOUT_EBT_ACTIONS.SWITCH_DIRECTION,
              element: REQUEST_FLYOUT_EBT_ELEMENTS.DIRECTION_SWITCH,
            })}
          >
            {i18n.translate('xpack.apm.requestFlyout.switchDirectionButtonLabel', {
              defaultMessage: 'Switch direction',
            })}
          </EuiButtonEmpty>
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
