/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiText, euiTextTruncate, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { NodeToolbar, Position, useStore } from '@xyflow/react';
import React from 'react';

const GAP_PX = 4;

export interface GetSelectedLabelOffsetParams {
  r: number;
  ringRadius: number;
  zoom: number;
}

/** Screen px offset for NodeToolbar below the KI selected ring. */
export const getSelectedLabelOffset = ({
  r,
  ringRadius,
  zoom,
}: GetSelectedLabelOffsetParams): number => GAP_PX - (r - ringRadius) * zoom;

export interface KiSelectedLabelProps {
  label: string;
  /** Flow px; equals 2.2 × dot radius. */
  ringRadius: number;
  /** Flow px; node box half-size. */
  r: number;
}

export const KiSelectedLabel = ({
  label,
  ringRadius,
  r,
}: KiSelectedLabelProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const zoom = useStore((state) => state.transform[2]);
  const offset = getSelectedLabelOffset({ r, ringRadius, zoom });

  return (
    <NodeToolbar isVisible position={Position.Bottom} offset={offset}>
      <div aria-hidden css={css({ pointerEvents: 'none' })}>
        <EuiPanel
          paddingSize="s"
          color="plain"
          hasShadow
          data-test-subj="contextDiscoveryGraphKiSelectedLabel"
          css={css({
            borderRadius: euiTheme.border.radius.small,
            maxWidth: '28em',
          })}
        >
          <EuiText
            size="s"
            css={css`
              font-weight: ${euiTheme.font.weight.semiBold};
              ${euiTextTruncate()}
            `}
          >
            {label}
          </EuiText>
        </EuiPanel>
      </div>
    </NodeToolbar>
  );
};
