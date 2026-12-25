/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode, Ref } from 'react';
import React from 'react';
import { EuiButtonEmpty, EuiFlexGroup, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

export interface CreateProfileButtonProps {
  buttonRef: Ref<HTMLButtonElement>;
  isDisabled: boolean;
  onClick: () => void;
  'data-test-subj': string;
  children: ReactNode;
}

/** "Create profile" action for the `labelAppend` of a form row, aligned with the label text. */
export const CreateProfileButton = ({
  buttonRef,
  isDisabled,
  onClick,
  'data-test-subj': dataTestSubj,
  children,
}: CreateProfileButtonProps) => {
  const { euiTheme } = useEuiTheme();

  // As tall as the label line, so the 24px button is centered on the label without raising the row.
  return (
    <EuiFlexGroup
      component="span"
      alignItems="center"
      gutterSize="none"
      responsive={false}
      css={css({ height: euiTheme.size.base })}
    >
      <EuiButtonEmpty
        size="xs"
        flush="right"
        buttonRef={buttonRef}
        isDisabled={isDisabled}
        onClick={onClick}
        data-test-subj={dataTestSubj}
      >
        {children}
      </EuiButtonEmpty>
    </EuiFlexGroup>
  );
};
