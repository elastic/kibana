/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiHealth,
  EuiHorizontalRule,
  EuiNotificationBadge,
  EuiPopover,
  EuiText,
  type IconColor,
  useCurrentEuiBreakpoint,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useCurrentChromeApplicationBreakpoint } from '@kbn/ui-chrome-layout';
import { asPlainText } from './as_plain_text';
import { APP_HEADER_TEST_SUBJECTS } from './test_subjects';
import type {
  AppHeaderStatusSummary as AppHeaderStatusSummaryConfig,
  AppHeaderStatusSummaryItem,
} from './types';

// Number of statuses shown inline next to the total; the popover always lists all of them.
const MAX_INLINE_STATUSES = 3;

// Keeps the popover readable when every label and count is short.
const POPOVER_MIN_WIDTH_PX = 220;

const TOTAL_LABEL = i18n.translate('kbnUI.appHeader.statusSummary.totalLabel', {
  defaultMessage: 'Total',
});

const formatCount = (count: number): string =>
  i18n.translate('kbnUI.appHeader.statusSummary.count', {
    defaultMessage: '{count, number}',
    values: { count },
  });

interface ResolvedStatus {
  label: string;
  count: string;
  color: IconColor;
  testSubj?: string;
}

// Reads only declared fields so undeclared consumer props never reach EUI.
const resolveStatus = ({
  label,
  count,
  color,
  'data-test-subj': testSubj,
}: AppHeaderStatusSummaryItem): ResolvedStatus => ({
  label: asPlainText(label),
  count: formatCount(count),
  // `unknown` is the only status color that EuiHealth doesn't name.
  color: color === 'unknown' ? 'subdued' : color,
  testSubj,
});

const useStatusSummaryStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(() => {
    // Total, the divider and the list share one line; long statuses wrap inside the list instead
    // of moving the whole list below Total and leaving the divider behind.
    const root = css`
      display: flex;
      align-items: flex-start;
      gap: ${euiTheme.size.s};
      min-width: 0;
    `;

    const totalAnchor = css`
      flex-shrink: 0;
    `;

    // Collapse the button to its content height so it doesn't inflate the secondary row.
    // `flush` leaves no padding for glyphs that overhang their box (the bold "T" of Total), so the
    // button must not clip; its `overflow: hidden` only exists for the hover background, which
    // flush buttons don't render.
    const totalButton = css`
      block-size: auto;
      min-block-size: 0;
      line-height: inherit;
      font-weight: ${euiTheme.font.weight.regular};
      overflow: visible;
    `;

    const totalLabel = css`
      font-weight: ${euiTheme.font.weight.bold};
    `;

    const divider = css`
      flex-shrink: 0;
      block-size: ${euiTheme.size.base};
      border-inline-start: ${euiTheme.border.thin};
    `;

    const inlineList = css`
      display: flex;
      flex: 1 1 auto;
      flex-wrap: wrap;
      align-items: center;
      column-gap: ${euiTheme.size.m};
      row-gap: ${euiTheme.size.xs};
      min-width: 0;
    `;

    const inlineItem = css`
      display: flex;
      align-items: center;
      gap: ${euiTheme.size.xs};
    `;

    const popoverContent = css`
      min-inline-size: ${POPOVER_MIN_WIDTH_PX}px;
    `;

    const popoverHeader = css`
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: ${euiTheme.size.s};
    `;

    const popoverList = css`
      display: flex;
      flex-direction: column;
      gap: ${euiTheme.size.s};
    `;

    const popoverItem = css`
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: ${euiTheme.size.m};
    `;

    return {
      root,
      totalAnchor,
      totalButton,
      totalLabel,
      divider,
      inlineList,
      inlineItem,
      popoverContent,
      popoverHeader,
      popoverList,
      popoverItem,
    };
  }, [euiTheme]);
};

const StatusEntry = ({ status }: { status: ResolvedStatus }) => (
  <>
    <EuiHealth color={status.color} textSize="xs">
      {status.label}
    </EuiHealth>
    <EuiNotificationBadge color="subdued" size="s">
      {status.count}
    </EuiNotificationBadge>
  </>
);

export const AppHeaderStatusSummary = React.memo<{
  statusSummary: AppHeaderStatusSummaryConfig;
}>(({ statusSummary: { total, popoverTitle, statuses } }) => {
  const styles = useStatusSummaryStyles();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const popoverTitleId = useGeneratedHtmlId({ prefix: 'appHeaderStatusSummaryTitle' });
  const applicationBreakpoint = useCurrentChromeApplicationBreakpoint();
  const viewportBreakpoint = useCurrentEuiBreakpoint();
  const showInlineStatuses = (applicationBreakpoint ?? viewportBreakpoint) !== 'xs';

  const title = asPlainText(popoverTitle);
  const formattedTotal = formatCount(total);
  const resolvedStatuses = useMemo(() => statuses.map(resolveStatus), [statuses]);

  const closePopover = () => setIsPopoverOpen(false);

  const trigger = (
    <EuiButtonEmpty
      aria-expanded={isPopoverOpen}
      aria-haspopup="dialog"
      aria-label={i18n.translate('kbnUI.appHeader.statusSummary.totalAriaLabel', {
        defaultMessage: '{totalLabel} {total, number}, {title}',
        values: { totalLabel: TOTAL_LABEL, total, title },
      })}
      color="text"
      css={styles.totalButton}
      data-test-subj={APP_HEADER_TEST_SUBJECTS.statusSummaryTotal}
      flush="both"
      onClick={() => setIsPopoverOpen((isOpen) => !isOpen)}
      size="xs"
      // EUI's truncation wrapper clips with `overflow: hidden !important`; Total never truncates.
      textProps={false}
    >
      <span>
        <span css={styles.totalLabel}>{TOTAL_LABEL}</span> {formattedTotal}
      </span>
    </EuiButtonEmpty>
  );

  return (
    <div css={styles.root}>
      <EuiPopover
        anchorPosition="downLeft"
        aria-labelledby={popoverTitleId}
        button={trigger}
        closePopover={closePopover}
        css={styles.totalAnchor}
        isOpen={isPopoverOpen}
        panelPaddingSize="m"
        panelProps={{ 'data-test-subj': APP_HEADER_TEST_SUBJECTS.statusSummaryPopover }}
      >
        <div css={styles.popoverContent}>
          <EuiText css={styles.popoverHeader} size="xs">
            <strong id={popoverTitleId}>{title}</strong>
            <EuiText color="subdued" component="span" size="xs">
              {formattedTotal}
            </EuiText>
          </EuiText>
          {resolvedStatuses.length > 0 && (
            <>
              <EuiHorizontalRule margin="s" />
              <ul css={styles.popoverList}>
                {resolvedStatuses.map((status, index) => (
                  <li
                    css={styles.popoverItem}
                    data-test-subj={status.testSubj}
                    key={`${status.label}-${index}`}
                  >
                    <StatusEntry status={status} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </EuiPopover>
      {showInlineStatuses && resolvedStatuses.length > 0 && (
        <>
          <span aria-hidden css={styles.divider} />
          <ul css={styles.inlineList}>
            {resolvedStatuses.slice(0, MAX_INLINE_STATUSES).map((status, index) => (
              <li
                css={styles.inlineItem}
                data-test-subj={status.testSubj}
                key={`${status.label}-${index}`}
              >
                <StatusEntry status={status} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
});

AppHeaderStatusSummary.displayName = 'AppHeaderStatusSummary';
