/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import type { ReactElement } from 'react';
import type { IconType, UseEuiTheme } from '@elastic/eui';
import { EuiButtonEmpty, EuiIcon, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { POPOVER_WIDTH_PX } from './constants';
import { useContextSwitcherState } from './state';

const createStyles = ({ euiTheme }: Pick<UseEuiTheme, 'euiTheme'>) => ({
  button: css`
    color: ${euiTheme.colors.textSubdued};
    max-inline-size: ${POPOVER_WIDTH_PX}px;
  `,
  label: css`
    padding-left: ${euiTheme.size.s};
  `,
});

interface ContextSwitcherTriggerButtonProps {
  readonly onClick: () => void;
  readonly isSelected?: boolean;
}

/**
 * Trigger button UI for the context switcher popover.
 * Solution logo (left), space name (middle), down arrow (right).
 */
export const ContextSwitcherTriggerButton = ({
  onClick,
  isSelected,
}: ContextSwitcherTriggerButtonProps): ReactElement => {
  const { euiTheme } = useEuiTheme();
  const styles = useMemo(() => createStyles({ euiTheme }), [euiTheme]);
  const state = useContextSwitcherState();

  const activeSpace = useMemo(() => {
    return state.spaces.find((space) => space.id === state.activeSpaceId);
  }, [state.spaces, state.activeSpaceId]);

  const solutionIcon = useMemo<IconType>(() => {
    return activeSpace?.solutionIcon ?? 'logoElastic';
  }, [activeSpace]);

  const label = useMemo(() => {
    if (!state.environmentContext) {
      return activeSpace?.name ?? '';
    }

    if (state.spaces.length <= 1) {
      return state.environmentContext.name;
    }
    
    return `${state.environmentContext.name}: ${activeSpace?.name ?? ''}`;
  }, [activeSpace, state.environmentContext, state.spaces]);

  return (
    <EuiButtonEmpty
      color="text"
      size="s"
      onClick={onClick}
      iconType="chevronSingleDown"
      iconSide="right"
      isSelected={isSelected}
      data-space-name={activeSpace?.name ?? ''}
      data-test-subj="contextSwitcherTriggerButton"
      css={styles.button}
    >
      <EuiIcon type={solutionIcon} size="m" aria-hidden={true} />
      <span css={styles.label}>
        {label}
      </span>
    </EuiButtonEmpty>
  );
};
