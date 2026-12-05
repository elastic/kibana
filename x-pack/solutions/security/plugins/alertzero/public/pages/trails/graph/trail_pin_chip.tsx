/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSwitch,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { AlertId } from '../summary/evidence_facts';
import {
  PIN_CHIP_REGION_LABEL,
  PIN_CHIP_UNPIN_LABEL,
  PIN_MARK_LABEL,
  PIN_ONLY_PATH_LABEL,
} from '../translations';

interface TrailPinChipProps {
  alertId: string;
  /** The link to the alert on the Alerts page, when there is one. */
  alertHref?: string;
  onlyPath: boolean;
  onOnlyPathChange?: (onlyPath: boolean) => void;
  onUnpin?: () => void;
}

/**
 * Names the pinned alert at the top right of the graph: its id (one line, with the copy button and
 * the link to the alert), the button that unpins it, and the switch that hides the rest of the trail.
 */
export const TrailPinChip: React.FC<TrailPinChipProps> = ({
  alertId,
  alertHref,
  onlyPath,
  onOnlyPathChange,
  onUnpin,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      role="group"
      aria-label={PIN_CHIP_REGION_LABEL}
      data-test-subj="trailPinChip"
      css={css`
        width: ${euiTheme.base * 20}px;
        max-width: 100%;
      `}
    >
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        <EuiFlexItem>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>
              <span role="img" aria-label={PIN_MARK_LABEL} data-test-subj="trailPinChipMark">
                <EuiIcon type="pinFill" color="primary" aria-hidden={true} />
              </span>
            </EuiFlexItem>
            <EuiFlexItem
              css={css`
                min-width: 0;
              `}
            >
              <AlertId alertId={alertId} href={alertHref} testSubjPrefix="trailPinChip" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={PIN_CHIP_UNPIN_LABEL} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="cross"
                  size="xs"
                  color="text"
                  aria-label={PIN_CHIP_UNPIN_LABEL}
                  onClick={onUnpin}
                  data-test-subj="trailPinChipUnpin"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            compressed
            label={PIN_ONLY_PATH_LABEL}
            checked={onlyPath}
            onChange={(event) => onOnlyPathChange?.(event.target.checked)}
            data-test-subj="trailPinOnlySwitch"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
