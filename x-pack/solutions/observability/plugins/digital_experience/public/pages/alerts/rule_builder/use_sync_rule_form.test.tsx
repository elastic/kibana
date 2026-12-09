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
import { buildAlertRuleData, buildAlertRuleRecovery } from '../../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../../common/types/alerts';
import { useSyncRuleForm, useSyncRuleRecovery } from './use_sync_rule_form';

const webVitalRule = buildAlertRuleData({ templateId: 'web_vital', serviceName: 'otel-shop' });
const trafficDropRule = buildAlertRuleData({
  templateId: 'traffic_drop',
  serviceName: 'otel-shop',
});

const Sync = ({ rule }: { rule: CreateRuleData }) => {
  useSyncRuleForm({ rule, queryCommitted: true, dispatch: jest.fn() });
  return null;
};

const renderForm = ({
  kind = 'alert',
  tags = [],
}: { kind?: FormValues['kind']; tags?: string[] } = {}) => {
  let form: UseFormReturn<FormValues> | undefined;
  const Harness = ({ rule, isStepMounted }: { rule: CreateRuleData; isStepMounted: boolean }) => {
    const methods = useForm<FormValues>({
      defaultValues: {
        kind,
        query: { base: '', breach: { segment: '' } },
        schedule: { every: '1m', lookback: '5m' },
        metadata: { name: '', tags, routingTags: [] },
        ...(kind === 'alert' ? { noData: { strategy: 'ignore' } } : {}),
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

  it('routes a new alert rule to the default tag and leaves its tags to the user', () => {
    const { getForm } = renderForm({ tags: ['team-a'] });

    expect(getForm().getValues('metadata.routingTags')).toEqual([DIGITAL_EXPERIENCE_ALERT_TAG]);
    expect(getForm().getValues('metadata.tags')).toEqual(['team-a']);
  });

  it('gives a signal rule the whole query and none of the alert lifecycle settings', () => {
    const rule = buildAlertRuleData({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      recoveryThreshold: 3000,
    });
    const { getForm, rerender } = renderForm({ kind: 'signal' });
    rerender(rule);

    expect(getForm().getValues('query')).toEqual({
      base: `${rule.query.base}\n| ${rule.query.breach?.segment}`,
      breach: { segment: '' },
    });
    expect(getForm().getValues('metadata.routingTags')).toEqual([]);
    expect(getForm().getValues('recovery')).toBeUndefined();
    expect(getForm().getValues('noData')).toBeUndefined();
  });
});

describe('useSyncRuleRecovery', () => {
  const SyncRecovery = ({ recovery }: { recovery: CreateRuleData['recovery'] }) => {
    useSyncRuleRecovery(recovery);
    return null;
  };

  const renderRecovery = (recovery: CreateRuleData['recovery']) => {
    let form: UseFormReturn<FormValues> | undefined;
    const Harness = ({ next }: { next: CreateRuleData['recovery'] }) => {
      const methods = useForm<FormValues>({
        defaultValues: {
          kind: 'alert',
          query: { base: 'FROM logs-*', breach: { segment: 'WHERE value > 1' } },
          metadata: { name: 'Kept', tags: [] },
          recovery: { strategy: 'condition', segment: 'WHERE value <= 1' },
        },
      });
      form = methods;
      return (
        <FormProvider {...methods}>
          <SyncRecovery recovery={next} />
        </FormProvider>
      );
    };
    const { rerender } = render(<Harness next={recovery} />);
    return {
      getForm: () => form as UseFormReturn<FormValues>,
      rerender: (next: CreateRuleData['recovery']) => rerender(<Harness next={next} />),
    };
  };

  it('writes only the custom recovery', () => {
    const recovery = buildAlertRuleRecovery({ templateId: 'web_vital', recoveryThreshold: 3000 });
    const { getForm } = renderRecovery(recovery);

    expect(getForm().getValues('recovery')).toEqual(recovery);
    expect(getForm().getValues('query')).toEqual({
      base: 'FROM logs-*',
      breach: { segment: 'WHERE value > 1' },
    });
    expect(getForm().getValues('metadata.name')).toBe('Kept');
  });

  it('keeps the last valid recovery while the recovery threshold is invalid', () => {
    const recovery = buildAlertRuleRecovery({ templateId: 'web_vital', recoveryThreshold: 3000 });
    const { getForm, rerender } = renderRecovery(recovery);
    rerender(buildAlertRuleRecovery({ templateId: 'web_vital' }));

    expect(getForm().getValues('recovery')).toEqual(recovery);
  });
});
