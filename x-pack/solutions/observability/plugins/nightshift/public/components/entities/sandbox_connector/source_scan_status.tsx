/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useHistory } from 'react-router-dom';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiLoadingSpinner, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import {
  isCredentialsRejection,
  describeDone,
  describeRunning,
  reviewPath,
  wikiPath,
} from '../../../data/source_scan/scan_summary';

/** The Settings page, General tab, where every connector's scan is listed. */
const SETTINGS_PATH = '/settings';

/**
 * One line on a source's card about its first scan: "Scanning…" with what it has found so far,
 * then what it found with links to review the suggestions and to see what went to the wiki.
 */
export function SourceScanStatusLine({
  status,
  testSubjectPrefix,
  onRetry,
  onEditConnector,
  hideLinks = false,
}: {
  status: SourceScanStatus;
  testSubjectPrefix: string;
  /** Offered after a failed or interrupted scan. */
  onRetry?: () => void;
  /** Offered after a failure that looks like a rejected key: opens the connector's edit form. */
  onEditConnector?: () => void;
  /** Leave out the Review suggestions and See in wiki links (onboarding). */
  hideLinks?: boolean;
}): React.ReactElement {
  const history = useHistory();
  const go = (path: string) => history?.push(path);

  if (status.state === 'running') {
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        wrap
        responsive={false}
        data-test-subj={`${testSubjectPrefix}-scanRunning`}
      >
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="s" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" role="status">
            {describeRunning(status)}
          </EuiText>
        </EuiFlexItem>
        {/* The scan never blocks the page: where to watch it is one click away. */}
        <EuiFlexItem grow={false}>
          <EuiLink
            onClick={() => go(SETTINGS_PATH)}
            data-test-subj={`${testSubjectPrefix}-scanTrack`}
          >
            <EuiText size="xs" component="span">
              {i18n.translate('xpack.nightshift.sourceScan.trackProgress', {
                defaultMessage: 'Track progress in Settings › Connectors',
              })}
            </EuiText>
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  if (status.state === 'failed' || status.state === 'interrupted') {
    const isFailed = status.state === 'failed';
    const link = (label: string, onClick: () => void, id: string) => (
      <EuiFlexItem grow={false}>
        <EuiLink onClick={onClick} data-test-subj={`${testSubjectPrefix}-${id}`}>
          <EuiText size="xs" component="span">
            {label}
          </EuiText>
        </EuiLink>
      </EuiFlexItem>
    );
    return (
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText
            size="xs"
            color="danger"
            data-test-subj={`${testSubjectPrefix}-${isFailed ? 'scanFailed' : 'scanInterrupted'}`}
          >
            {isFailed
              ? i18n.translate('xpack.nightshift.sourceScan.failed', {
                  defaultMessage: 'The scan failed. {reason}',
                  values: { reason: status.error ?? '' },
                })
              : i18n.translate('xpack.nightshift.sourceScan.interrupted', {
                  defaultMessage: 'The scan was interrupted.',
                })}
          </EuiText>
        </EuiFlexItem>
        {onRetry
          ? link(
              i18n.translate('xpack.nightshift.sourceScan.retry', { defaultMessage: 'Retry' }),
              onRetry,
              'scanRetry'
            )
          : null}
        {isFailed && onEditConnector && isCredentialsRejection(status)
          ? link(
              i18n.translate('xpack.nightshift.sourceScan.editConnector', {
                defaultMessage: 'Edit connector',
              }),
              onEditConnector,
              'scanEditConnector'
            )
          : null}
      </EuiFlexGroup>
    );
  }

  const wiki = wikiPath(status);
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      wrap
      responsive={false}
      data-test-subj={`${testSubjectPrefix}-scanDone`}
    >
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {describeDone(status)}
        </EuiText>
      </EuiFlexItem>
      {hideLinks ? null : (
        <EuiFlexItem grow={false}>
          <EuiLink
            onClick={() => go(reviewPath(status))}
            data-test-subj={`${testSubjectPrefix}-scanReview`}
          >
            <EuiText size="xs" component="span">
              {i18n.translate('xpack.nightshift.sourceScan.reviewLink', {
                defaultMessage: 'Review suggestions',
              })}
            </EuiText>
          </EuiLink>
        </EuiFlexItem>
      )}
      {wiki && !hideLinks ? (
        <EuiFlexItem grow={false}>
          <EuiLink onClick={() => go(wiki)} data-test-subj={`${testSubjectPrefix}-scanWiki`}>
            <EuiText size="xs" component="span">
              {i18n.translate('xpack.nightshift.sourceScan.wikiLink', {
                defaultMessage: 'See in wiki',
              })}
            </EuiText>
          </EuiLink>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
}
