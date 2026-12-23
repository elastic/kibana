/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useState, useCallback } from 'react';
import {
  EuiFlyout,
  EuiFlyoutHeader,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiTitle,
  EuiSpacer,
  EuiFormRow,
  EuiSuperSelect,
  EuiFlexGroup,
  EuiFlexItem,
  EuiButton,
  EuiButtonEmpty,
  EuiAccordion,
  EuiIconTip,
  EuiButtonGroup,
  EuiBetaBadge,
  EuiSwitch,
  EuiHorizontalRule,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  isHistogramVisualization,
  type HistogramVisualization,
  type MetricsGridSettings,
} from '@kbn/discover-utils';
import { EXEMPLARS_SOLUTION_IDS } from '@kbn/metrics-exemplars-common';
import { FEATURE_FLAG_DEFAULTS, FEATURE_FLAGS } from '../../../common/constants';
import { useTelemetry } from '../../../context/ebt_telemetry_context';
import { useExternalServices } from '../../../context/external_services';
import { useFeatureFlag } from '../../../hooks/use_feature_flag';
import {
  COUNTER_OPTIONS,
  GAUGE_OPTIONS,
  HISTOGRAM_OPTIONS,
  HISTOGRAM_VISUALIZATION_OPTIONS,
} from './options';
import { getAggregationConfigChanges } from './get_aggregation_config_changes';
import { getChangedSettings } from './get_changed_settings';

const getPercentileFieldLabel = (visualization: HistogramVisualization): string => {
  switch (visualization) {
    case 'lnsXY':
      return i18n.translate('metricsExperience.gridSettingsFlyout.percentileTypeLabel', {
        defaultMessage: 'Percentile',
      });
    case 'lnsHeatmap':
      return i18n.translate('metricsExperience.gridSettingsFlyout.percentileFallbackLabel', {
        defaultMessage: 'Percentile shown when sliced by dimensions',
      });
    default: {
      const unhandled: never = visualization;
      return unhandled;
    }
  }
};

interface GridSettingsFlyoutProps {
  gridSettings: MetricsGridSettings;
  onGridSettingsChange: (update: Partial<MetricsGridSettings>) => void;
  onClose: () => void;
}

