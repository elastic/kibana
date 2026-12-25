/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import styled from 'styled-components';
import React, { memo } from 'react';
import { TextField } from '@kbn/es-ui-shared-plugin/static/forms/components';
import type { RuleStepProps, ScheduleStepRule } from '../../../common/types';
import { StepRuleDescription } from '../description_step';
import { Form, UseField } from '../../../../shared_imports';
import type { FormHook } from '../../../../shared_imports';
import { StepContentWrapper } from '../../../rule_creation/components/step_content_wrapper';
import { schema } from './schema';
import {
  FULL_SCHEDULE_FROM_FIELD_CONFIG,
  FULL_SCHEDULE_TO_FIELD_CONFIG,
} from './full_schedule_field_configs';
import { ScheduleItemField } from '../../../rule_creation/components/schedule_item_field';

const StyledForm = styled(Form)`
  max-width: 235px !important;
`;

interface StepScheduleRuleProps extends RuleStepProps {
  form: FormHook<ScheduleStepRule>;
  /** Shows `from` and `to` as date math instead of the additional look-back time */
  isFullSchedule?: boolean;
}

interface StepScheduleRuleReadOnlyProps {
  addPadding: boolean;
  descriptionColumns: 'multi' | 'single' | 'singleSplit';
  defaultValues: ScheduleStepRule;
}

interface ScheduleRangeFieldsProps {
  isLoading: boolean;
  isFullSchedule: boolean;
}

const ScheduleRangeFields: FC<ScheduleRangeFieldsProps> = ({ isLoading, isFullSchedule }) => {
  if (isFullSchedule) {
    return (
      <>
        <UseField
          path="from"
          config={FULL_SCHEDULE_FROM_FIELD_CONFIG}
          component={TextField}
          componentProps={{
            euiFieldProps: {
              disabled: isLoading,
              'data-test-subj': 'detectionEngineStepScheduleRuleFromDateMath',
            },
          }}
        />
        <UseField
          path="to"
          config={FULL_SCHEDULE_TO_FIELD_CONFIG}
          component={TextField}
          componentProps={{
            euiFieldProps: {
              disabled: isLoading,
              'data-test-subj': 'detectionEngineStepScheduleRuleToDateMath',
            },
          }}
        />
      </>
    );
  }

  return (
    <UseField
      path="from"
      component={ScheduleItemField}
      componentProps={{
        idAria: 'detectionEngineStepScheduleRuleFrom',
        isDisabled: isLoading,
        dataTestSubj: 'detectionEngineStepScheduleRuleFrom',
        minValue: 0,
      }}
    />
  );
};

const StepScheduleRuleComponent: FC<StepScheduleRuleProps> = ({
  isLoading,
  isUpdateView = false,
  form,
  isFullSchedule = false,
}) => {
  return (
    <>
      <StepContentWrapper addPadding={!isUpdateView}>
        <StyledForm form={form} data-test-subj="stepScheduleRule">
          <UseField
            path="interval"
            component={ScheduleItemField}
            componentProps={{
              idAria: 'detectionEngineStepScheduleRuleInterval',
              isDisabled: isLoading,
              dataTestSubj: 'detectionEngineStepScheduleRuleInterval',
              minValue: 1,
            }}
          />
          <ScheduleRangeFields isLoading={isLoading} isFullSchedule={isFullSchedule} />
        </StyledForm>
      </StepContentWrapper>
    </>
  );
};
export const StepScheduleRule = memo(StepScheduleRuleComponent);

const StepScheduleRuleReadOnlyComponent: FC<StepScheduleRuleReadOnlyProps> = ({
  addPadding,
  defaultValues: data,
  descriptionColumns,
}) => {
  return (
    <StepContentWrapper addPadding={addPadding}>
      <StepRuleDescription columns={descriptionColumns} schema={schema} data={data} />
    </StepContentWrapper>
  );
};
export const StepScheduleRuleReadOnly = memo(StepScheduleRuleReadOnlyComponent);
