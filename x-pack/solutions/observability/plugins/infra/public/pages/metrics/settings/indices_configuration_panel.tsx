/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink } from '@elastic/eui';
import {
  EuiButton,
  EuiCallOut,
  EuiCode,
  EuiDescribedFormGroup,
  EuiFieldText,
  EuiForm,
  EuiFormRow,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { rulesLocatorID, type RulesLocatorParams } from '@kbn/deeplinks-observability';
import {
  METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID,
  METRIC_THRESHOLD_ALERT_TYPE_ID,
} from '@kbn/rule-data-utils';
import type { MetricIndicesStatus } from '../../../../common/metrics_sources';
import { METRICS_INDEX_PATTERN } from '../../../../common/constants';
import type { InputFieldProps } from './input_fields';
import { useKibanaContextForPlugin } from '../../../hooks/use_kibana';

interface IndicesConfigurationPanelProps {
  isLoading: boolean;
  readOnly: boolean;
  metricAliasFieldProps: InputFieldProps;
  metricIndicesExist?: boolean;
  metricIndicesStatus?: MetricIndicesStatus;
  remoteClustersExist?: boolean;
  onRetryMetricIndicesCheck?: () => void;
  isMetricAliasChanged?: boolean;
  numberOfInfraRules: number;
}

const METRIC_INDICES_WARNING_TITLE = i18n.translate(
  'xpack.infra.sourceConfiguration.metricIndicesDoNotExistTitle',
  {
    defaultMessage: 'No matching index found',
  }
);

const METRIC_INDICES_USED_BY_RULES = i18n.translate(
  'xpack.infra.sourceConfiguration.metricIndicesUsedByRulesTitle',
  {
    defaultMessage: 'Alerting rules use this data source setting',
  }
);

const METRIC_INDICES_CHECK_INCOMPLETE_TITLE = i18n.translate(
  'xpack.infra.sourceConfiguration.metricIndicesCheckIncompleteTitle',
  {
    defaultMessage: 'Couldn’t check the metric indices',
  }
);

const REMOTE_CLUSTER_ERROR_TITLE = i18n.translate(
  'xpack.infra.sourceConfiguration.remoteClusterConnectionDoNotExistTitle',
  {
    defaultMessage: 'Couldn’t connect to the remote cluster',
  }
);

export const IndicesConfigurationPanel = ({
  isLoading,
  readOnly,
  metricAliasFieldProps,
  metricIndicesExist,
  metricIndicesStatus,
  remoteClustersExist,
  onRetryMetricIndicesCheck,
  isMetricAliasChanged,
  numberOfInfraRules,
}: IndicesConfigurationPanelProps) => {
  const {
    services: {
      share: {
        url: { locators },
      },
    },
  } = useKibanaContextForPlugin();

  const rulesLocator = locators.get<RulesLocatorParams>(rulesLocatorID);
  const viewAffectedRulesLink = rulesLocator?.useUrl({
    type: [METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID, METRIC_THRESHOLD_ALERT_TYPE_ID],
  });

  return (
    <EuiForm>
      <EuiTitle size="s">
        <h3>
          <FormattedMessage
            id="xpack.infra.sourceConfiguration.indicesSectionTitle"
            defaultMessage="Indices"
          />
        </h3>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiDescribedFormGroup
        title={
          <h4>
            <FormattedMessage
              id="xpack.infra.sourceConfiguration.metricIndicesTitle"
              defaultMessage="Metrics indices"
            />
          </h4>
        }
        description={
          <FormattedMessage
            id="xpack.infra.sourceConfiguration.metricIndicesDescription"
            defaultMessage="Index pattern for matching indices that contain metrics data"
          />
        }
      >
        <EuiFormRow
          error={metricAliasFieldProps.error}
          fullWidth
          helpText={
            <FormattedMessage
              id="xpack.infra.sourceConfiguration.metricIndicesRecommendedValue"
              defaultMessage="The recommended value is {defaultValue}"
              values={{
                defaultValue: <EuiCode>{METRICS_INDEX_PATTERN}</EuiCode>,
              }}
            />
          }
          isInvalid={metricAliasFieldProps.isInvalid}
          label={
            <FormattedMessage
              id="xpack.infra.sourceConfiguration.metricIndicesLabel"
              defaultMessage="Metrics indices"
            />
          }
        >
          <EuiFieldText
            data-test-subj="metricIndicesInput"
            fullWidth
            disabled={isLoading}
            readOnly={readOnly}
            isLoading={isLoading}
            {...metricAliasFieldProps}
            isInvalid={metricAliasFieldProps.isInvalid}
          />
        </EuiFormRow>
        {isMetricAliasChanged && numberOfInfraRules > 0 && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              data-test-subj="infraIndicesPanelSettingsWarningCalloutUsedByRules"
              size="s"
              title={METRIC_INDICES_USED_BY_RULES}
              color="warning"
              iconType="warning"
            >
              <FormattedMessage
                id="xpack.infra.sourceConfiguration.metricIndicesUsedByRulesMessage"
                defaultMessage="One or more alerting rules rely on this data source setting. Changing this setting will change which data is used to generate alerts."
              />
              <EuiSpacer size="s" />
              <EuiLink
                data-test-subj="metricIndicesViewAffectedRulesLink"
                href={viewAffectedRulesLink}
                target="_blank"
              >
                <FormattedMessage
                  id="xpack.infra.sourceConfiguration.metricIndices.viewAffectedRulesLink"
                  defaultMessage="View affected rules"
                />
              </EuiLink>
            </EuiCallOut>
          </>
        )}
        {remoteClustersExist && metricIndicesStatus === 'unknown' && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              size="s"
              title={METRIC_INDICES_CHECK_INCOMPLETE_TITLE}
              color="warning"
              iconType="warning"
              data-test-subj="infraIndicesPanelSettingsCheckIncompleteCallout"
            >
              <FormattedMessage
                id="xpack.infra.sourceConfiguration.metricIndicesCheckIncomplete"
                defaultMessage="We couldn’t verify whether the saved pattern matches any index because the check didn’t complete. This can happen when the cluster is slow to respond."
              />
              {isMetricAliasChanged && (
                <>
                  <EuiSpacer size="s" />
                  <FormattedMessage
                    id="xpack.infra.sourceConfiguration.metricIndicesCheckIncompleteUnsaved"
                    defaultMessage="Save your changes to check the pattern you entered."
                  />
                </>
              )}
              {onRetryMetricIndicesCheck && !isMetricAliasChanged && (
                <>
                  <EuiSpacer size="s" />
                  <EuiButton
                    size="s"
                    color="warning"
                    isLoading={isLoading}
                    onClick={onRetryMetricIndicesCheck}
                    data-test-subj="infraIndicesPanelSettingsCheckIncompleteRetryButton"
                  >
                    <FormattedMessage
                      id="xpack.infra.sourceConfiguration.metricIndicesCheckRetryButton"
                      defaultMessage="Retry"
                    />
                  </EuiButton>
                </>
              )}
            </EuiCallOut>
          </>
        )}
        {remoteClustersExist && metricIndicesStatus !== 'unknown' && !metricIndicesExist && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              size="s"
              title={METRIC_INDICES_WARNING_TITLE}
              color="warning"
              iconType="warning"
              data-test-subj="infraIndicesPanelSettingsWarningCallout"
            >
              <FormattedMessage
                id="xpack.infra.sourceConfiguration.metricIndicesDoNotExist"
                defaultMessage="We couldn’t find any metrics data because the pattern entered doesn’t match any index."
              />
            </EuiCallOut>
          </>
        )}
        {!remoteClustersExist && !metricIndicesExist && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              data-test-subj="infraIndicesPanelSettingsDangerCallout"
              size="s"
              title={REMOTE_CLUSTER_ERROR_TITLE}
              color="danger"
              iconType="error"
            >
              <FormattedMessage
                id="xpack.infra.sourceConfiguration.remoteClusterConnectionDoNotExist"
                defaultMessage="Check that the remote cluster is available or that the remote connection settings are
              correct."
              />
            </EuiCallOut>
          </>
        )}
      </EuiDescribedFormGroup>
    </EuiForm>
  );
};
