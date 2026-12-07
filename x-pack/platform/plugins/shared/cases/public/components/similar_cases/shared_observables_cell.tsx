/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { css } from '@emotion/react';
import { EuiLink, EuiText, useEuiTheme } from '@elastic/eui';

import type { SimilarCaseUI } from '../../../common/ui/types';
import { getEmptyCellValue } from '../empty_value';
import { getTotalShared } from './use_shared_observables_list';
import * as i18n from './translations';

/** Values the preview line shows after the count. */
const PREVIEW_VALUES = 3;

const TEST_SUBJ = 'similar-cases-table-column-similarities';

export interface SharedObservablesCellProps {
  similarCase: SimilarCaseUI;
  onOpen: (similarCase: SimilarCaseUI) => void;
}

/**
 * How many observables a similar case shares with the source case, as a link that opens them in a
 * flyout, over a one-line preview of the first few values.
 */
export const SharedObservablesCell = ({ similarCase, onOpen }: SharedObservablesCellProps) => {
  const { euiTheme } = useEuiTheme();
  const { similarities } = similarCase;
  const onClick = useCallback(() => onOpen(similarCase), [onOpen, similarCase]);

  if (similarities.observables.length === 0) {
    return getEmptyCellValue();
  }

  const preview = similarities.observables
    .slice(0, PREVIEW_VALUES)
    .map(({ value }) => value)
    .join(', ');

  return (
    <div
      // A table sized by its content gives a cell the width of its widest line, so the preview
      // needs a cap to end in an ellipsis.
      css={css`
        max-width: calc(${euiTheme.size.base} * 20);
      `}
      data-test-subj={TEST_SUBJ}
    >
      <EuiLink onClick={onClick} data-test-subj={`${TEST_SUBJ}-open`}>
        {i18n.SHARED_OBSERVABLES_COUNT(getTotalShared(similarities))}
      </EuiLink>
      <EuiText size="xs" color="subdued">
        <p
          title={preview}
          css={css`
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
            font-family: ${euiTheme.font.familyCode};
          `}
          data-test-subj={`${TEST_SUBJ}-preview`}
        >
          {preview}
        </p>
      </EuiText>
    </div>
  );
};

SharedObservablesCell.displayName = 'SharedObservablesCell';
