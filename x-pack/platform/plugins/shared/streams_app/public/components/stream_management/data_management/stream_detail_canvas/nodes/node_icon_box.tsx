/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiIcon, useEuiTheme, type IconType } from '@elastic/eui';

interface NodeIconBoxProps {
  iconType: IconType;
  /** Defaults to `true`. */
  hasBorder?: boolean;
  dataTestSubj?: string;
}

/** The square, subdued box that holds the icon of a node on the Map. */
export function NodeIconBox({ iconType, hasBorder = true, dataTestSubj }: NodeIconBoxProps) {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      data-test-subj={dataTestSubj}
      css={css`
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        box-sizing: border-box;
        width: ${euiTheme.size.l};
        height: ${euiTheme.size.l};
        background-color: ${euiTheme.colors.backgroundBaseSubdued};
        border: ${
          hasBorder
            ? `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`
            : 'none'
        };
        border-radius: ${euiTheme.border.radius.small};
      `}
    >
      <EuiIcon type={iconType} size="m" aria-hidden={true} />
    </div>
  );
}
