/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { AgentIcon } from '@kbn/custom-icons';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { asDuration } from '../../utils';
import { TruncateWithTooltip } from '../truncate_with_tooltip';
import { ColdStartBadge, SpanLinksBadge, SyncBadge, TokenUsageBadges } from './badges';
import { SpanMissingDestinationTooltip } from './span_missing_destination_tooltip';
import { useTraceWaterfallContext } from './trace_waterfall_context';
import type { TraceWaterfallItem } from './use_trace_waterfall';
import { isFailureOrError } from './utils/is_failure_or_error';

const ORPHAN_TITLE = i18n.translate('apmUiShared.trace.barDetails.euiIconTip.orphanTitleLabel', {
  defaultMessage: 'Orphan',
});
const ORPHAN_CONTENT = i18n.translate(
  'apmUiShared.trace.barDetails.euiIconTip.orphanSpanContentLabel',
  {
    defaultMessage:
      'This span is orphaned due to missing trace context and has been reparented to the root to restore the execution flow',
  }
);

export function BarDetails({ item, left }: { item: TraceWaterfallItem; left: number }) {
  const theme = useEuiTheme();
  const { getRelatedErrorsHref, onErrorClick, onClick, getServiceBadgeHref, ebt } =
    useTraceWaterfallContext();
  const itemStatusIsFailureOrError = isFailureOrError(item.status?.value);
  const errorCount = item.errors.length;

  const viewRelatedErrorsLabel = i18n.translate(
    'apmUiShared.waterfall.embeddableRelatedErrors.unifedErrorCount',
    {
      defaultMessage: '{count, plural, one {View error} other {View # errors}}',
      values: {
        count: errorCount,
      },
    }
  );

  const compositePrefix = item.composite?.compressionStrategy === 'exact_match' ? 'x' : '';

  const displayName = item.composite
    ? `${item.composite.count}${compositePrefix} ${item.name}`
    : item.name;

  return (
    <div
      css={css`
        position: relative;
        height: ${theme.euiTheme.size.l};
      `}
    >
      <EuiFlexGroup
        gutterSize="s"
        responsive={false}
        alignItems="center"
        css={css`
          min-width: ${Math.max(100 - left, 0)}%;
          position: absolute;
          right: 0;
          max-width: 100%;
          overflow-x: auto;
          margin-top: ${theme.euiTheme.size.xxs};
          /* Wrapping would make this group taller than its row and push its scrollbar under the next row. */
          white-space: nowrap;
          & > div:last-child {
            margin-right: ${theme.euiTheme.size.s};
          }
        `}
      >
        {item.missingDestination ? (
          <EuiFlexItem grow={false}>
            <SpanMissingDestinationTooltip />
          </EuiFlexItem>
        ) : null}
        {item.icon && (
          <EuiFlexItem grow={false}>
            <EuiIcon type={item.icon} data-test-subj="apmBarDetailsIcon" aria-hidden={true} />
          </EuiFlexItem>
        )}
        {item.result && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs">{item.result}</EuiText>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiText
            css={{ overflow: 'hidden', whiteSpace: 'nowrap' }}
            size="s"
            data-test-subj="apmBarDetailsName"
          >
            <TruncateWithTooltip content={displayName} text={displayName} />
          </EuiText>
        </EuiFlexItem>
        {item.serviceName && (
          <EuiFlexItem grow={false} style={{ maxWidth: '30%', flexShrink: 0 }}>
            <EuiBadge
              color="hollow"
              data-test-subj="apmBarDetailsServiceNameBadge"
              {...(getServiceBadgeHref && ebt?.serviceBadge
                ? getEbtProps({
                    action: EBT_CLICK_ACTIONS.VIEW_SERVICE,
                    element: ebt.serviceBadge.element,
                  })
                : {})}
              data-prevent-row-click={getServiceBadgeHref ? true : undefined}
              href={getServiceBadgeHref?.(item.serviceName) as any}
              aria-label={
                getServiceBadgeHref
                  ? i18n.translate('apmUiShared.trace.barDetails.serviceBadge.ariaLabel', {
                      defaultMessage: 'Go to {serviceName} service overview',
                      values: { serviceName: item.serviceName },
                    })
                  : undefined
              }
            >
              <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                <EuiFlexItem grow={false}>
                  <AgentIcon agentName={item.agentName} size="m" role="presentation" />
                </EuiFlexItem>
                <EuiFlexItem grow={false} className="eui-textTruncate">
                  <span className="eui-textTruncate">{item.serviceName}</span>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiBadge>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow" iconType="clock">
            {asDuration(item.duration)}
          </EuiBadge>
        </EuiFlexItem>
        <TokenUsageBadges inputTokens={item.inputTokens} outputTokens={item.outputTokens} />
        {item.status && itemStatusIsFailureOrError && (
          <EuiFlexItem grow={false}>
            <EuiToolTip
              data-test-subj="apmBarDetailsFailureTooltip"
              content={`${item.status.fieldName} = ${item.status.value}`}
            >
              <EuiBadge data-test-subj="apmBarDetailsFailureBadge" color="danger" tabIndex={0}>
                {item.status.value}
              </EuiBadge>
            </EuiToolTip>
          </EuiFlexItem>
        )}
        {errorCount > 0 ? (
          <EuiFlexItem grow={false}>
            {getRelatedErrorsHref || onErrorClick ? (
              // eslint-disable-next-line @elastic/eui/href-or-on-click
              <EuiBadge
                color={theme.euiTheme.colors.danger}
                iconType="chevronSingleRight"
                href={getRelatedErrorsHref?.(item.id) as any}
                {...(ebt
                  ? getEbtProps({
                      action: EBT_CLICK_ACTIONS.VIEW_ERROR,
                      element: ebt.errorBadge.element,
                    })
                  : {})}
                data-prevent-row-click
                onClick={(e: React.MouseEvent | React.KeyboardEvent) => {
                  if (onErrorClick) {
                    e.preventDefault();
                    const hasApm = item.errors.some((error) => error.source === 'apm');
                    const hasOtel = item.errors.some((error) => error.source === 'unprocessedOtel');
                    onErrorClick({
                      traceId: item.traceId,
                      docId: item.id,
                      errorCount,
                      errorDocId: errorCount > 1 ? undefined : item.errors[0].errorDocId,
                      docIndex: errorCount > 1 ? undefined : item.errors[0].errorDocIndex,
                      // 'mixed' means the row carries both classic APM errors and unprocessed OTel
                      // exception logs; used by use_error_click_handler to route to the Errors page
                      // with an additional OTel panel, rather than to the generic span flyout.
                      errorSource:
                        hasApm && hasOtel ? 'mixed' : hasOtel ? 'unprocessedOtel' : 'apm',
                    });
                  }
                }}
                tabIndex={0}
                role="button"
                aria-label={viewRelatedErrorsLabel}
                onClickAriaLabel={viewRelatedErrorsLabel}
                data-test-subj="apmBarDetailsErrorBadge"
              >
                {viewRelatedErrorsLabel}
              </EuiBadge>
            ) : (
              <EuiIcon
                type="errorFill"
                color={theme.euiTheme.colors.danger}
                size="s"
                data-test-subj="apmBarDetailsErrorIcon"
                aria-hidden={true}
              />
            )}
          </EuiFlexItem>
        ) : null}
        {item.isOrphan ? (
          <EuiFlexItem grow={false}>
            <EuiIconTip
              data-test-subj="apmBarDetailsOrphanTooltip"
              iconProps={{
                'data-test-subj': 'apmBarDetailsOrphanIcon',
                'aria-label': ORPHAN_TITLE,
              }}
              color={theme.euiTheme.colors.danger}
              type="linkSlash"
              title={ORPHAN_TITLE}
              content={ORPHAN_CONTENT}
            />
          </EuiFlexItem>
        ) : null}
        <SyncBadge sync={item.sync} agentName={item.agentName} />
        <SpanLinksBadge
          outgoingCount={item.spanLinksCount.outgoing}
          incomingCount={item.spanLinksCount.incoming}
          id={item.id}
          onClick={
            onClick ? (flyoutTab) => onClick(item.id, { flyoutDetailTab: flyoutTab }) : undefined
          }
        />
        {item.coldstart && <ColdStartBadge />}
      </EuiFlexGroup>
    </div>
  );
}
