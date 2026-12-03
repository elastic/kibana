/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiSelectable } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { ALERT_SEVERITY_VALUES, type AlertSeverity } from '@kbn/rule-data-utils';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../../common/ebt_constants';
import { PillPopover } from '../pills/pill_popover';
import { alertSeverityLabels, alertSeverityOptions } from '../translations';

export const AlertSeverityPicker = <Severity extends AlertSeverity>({
  values,
  supportedValues,
  isInvalid = false,
  ariaLabel = alertSeverityLabels.title,
  onChange,
  readOnly,
}: {
  values: Severity[];
  supportedValues: readonly Severity[];
  isInvalid?: boolean;
  ariaLabel?: string;
  onChange: (values: Severity[]) => void;
  readOnly: boolean;
}) => {
  const label = values.length
    ? i18n.formatList(
        'disjunction',
        values.map((value) => alertSeverityOptions[value])
      )
    : alertSeverityLabels.any;

  if (readOnly) return <EuiBadge>{label}</EuiBadge>;

  const selectableValues = [...new Set([...supportedValues, ...values])].sort(
    (left, right) => ALERT_SEVERITY_VALUES.indexOf(left) - ALERT_SEVERITY_VALUES.indexOf(right)
  );

  return (
    <PillPopover
      ariaLabel={ariaLabel}
      label={label}
      testSubject="automationAlertSeverity"
      isInvalid={isInvalid}
      buttonEbt={{
        action: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION_TRIGGER_SEVERITY,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATION_TRIGGER_SEVERITY_PICKER,
      }}
    >
      {() => (
        <EuiSelectable<{ value: Severity }>
          aria-label={ariaLabel}
          options={selectableValues.map((value) => ({
            key: value,
            value,
            label: alertSeverityOptions[value],
            checked: values.includes(value) ? 'on' : undefined,
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.CHOOSE_AUTOMATION_TRIGGER_SEVERITY,
              element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATION_TRIGGER_SEVERITY_PICKER,
              detail: value,
            }),
          }))}
          onChange={(options) =>
            onChange(options.filter(({ checked }) => checked === 'on').map(({ value }) => value))
          }
          listProps={{ bordered: false, paddingSize: 's' }}
        >
          {(list) => <div css={{ minWidth: 200 }}>{list}</div>}
        </EuiSelectable>
      )}
    </PillPopover>
  );
};
