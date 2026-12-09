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
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import { MAX_SERVICE_NAME_LENGTH } from '../../../../common/filter_lengths';
import { useApiClient } from '../../../hooks/use_api_client';
import { toTimeRangeQuery } from '../../../utils/time_range_query';

// Long enough to list applications that are quiet now; any other name can be typed.
const RECENT_APPLICATIONS_RANGE = { rangeFrom: 'now-7d', rangeTo: 'now' };

interface PickedApplication {
  serviceName: string;
  isMobile: boolean;
}

interface ApplicationPickerProps extends PickedApplication {
  onChange: (application: PickedApplication) => void;
}

const MOBILE_SUFFIX = i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.mobileSuffix', {
  defaultMessage: '(mobile)',
});

const toOption = (
  application: PickedApplication,
  isNameShared: boolean
): EuiComboBoxOptionOption<PickedApplication> => ({
  key: `${application.isMobile ? 'mobile' : 'web'}:${application.serviceName}`,
  label:
    isNameShared && application.isMobile
      ? `${application.serviceName} ${MOBILE_SUFFIX}`
      : application.serviceName,
  value: application,
});

/**
 * Picks the application a rule watches, among those that reported in the last week, or by a
 * typed name, taken as a web application. Rules only read EDOT data, so Classic RUM applications
 * aren't offered.
 */
export const ApplicationPicker = ({ serviceName, isMobile, onChange }: ApplicationPickerProps) => {
  const apiClient = useApiClient();
  const { value, loading } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/applications', {
        signal,
        params: { query: toTimeRangeQuery(RECENT_APPLICATIONS_RANGE, undefined) },
      }),
    [apiClient]
  );

  const applications = useMemo(() => {
    const byKey = new Map<string, PickedApplication>();
    for (const application of value?.applications ?? []) {
      if (application.source !== APPLICATION_SOURCE.otel) {
        continue;
      }
      const picked = {
        serviceName: application.serviceName,
        isMobile: application.applicationType === APPLICATION_TYPE.mobile,
      };
      byKey.set(`${picked.isMobile}:${picked.serviceName}`, picked);
    }
    return [...byKey.values()];
  }, [value]);

  const options = useMemo(() => {
    const counts = new Map<string, number>();
    for (const application of applications) {
      counts.set(application.serviceName, (counts.get(application.serviceName) ?? 0) + 1);
    }
    return applications.map((application) =>
      toOption(application, (counts.get(application.serviceName) ?? 0) > 1)
    );
  }, [applications]);

  const selectedOptions = useMemo(() => {
    if (!serviceName) {
      return [];
    }
    const selected = options.find(
      (option) => option.value?.serviceName === serviceName && option.value.isMobile === isMobile
    );
    return [selected ?? toOption({ serviceName, isMobile }, false)];
  }, [options, serviceName, isMobile]);

  return (
    <EuiFormRow
      label={i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.applicationLabel', {
        defaultMessage: 'Application',
      })}
      helpText={i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.applicationHelp', {
        defaultMessage:
          'EDOT applications that reported in the last 7 days. Type a name to alert on another web application.',
      })}
      fullWidth
    >
      <EuiComboBox
        fullWidth
        singleSelection={{ asPlainText: true }}
        isLoading={loading}
        options={options}
        selectedOptions={selectedOptions}
        placeholder={i18n.translate(
          'xpack.digitalExperience.alerts.ruleBuilder.applicationPlaceholder',
          { defaultMessage: 'Select an application' }
        )}
        onChange={([selected]) => {
          if (selected?.value) {
            onChange(selected.value);
          }
        }}
        onCreateOption={(searchValue) => {
          const name = searchValue.trim();
          if (!name || name.length > MAX_SERVICE_NAME_LENGTH) {
            return false;
          }
          onChange({ serviceName: name, isMobile: false });
        }}
        customOptionText={i18n.translate(
          'xpack.digitalExperience.alerts.ruleBuilder.applicationCustomOption',
          {
            defaultMessage: 'Alert on the web application {searchValue}',
            values: { searchValue: '{searchValue}' },
          }
        )}
        data-test-subj="digitalExperienceAlertApplicationPicker"
      />
    </EuiFormRow>
  );
};
