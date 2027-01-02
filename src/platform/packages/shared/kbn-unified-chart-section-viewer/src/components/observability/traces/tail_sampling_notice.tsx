/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiLink,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export interface TailSamplingNoticeProps {
  /** The page about transaction sampling in the docs. */
  docsHref?: string;
  /** The traces page of APM, which counts every trace from its metrics. */
  tracesPageHref?: string;
}

/**
 * Says the map shows the traces a tail sampling policy kept, not all of them. Worded apart
 * from the map's own "Sampled" note, which is about the query reading a share of the spans.
 */
export const TailSamplingNotice = ({ docsHref, tracesPageHref }: TailSamplingNoticeProps) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downRight"
      aria-label={i18n.translate('metricsExperience.traces.latencyMap.tailSampling.popoverLabel', {
        defaultMessage: 'About tail-based sampling',
      })}
      button={
        <EuiBadge
          color="warning"
          iconType="warning"
          onClick={() => setIsOpen((open) => !open)}
          onClickAriaLabel={i18n.translate(
            'metricsExperience.traces.latencyMap.tailSampling.badgeAriaLabel',
            {
              defaultMessage: 'Tail-based sampling is on. Show what it means for this map',
            }
          )}
          data-test-subj="traceLatencyMapTailSamplingNotice"
        >
          {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.badge', {
            defaultMessage: 'Tail-based sampling',
          })}
        </EuiBadge>
      }
    >
      <EuiPopoverTitle>
        {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.title', {
          defaultMessage: 'Tail-based sampling is on',
        })}
      </EuiPopoverTitle>
      <EuiText
        size="s"
        css={css`
          max-width: calc(${euiTheme.size.xxl} * 8);
        `}
        data-test-subj="traceLatencyMapTailSamplingPopover"
      >
        <p>
          {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.body', {
            defaultMessage:
              'APM Server keeps only the traces its sampling policies select, usually the failed and slow ones. This map and the documents below show those traces only, so counts and failure rates may not reflect all requests, and durations may lean to the slow end.',
          })}
        </p>
        <p>
          {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.tracesPageNote', {
            defaultMessage:
              'The APM Traces page counts every request, sampled or not, from the transaction metrics.',
          })}
        </p>
      </EuiText>
      {(docsHref || tracesPageHref) && (
        <EuiPopoverFooter>
          <EuiFlexGroup gutterSize="m" responsive={false} wrap>
            {docsHref && (
              <EuiLink
                href={docsHref}
                target="_blank"
                external
                data-test-subj="traceLatencyMapTailSamplingDocsLink"
              >
                {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.docsLink', {
                  defaultMessage: 'Learn about transaction sampling',
                })}
              </EuiLink>
            )}
            {tracesPageHref && (
              <EuiLink href={tracesPageHref} data-test-subj="traceLatencyMapTailSamplingTracesLink">
                {i18n.translate('metricsExperience.traces.latencyMap.tailSampling.tracesLink', {
                  defaultMessage: 'Open APM Traces',
                })}
              </EuiLink>
            )}
          </EuiFlexGroup>
        </EuiPopoverFooter>
      )}
    </EuiPopover>
  );
};
