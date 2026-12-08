/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import type { FormValues } from '@kbn/alerting-v2-rule-form';
import type { CreateRuleData } from '@kbn/alerting-v2-schemas';
import { buildAlertRuleData } from '../../../../common/alert_templates';
import { useSyncRuleForm } from './use_sync_rule_form';

const webVitalRule = buildAlertRuleData({ templateId: 'web_vital', serviceName: 'otel-shop' });
const trafficDropRule = buildAlertRuleData({
  templateId: 'traffic_drop',
  serviceName: 'otel-shop',
});

const Sync = ({ rule }: { rule: CreateRuleData }) => {
  useSyncRuleForm({ rule, queryCommitted: true, dispatch: jest.fn() });
  return null;
};

const renderForm = () => {
  let form: UseFormReturn<FormValues> | undefined;
  const Harness = ({ rule, isStepMounted }: { rule: CreateRuleData; isStepMounted: boolean }) => {
    const methods = useForm<FormValues>({
      defaultValues: {
        query: { base: '', breach: { segment: '' } },
        schedule: { every: '1m', lookback: '5m' },
        metadata: { name: '', tags: [], routingTags: [] },
        noData: { strategy: 'ignore' },
      },
    });
    form = methods;
    return <FormProvider {...methods}>{isStepMounted && <Sync rule={rule} />}</FormProvider>;
  };
  const { rerender } = render(<Harness rule={trafficDropRule} isStepMounted />);
  return {
    getForm: (): UseFormReturn<FormValues> => {
      if (!form) {
        throw new Error('The form did not render');
      }
      return form;
    },
    rerender: (rule: CreateRuleData, isStepMounted = true) =>
      rerender(<Harness rule={rule} isStepMounted={isStepMounted} />),
  };
};

describe('useSyncRuleForm', () => {
  it('follows the template no-data handling until the user changes it', () => {
    const { getForm, rerender } = renderForm();
    expect(getForm().getValues('noData')).toEqual(trafficDropRule.no_data);

    rerender(webVitalRule);
    expect(getForm().getValues('noData')).toEqual(webVitalRule.no_data);

    getForm().setValue('noData', { strategy: 'alert' });
    rerender(webVitalRule, false);
    rerender(trafficDropRule);
    expect(getForm().getValues('noData')).toEqual({ strategy: 'alert' });
  });

  it('writes a custom recovery', () => {
    const rule = buildAlertRuleData({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      recoveryThreshold: 3000,
    });
    const { getForm, rerender } = renderForm();
    rerender(rule);
    expect(getForm().getValues('recovery')).toEqual(rule.recovery);
  });
});
