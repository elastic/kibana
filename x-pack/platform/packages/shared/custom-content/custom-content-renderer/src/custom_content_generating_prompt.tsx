/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLoadingDots, EuiLoadingText, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

export const CustomContentGeneratingPrompt = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      css={css({
        position: 'absolute',
        inset: 0,
        zIndex: euiTheme.levels.header,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: euiTheme.size.l,
        backgroundColor: euiTheme.colors.emptyShade,
      })}
      data-test-subj="customContentGeneratingPrompt"
      role="status"
      aria-live="polite"
    >
      <EuiLoadingDots size="l" isIndeterminate />
      <EuiSpacer size="m" />
      <EuiText size="s">
        <p css={css({ fontWeight: euiTheme.font.weight.semiBold })}>
          <EuiLoadingText disableScreenReaderOutput>
            {i18n.translate('xpack.customContent.generating.title', {
              defaultMessage: 'Generating your panel...',
            })}
          </EuiLoadingText>
        </p>
      </EuiText>
      <EuiSpacer size="xs" />
      <EuiText size="xs" color="subdued">
        <p>
          {i18n.translate('xpack.customContent.generating.body', {
            defaultMessage: 'This may take a few moments while the agent builds your panel.',
          })}
        </p>
      </EuiText>
    </div>
  );
};
