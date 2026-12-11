/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiLink,
  EuiNotificationBadge,
  EuiSkeletonRectangle,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../common/telemetry';
import type { KiViewMode } from '../ki_view_mode_toggle';
import { KiViewModeToggle } from '../ki_view_mode_toggle';

interface ListKiHeaderProps {
  /** Documents that match the status and search filters. */
  total: number;
  /** True only before the first data arrives. */
  isLoading: boolean;
  hasError: boolean;
  discoverHref?: string;
  viewMode: KiViewMode;
  onViewModeChange: (viewMode: KiViewMode) => void;
}

/**
 * The row above the filters: the "Knowledge documents" title with its count on the left, the
 * Discover link and the List/Graph toggle on the right.
 */
export const ListKiHeader = ({
  total,
  isLoading,
  hasError,
  discoverHref,
  viewMode,
  onViewModeChange,
}: ListKiHeaderProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = useMemo(
    () => ({
      row: css({
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: `${euiTheme.size.s} ${euiTheme.size.base}`,
        marginBottom: euiTheme.size.base,
      }),
      title: css({
        display: 'flex',
        alignItems: 'center',
        gap: euiTheme.size.s,
        margin: 0,
      }),
      actions: css({
        display: 'flex',
        alignItems: 'center',
        gap: euiTheme.size.base,
        marginInlineStart: 'auto',
      }),
    }),
    [euiTheme]
  );

  return (
    <div css={styles.row} data-test-subj="contextListKiHeader">
      <EuiTitle size="xs">
        <h3 css={styles.title}>
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.listKi.headerTitle"
            defaultMessage="Knowledge documents"
          />
          {isLoading ? (
            <EuiSkeletonRectangle
              width={euiTheme.size.xl}
              height={euiTheme.size.base}
              borderRadius="m"
              data-test-subj="contextListKiHeaderCountLoading"
            />
          ) : null}
          {/* The tree shows the error; a count of 0 next to it would be wrong. */}
          {!isLoading && !hasError ? (
            <EuiNotificationBadge
              color="subdued"
              aria-label={i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.headerCount', {
                defaultMessage: '{count, plural, one {# document} other {# documents}}',
                values: { count: total },
              })}
              data-test-subj="contextListKiHeaderCount"
            >
              {total}
            </EuiNotificationBadge>
          ) : null}
        </h3>
      </EuiTitle>
      <div css={styles.actions}>
        {discoverHref ? (
          <EuiLink
            href={discoverHref}
            target="_blank"
            rel="noopener noreferrer"
            data-test-subj="contextListKiHeaderDiscoverLink"
            {...getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
              action: CONTEXT_ENGINE_UI_EBT.action.listKi.DISCOVER_LINK,
            })}
          >
            {/* EuiLink adds the external icon itself for target="_blank". */}
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.listKi.headerDiscoverLink"
              defaultMessage="View raw docs in Discover"
            />
          </EuiLink>
        ) : null}
        <KiViewModeToggle viewMode={viewMode} onViewModeChange={onViewModeChange} />
      </div>
    </div>
  );
};