export const GridSettingsFlyout = ({
  gridSettings,
  onGridSettingsChange,
  onClose,
}: GridSettingsFlyoutProps) => {
  const { euiTheme } = useEuiTheme();
  // EUI drops the size "s" width cap when maxWidth is omitted. This restores that cap.
  const maxWidth = Math.round(euiTheme.breakpoint.s * 0.7);
  const { trackAggregationConfigChanged, trackExemplarsVisibilityChanged } = useTelemetry();
  const titleId = useGeneratedHtmlId({ prefix: 'metricsGridSettingsFlyoutTitle' });
  const aggregationAccordionId = useGeneratedHtmlId({
    prefix: 'metricsGridSettingsAggregationAccordion',
  });
  const metricsAccordionId = useGeneratedHtmlId({
    prefix: 'metricsGridSettingsMetricsAccordion',
  });
  const histogramsAccordionId = useGeneratedHtmlId({
    prefix: 'metricsGridSettingsHistogramsAccordion',
  });

  const dataDisplayGroupDescription = i18n.translate(
    'metricsExperience.gridSettingsFlyout.dataDisplayGroupTooltip',
    {
      defaultMessage:
        'Set how data is displayed for histogram type metrics. Changes apply to every histogram metric in this Discover tab.',
    }
  );

  const showExemplarsLabel = i18n.translate(
    'metricsExperience.gridSettingsFlyout.showExemplarsLabel',
    { defaultMessage: 'Show on charts' }
  );
  const exemplarsGroupDescription = i18n.translate(
    'metricsExperience.gridSettingsFlyout.exemplarsGroupDescription',
    {
      defaultMessage:
        'Sample measurements drawn on the charts, linking to their trace when one was recorded. Applies to every metric in this Discover tab.',
    }
  );
  const technicalPreviewLabel = i18n.translate(
    'metricsExperience.gridSettingsFlyout.technicalPreviewLabel',
    { defaultMessage: 'Technical preview' }
  );
  const technicalPreviewDescription = i18n.translate(
    'metricsExperience.gridSettingsFlyout.technicalPreviewTooltip',
    {
      defaultMessage:
        'This functionality is in technical preview and may be changed or removed completely in a future release.',
    }
  );

  const isHeatmapsEnabled = useFeatureFlag(
    FEATURE_FLAGS.IS_HEATMAPS_ENABLED,
    FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.IS_HEATMAPS_ENABLED]
  );
  const solutionNavId = useExternalServices()?.chrome?.getActiveSolutionNavId();
  // The metricsExemplars plugin draws nothing outside the solutions it supports, so the
  // setting isn't offered there either.
  const isExemplarsEnabled =
    useFeatureFlag(
      FEATURE_FLAGS.IS_EXEMPLARS_ENABLED,
      FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.IS_EXEMPLARS_ENABLED]
    ) && EXEMPLARS_SOLUTION_IDS.includes(solutionNavId ?? '');
  const [draftSettings, setDraftSettings] = useState<MetricsGridSettings>(gridSettings);
  const histogramLabel = isHeatmapsEnabled
    ? i18n.translate('metricsExperience.gridSettingsFlyout.percentileTypeLabel', {
        defaultMessage: 'Percentile',
      })
    : i18n.translate('metricsExperience.gridSettingsFlyout.histogramLabel', {
        defaultMessage: 'Histogram',
      });
  const histogramDisplayLabel = i18n.translate(
    'metricsExperience.gridSettingsFlyout.histogramDisplayLabel',
    {
      defaultMessage: 'Display',
    }
  );
  const percentileFieldLabel =
    isHeatmapsEnabled && draftSettings.histogramVisualization === 'lnsHeatmap'
      ? getPercentileFieldLabel(draftSettings.histogramVisualization)
      : histogramLabel;

  const pendingUpdate = useMemo(
    () => getChangedSettings(draftSettings, gridSettings),
    [draftSettings, gridSettings]
  );
  const hasChanges = Object.keys(pendingUpdate).length > 0;

  const onSettingChange = useCallback(
    <K extends keyof MetricsGridSettings>(key: K, value: MetricsGridSettings[K]) => {
      setDraftSettings((current) => ({ ...current, [key]: value }));
    },
    []
  );

  const onHistogramDisplayChange = useCallback((id: string) => {
    if (!isHistogramVisualization(id)) {
      return;
    }
    setDraftSettings((current) => ({
      ...current,
      histogramVisualization: id,
    }));
  }, []);

  const onApply = useCallback(() => {
    getAggregationConfigChanges(gridSettings, pendingUpdate).forEach((event) =>
      trackAggregationConfigChanged(event)
    );
    if (pendingUpdate.showExemplars !== undefined) {
      trackExemplarsVisibilityChanged({ show_exemplars: pendingUpdate.showExemplars });
    }
    onGridSettingsChange(pendingUpdate);
    onClose();
  }, [
    gridSettings,
    onGridSettingsChange,
    onClose,
    pendingUpdate,
    trackAggregationConfigChanged,
    trackExemplarsVisibilityChanged,
  ]);

  const counterAndGaugeFields = (
    <>
      <EuiFormRow
        label={i18n.translate('metricsExperience.gridSettingsFlyout.counterLabel', {
          defaultMessage: 'Counter',
        })}
      >
        <EuiSuperSelect
          data-test-subj="metricsExperienceGridSettingsCounterSelect"
          options={COUNTER_OPTIONS}
          valueOfSelected={draftSettings.counterAggregation}
          onChange={(value) => onSettingChange('counterAggregation', value)}
        />
      </EuiFormRow>
      <EuiSpacer size="m" />
      <EuiFormRow
        label={i18n.translate('metricsExperience.gridSettingsFlyout.gaugeLabel', {
          defaultMessage: 'Gauge',
        })}
      >
        <EuiSuperSelect
          data-test-subj="metricsExperienceGridSettingsGaugeSelect"
          options={GAUGE_OPTIONS}
          valueOfSelected={draftSettings.gaugeAggregation}
          onChange={(value) => onSettingChange('gaugeAggregation', value)}
        />
      </EuiFormRow>
    </>
  );

  const histogramFields = (
    <>
      {isHeatmapsEnabled ? (
        <>
          <EuiFormRow
            fullWidth
            label={histogramDisplayLabel}
            labelAppend={
              <EuiIconTip
                type="info"
                color="subdued"
                position="right"
                aria-label={dataDisplayGroupDescription}
                content={dataDisplayGroupDescription}
              />
            }
          >
            <EuiButtonGroup
              isFullWidth
              buttonSize="s"
              legend={histogramDisplayLabel}
              data-test-subj="metricsExperienceGridSettingsHistogramDisplay"
              variant="selection"
              display="regular"
              idSelected={draftSettings.histogramVisualization}
              onChange={onHistogramDisplayChange}
            >
              {HISTOGRAM_VISUALIZATION_OPTIONS.map((choice) => (
                <EuiButton
                  key={choice.id}
                  id={choice.id}
                  iconType={choice.iconType}
                  data-test-subj={choice['data-test-subj']}
                >
                  {choice.label}
                </EuiButton>
              ))}
            </EuiButtonGroup>
          </EuiFormRow>
          <EuiSpacer size="m" />
        </>
      ) : null}
      <EuiFormRow label={percentileFieldLabel}>
        <EuiSuperSelect
          data-test-subj="metricsExperienceGridSettingsHistogramSelect"
          options={HISTOGRAM_OPTIONS}
          valueOfSelected={draftSettings.histogramPercentile}
          onChange={(value) => onSettingChange('histogramPercentile', value)}
        />
      </EuiFormRow>
    </>
  );

  const dataDisplayHeading = (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('metricsExperience.gridSettingsFlyout.dataDisplayGroupTitle', {
              defaultMessage: 'Data display',
            })}
          </h3>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIconTip
          type="info"
          color="subdued"
          aria-label={dataDisplayGroupDescription}
          content={dataDisplayGroupDescription}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const exemplarsHeading = (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('metricsExperience.gridSettingsFlyout.exemplarsGroupTitle', {
              defaultMessage: 'Exemplars',
            })}
          </h3>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiBetaBadge
          size="s"
          iconType="flask"
          label={technicalPreviewLabel}
          aria-label={technicalPreviewDescription}
          tooltipContent={technicalPreviewDescription}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      maxWidth={maxWidth}
      type="push"
      ownFocus
      data-test-subj="metricsExperienceGridSettingsFlyout"
      aria-labelledby={titleId}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="xs">
          <h2 id={titleId}>
            {i18n.translate('metricsExperience.gridSettingsFlyout.title', {
              defaultMessage: 'Configuration',
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isHeatmapsEnabled ? (
          <>
            {dataDisplayHeading}
            <EuiSpacer size="m" />
            <EuiAccordion
              id={metricsAccordionId}
              initialIsOpen
              paddingSize="s"
              data-test-subj="metricsExperienceGridSettingsMetricsAccordion"
              buttonContent={i18n.translate(
                'metricsExperience.gridSettingsFlyout.metricsTabLabel',
                {
                  defaultMessage: 'Counters and gauges',
                }
              )}
            >
              {counterAndGaugeFields}
            </EuiAccordion>
            <EuiSpacer size="m" />
            <EuiAccordion
              id={histogramsAccordionId}
              initialIsOpen
              paddingSize="s"
              data-test-subj="metricsExperienceGridSettingsHistogramsAccordion"
              buttonContent={i18n.translate(
                'metricsExperience.gridSettingsFlyout.histogramsTabLabel',
                {
                  defaultMessage: 'Histograms',
                }
              )}
            >
              {histogramFields}
            </EuiAccordion>
          </>
        ) : (
          <EuiAccordion
            id={aggregationAccordionId}
            initialIsOpen
            data-test-subj="metricsExperienceGridSettingsAggregationAccordion"
            buttonContent={dataDisplayHeading}
          >
            <EuiSpacer size="m" />
            {counterAndGaugeFields}
            <EuiSpacer size="m" />
            {histogramFields}
          </EuiAccordion>
        )}
        {isExemplarsEnabled ? (
          <>
            <EuiHorizontalRule margin="l" />
            {exemplarsHeading}
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued">
              <p>{exemplarsGroupDescription}</p>
            </EuiText>
            <EuiSpacer size="m" />
            <EuiSwitch
              data-test-subj="metricsExperienceGridSettingsExemplarsSwitch"
              label={showExemplarsLabel}
              checked={draftSettings.showExemplars}
              onChange={(event) => onSettingChange('showExemplars', event.target.checked)}
            />
          </>
        ) : null}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              onClick={onClose}
              data-test-subj="metricsExperienceGridSettingsCancelButton"
            >
              {i18n.translate('metricsExperience.gridSettingsFlyout.cancelButtonLabel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              onClick={onApply}
              fill
              disabled={!hasChanges}
              data-test-subj="metricsExperienceGridSettingsApplyButton"
            >
              {i18n.translate('metricsExperience.gridSettingsFlyout.applyButtonLabel', {
                defaultMessage: 'Apply and close',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
