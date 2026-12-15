/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { css } from '@emotion/react';
import type { ReactNode, Ref } from 'react';
import React from 'react';
import { ResizableLayoutDirection } from '../types';

export const PanelsStatic = ({
  className,
  direction,
  hideFixedPanel,
  fixedPanel,
  flexPanel,
  containerRef,
}: {
  className?: string;
  direction: ResizableLayoutDirection;
  hideFixedPanel?: boolean;
  fixedPanel: ReactNode;
  flexPanel: ReactNode;
  containerRef?: Ref<HTMLDivElement>;
}) => {
  const mode = hideFixedPanel ? 'Single' : 'Static';

  // By default a flex item has overflow: visible, min-height: auto, and min-width: auto.
  // This can cause the item to overflow the flexbox parent when its content is too large.
  // Setting the overflow to something other than visible (e.g. auto) resets the min-height
  // and min-width to 0 and makes the item respect the flexbox parent's size.
  // https://stackoverflow.com/questions/36247140/why-dont-flex-items-shrink-past-content-size
  const flexPanelCss = css`
    overflow: auto;
  `;

  return (
    <EuiFlexGroup
      ref={containerRef}
      className={className}
      direction={direction === ResizableLayoutDirection.Vertical ? 'column' : 'row'}
      alignItems="stretch"
      gutterSize="none"
      responsive={false}
      css={css`
        height: 100%;
      `}
      data-test-subj={`resizableLayout${mode}Container`}
    >
      {!hideFixedPanel && <EuiFlexItem grow={false}>{fixedPanel}</EuiFlexItem>}
      <EuiFlexItem css={flexPanelCss}>{flexPanel}</EuiFlexItem>
    </EuiFlexGroup>
  );
};
