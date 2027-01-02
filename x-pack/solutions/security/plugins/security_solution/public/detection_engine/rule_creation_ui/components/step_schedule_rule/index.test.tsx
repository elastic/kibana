/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act } from '@testing-library/react';
import { shallow, mount, type ComponentType as EnzymeComponentType } from 'enzyme';

import { TestProviders } from '../../../../common/mock';
import { StepScheduleRule, StepScheduleRuleReadOnly } from '.';
import {
  getStepScheduleDefaultValue,
  defaultSchedule,
  stepAboutDefaultValue,
  stepDefineDefaultValue,
} from '../../../common/utils';
import { useRuleForms } from '../../pages/form';
import { stepActionsDefaultValue } from '../../../rule_creation/components/step_rule_actions';
import type { FormHook } from '../../../../shared_imports';
import type { ScheduleStepRule } from '../../../common/types';

describe('StepScheduleRule', () => {
  const TestComp = ({
    setFormRef,
    scheduleStepDefault = defaultSchedule,
    isFullSchedule = false,
  }: {
    setFormRef: (form: FormHook<ScheduleStepRule, ScheduleStepRule>) => void;
    scheduleStepDefault?: ScheduleStepRule;
    isFullSchedule?: boolean;
  }) => {
    const { scheduleStepForm } = useRuleForms({
      defineStepDefault: stepDefineDefaultValue,
      aboutStepDefault: stepAboutDefaultValue,
      scheduleStepDefault,
      actionsStepDefault: stepActionsDefaultValue,
    });

    setFormRef(scheduleStepForm);

    return (
      <StepScheduleRule isLoading={false} form={scheduleStepForm} isFullSchedule={isFullSchedule} />
    );
  };
  it('renders correctly', () => {
    const wrapper = mount(<TestComp setFormRef={() => {}} />, {
      wrappingComponent: TestProviders as EnzymeComponentType<{}>,
    });

    expect(wrapper.find('Form[data-test-subj="stepScheduleRule"]')).toHaveLength(1);
  });

  it('renders the additional look-back time and no "to" field by default', () => {
    const wrapper = mount(<TestComp setFormRef={() => {}} />, {
      wrappingComponent: TestProviders as EnzymeComponentType<{}>,
    });

    expect(wrapper.find('input[data-test-subj="interval"]')).toHaveLength(2);
    expect(
      wrapper.find('input[data-test-subj="detectionEngineStepScheduleRuleFromDateMath"]')
    ).toHaveLength(0);
    expect(
      wrapper.find('input[data-test-subj="detectionEngineStepScheduleRuleToDateMath"]')
    ).toHaveLength(0);
  });

  describe('when "isFullSchedule" is true', () => {
    const fullSchedule: ScheduleStepRule = { interval: '5m', from: 'now-15m', to: 'now-1m' };
    let form: FormHook<ScheduleStepRule, ScheduleStepRule>;

    beforeEach(() => {
      mount(
        <TestComp
          setFormRef={(formRef) => {
            form = formRef;
          }}
          scheduleStepDefault={fullSchedule}
          isFullSchedule
        />,
        { wrappingComponent: TestProviders as EnzymeComponentType<{}> }
      );
    });

    it('keeps "from" and "to" of the rule in the form data', () => {
      expect(form.getFormData()).toEqual(fullSchedule);
    });

    it('is invalid when "to" is not a date math expression', async () => {
      let isValid: boolean | undefined;
      await act(async () => {
        form.setFieldValue('to', 'not date math');
        isValid = await form.validate();
      });

      expect(isValid).toBe(false);
    });
  });

  it('renders correctly if isReadOnlyView', () => {
    const wrapper = shallow(
      <StepScheduleRuleReadOnly
        addPadding={false}
        defaultValues={getStepScheduleDefaultValue('query')}
        descriptionColumns="singleSplit"
      />
    );

    expect(wrapper.find('StepContentWrapper')).toHaveLength(1);
  });
});
