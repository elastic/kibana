/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiComboBox, EuiFormRow } from '@elastic/eui';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { APPLICATION_TYPE } from '../../../../common/application_source';
import { useApiClient } from '../../../hooks/use_api_client';
import { toTimeRangeQuery } from '../../../utils/time_range_query';

// Recent enough to list the applications worth alerting on without a heavy query.
const RECENT_APPLICATIONS_RANGE = { rangeFrom: 'now-24h', rangeTo: 'now' };

interface ApplicationPickerProps {
  serviceName: string;
  onChange: (application: { serviceName: string; isMobile: boolean }) => void;
}

/** Picks the application a rule watches, among those that reported in the last day. */
export const ApplicationPicker = ({ serviceName, onChange }: ApplicationPickerProps) => {
  const apiClient = useApiClient();
  const { value, loading } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/applications', {
        signal,
        params: { query: toTimeRangeQuery(RECENT_APPLICATIONS_RANGE, undefined) },
      }),
    [apiClient]
  );

  const options = useMemo<Array<EuiComboBoxOptionOption<boolean>>>(() => {
    const seen = new Set<string>();
    return (value?.applications ?? []).flatMap((application) => {
      if (seen.has(application.serviceName)) {
        return [];
      }
      seen.add(application.serviceName);
      return [
        {
          label: application.serviceName,
          value: application.applicationType === APPLICATION_TYPE.mobile,
        },
      ];
    });
  }, [value]);

  const selectedOptions = serviceName ? [{ label: serviceName }] : [];

  return (
    <EuiFormRow
      label={i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.applicationLabel', {
        defaultMessage: 'Application',
      })}
      fullWidth
    >
      <EuiComboBox
        fullWidth
        singleSelection={{ asPlainText: true }}
        isLoading={loading}
        options={options}
        selectedOptions={selectedOptions}
        isInvalid={!serviceName}
        placeholder={i18n.translate(
          'xpack.digitalExperience.alerts.ruleBuilder.applicationPlaceholder',
          { defaultMessage: 'Select an application' }
        )}
        onChange={([selected]) => {
          if (selected) {
            onChange({ serviceName: selected.label, isMobile: selected.value === true });
          }
        }}
        data-test-subj="digitalExperienceAlertApplicationPicker"
      />
    </EuiFormRow>
  );
};
