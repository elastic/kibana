/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiTitle,
  isDOMNode,
  keys,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import type { ParsedMetricItem } from '../../types';
import { MetricFlyoutBody } from './metrics_flyout_body';
import { useFieldsMetadataContext } from '../../context/fields_metadata';

interface MetricInsightsFlyoutProps {
  metricItem: ParsedMetricItem;
  esqlQuery?: string;
  onClose: () => void;
}

export const MetricInsightsFlyout = ({
  metricItem,
  esqlQuery,
  onClose,
}: MetricInsightsFlyoutProps) => {
  const { euiTheme } = useEuiTheme();
  const defaultWidth = euiTheme.base * 34;
  const [flyoutWidth, setFlyoutWidth] = useLocalStorage(
    'metricsExperience:flyoutWidth',
    defaultWidth
  );
  const flyoutWidthRef = useRef(flyoutWidth ?? defaultWidth);
  const { fieldsMetadata = {} } = useFieldsMetadataContext();

  const metricFlyoutTitleId = useGeneratedHtmlId({
    prefix: 'metricFlyoutTitle',
  });

  const metricFlyoutTitle = i18n.translate('metricsExperience.metricInsightsFlyout.title', {
    defaultMessage: 'Metric',
  });

  const onKeyDown = useCallback(
    (ev: React.KeyboardEvent) => {
      if (isDOMNode(ev.target) && ev.currentTarget.contains(ev.target) && ev.key === keys.ESCAPE) {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    },
    [onClose]
  );

  const minWidth = euiTheme.base * 24;
  const maxWidth = euiTheme.breakpoint.xl;

  return (
    <EuiFlyout
      session="start"
      flyoutMenuProps={{
        title: metricFlyoutTitle,
      }}
      onClose={onClose}
      type="push"
      pushMinBreakpoint="xl"
      size={flyoutWidthRef.current}
      data-test-subj="metricsExperienceFlyout"
      aria-labelledby={metricFlyoutTitleId}
      onKeyDown={onKeyDown}
      ownFocus
      minWidth={minWidth}
      maxWidth={maxWidth}
      resizable={true}
      onResize={setFlyoutWidth}
      paddingSize="m"
    >
      <EuiFlyoutHeader>
        <EuiTitle size="xs" data-test-subj="metricsExperienceFlyoutRowDetailsTitle">
          <h2 id={metricFlyoutTitleId}>{metricFlyoutTitle}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <MetricFlyoutBody
          metricItem={metricItem}
          esqlQuery={esqlQuery}
          description={fieldsMetadata[metricItem.metricName]?.description}
        />
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
