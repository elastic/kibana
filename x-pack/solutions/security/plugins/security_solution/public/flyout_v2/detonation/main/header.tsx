/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { REPORT } from '../report_data';
import * as i18n from '../translations';

const truncateStyles = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const COPY_TO_CLIPBOARD = i18n.COPY_TO_CLIPBOARD;

/**
 * Title of the detonation report flyout header: the file name, followed by the verdict badge. The
 * header of the flyout content framework takes it as its title.
 */
export const ReportTitle = memo(() => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
    <EuiFlexItem grow={false}>{REPORT.fileName}</EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiBadge color="danger" data-test-subj="detonationVerdictBadge">
        {i18n.MALICIOUS}
      </EuiBadge>
    </EuiFlexItem>
  </EuiFlexGroup>
));
ReportTitle.displayName = 'ReportTitle';

/** Monospace value that truncates, with a copy button. */
export const CopyableValue = memo(
  ({ value, 'data-test-subj': dataTestSubj }: { value: string; 'data-test-subj'?: string }) => (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem css={{ minWidth: 0 }}>
        <EuiText
          size="xs"
          css={css`
            ${truncateStyles}
            font-family: ${'monospace'};
          `}
          title={value}
          data-test-subj={dataTestSubj}
        >
          {value}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiCopy textToCopy={value}>
          {(copy) => (
            <EuiToolTip content={COPY_TO_CLIPBOARD} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="copy"
                size="xs"
                color="text"
                aria-label={COPY_TO_CLIPBOARD}
                onClick={copy}
              />
            </EuiToolTip>
          )}
        </EuiCopy>
      </EuiFlexItem>
    </EuiFlexGroup>
  )
);
CopyableValue.displayName = 'CopyableValue';

/** Where the detonated file came from: a link to the source and its description. */
export const SourceValue = memo(() => (
  <EuiText size="xs" css={truncateStyles}>
    <EuiLink>{REPORT.sourceLink}</EuiLink>
    {` · ${REPORT.sourceText}`}
  </EuiText>
));
SourceValue.displayName = 'SourceValue';
