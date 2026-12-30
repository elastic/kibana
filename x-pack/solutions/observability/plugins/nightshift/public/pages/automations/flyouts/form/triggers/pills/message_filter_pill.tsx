/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import {
  EuiBadge,
  EuiFormRow,
  EuiIconTip,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiTextArea,
} from '@elastic/eui';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../../../../common/ebt_constants';
import { getEbtLabelProps } from '../../../../../../common/ebt_label_props';
import { triggerLabels } from '../translations';
import { getMessageFilterError } from '../../validation';
import { PillPopover } from './pill_popover';

const regexEbt = (action: string) => ({
  action,
  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
});

/**
 * A message filter with a regex switch, shared by the Slack and alert triggers. The switch reports
 * a click as `regexEbtAction` when it is set.
 */
export const MessageFilterPill = ({
  value,
  isRegex,
  onChange,
  emptyLabel,
  containsPlaceholder,
  regexPlaceholder,
  testSubject,
  regexEbtAction,
  isDisabled = false,
  readOnly = false,
}: {
  value: string;
  isRegex: boolean;
  onChange: (next: { messageFilter: string; messageFilterRegex: boolean }) => void;
  emptyLabel: string;
  containsPlaceholder: string;
  regexPlaceholder: string;
  testSubject: string;
  regexEbtAction?: string;
  isDisabled?: boolean;
  readOnly?: boolean;
}) => {
  const trimmed = value.trim();
  const label = !trimmed ? emptyLabel : isRegex ? `/${trimmed}/` : trimmed;
  if (readOnly) return <EuiBadge>{label}</EuiBadge>;
  const error = getMessageFilterError({ messageFilter: value, messageFilterRegex: isRegex });
  return (
    <PillPopover
      ariaLabel={emptyLabel}
      label={label}
      testSubject={testSubject}
      isDisabled={isDisabled}
      isInvalid={error !== undefined}
    >
      {(close) => (
        <EuiPanel paddingSize="s" hasShadow={false} color="transparent" css={{ width: 340 }}>
          <EuiFormRow
            fullWidth
            isInvalid={error !== undefined}
            error={error}
            data-test-subj={`${testSubject}Error`}
          >
            <EuiTextArea
              compressed
              isInvalid={error !== undefined}
              fullWidth
              rows={2}
              resize="none"
              autoFocus
              aria-label={emptyLabel}
              placeholder={isRegex ? regexPlaceholder : containsPlaceholder}
              value={value}
              onChange={(event) =>
                onChange({
                  messageFilter: event.target.value.replace(/[\r\n]/g, ''),
                  messageFilterRegex: isRegex,
                })
              }
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                close();
              }}
              data-test-subj={`${testSubject}Input`}
            />
          </EuiFormRow>
          <EuiSpacer size="s" />
          <EuiSwitch
            compressed
            label={
              <>
                {triggerLabels.useRegex}{' '}
                <EuiIconTip
                  type="info"
                  size="s"
                  content={triggerLabels.regexHelp}
                  aria-label={triggerLabels.regexHelp}
                />
              </>
            }
            checked={isRegex}
            onChange={(event) =>
              onChange({ messageFilter: value, messageFilterRegex: event.target.checked })
            }
            data-test-subj={`${testSubject}Regex`}
            {...(regexEbtAction && getEbtProps(regexEbt(regexEbtAction)))}
            labelProps={regexEbtAction ? getEbtLabelProps(regexEbt(regexEbtAction)) : undefined}
          />
        </EuiPanel>
      )}
    </PillPopover>
  );
};
