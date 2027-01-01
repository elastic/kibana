/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingChart,
  EuiPanel,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { CreateSLOInput } from '@kbn/slo-schema';
import moment from 'moment';
import React, { useState } from 'react';
import { toPickerProjectRouting } from '../../common/project_routings';
import { useGetPreviewData } from '../hooks/use_get_preview_data';
import { useKibana } from '../hooks/use_kibana';
import { PreviewChart } from '../pages/slo_edit/components/common/data_preview_chart';
import { getGroupByFields } from './get_group_by_fields';

interface Props {
  definition: CreateSLOInput;
}

export function SloDefinitionPreviewChart({ definition }: Props) {
  const { charts, uiSettings } = useKibana().services;
  const { indicator, groupBy, settings } = definition;

  const [range] = useState(() => {
    const now = new Date();
    return { from: moment(now).subtract(24, 'hours').toDate(), to: now };
  });

  const { data, isLoading, isSuccess, isError } = useGetPreviewData({
    isValid: true,
    indicator,
    groupBy: getGroupByFields(groupBy),
    range,
    projectRoutings: toPickerProjectRouting(
      settings?.projectRoutings,
      settings?.preventCrossProjectSearch
    ),
  });

  const baseTheme = charts.theme.useChartsBaseTheme();
  const numberFormat: string = uiSettings.get(
    indicator.type === 'sli.metric.timeslice'
      ? 'format:number:defaultPattern'
      : 'format:percent:defaultPattern'
  );
  const dateFormat: string = uiSettings.get('dateFormat');

  const hasData =
    isSuccess &&
    [...(data?.results ?? []), ...Object.values(data?.groups ?? {}).flat()].some(
      ({ sliValue }) => sliValue != null
    );

  return (
    <EuiFlexGroup direction="column" gutterSize="s" data-test-subj="sloDefinitionPreviewChart">
      <EuiFlexItem grow={false}>
        <EuiTitle size="xxs">
          <h4>
            {i18n.translate('xpack.slo.agentBuilder.sloDefinition.previewChart.title', {
              defaultMessage: 'SLI preview',
            })}
          </h4>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiPanel hasBorder hasShadow={false} paddingSize="s">
          {hasData ? (
            <PreviewChart
              previewData={data}
              numberFormat={numberFormat}
              dateFormat={dateFormat}
              baseTheme={baseTheme}
            />
          ) : (
            <EuiFlexGroup justifyContent="center" alignItems="center" css={{ height: 160 }}>
              <EuiFlexItem grow={false}>
                {isLoading && <EuiLoadingChart size="m" />}
                {isError && (
                  <EuiText size="s" color="danger" data-test-subj="sloDefinitionPreviewChartError">
                    {i18n.translate('xpack.slo.agentBuilder.sloDefinition.previewChart.error', {
                      defaultMessage:
                        'Unable to compute the preview. Check the index and the queries of the indicator.',
                    })}
                  </EuiText>
                )}
                {isSuccess && (
                  <EuiText size="s" color="subdued" data-test-subj="sloDefinitionPreviewChartEmpty">
                    {i18n.translate('xpack.slo.agentBuilder.sloDefinition.previewChart.empty', {
                      defaultMessage: 'No data in the last 24 hours',
                    })}
                  </EuiText>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </EuiPanel>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
