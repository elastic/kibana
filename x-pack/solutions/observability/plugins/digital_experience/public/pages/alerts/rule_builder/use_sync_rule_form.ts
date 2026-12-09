/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';
import { useFormContext, type UseFormGetValues } from 'react-hook-form';
import { recoveryStrategy, type CreateRuleData } from '@kbn/alerting-v2-schemas';
import type { FormValues, RuleBuilderStepProps } from '@kbn/alerting-v2-rule-form';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../../common/types/alerts';

interface GeneratedValues {
  isNewRule: boolean;
  name: string;
  description: string;
  every: string;
  lookback: string;
  noData: string;
}

// Kept per form rather than per mount, as the step remounts when the user steps back to it.
const generatedValuesByForm = new WeakMap<object, { current: GeneratedValues }>();

const getGeneratedValues = (
  control: object,
  getValues: UseFormGetValues<FormValues>
): { current: GeneratedValues } => {
  const existing = generatedValuesByForm.get(control);
  if (existing) {
    return existing;
  }
  const created = {
    current: {
      // A rule being edited already has its query, so its settings are the user's.
      isNewRule: getValues('query.base') === '',
      name: '',
      description: '',
      // The form's own schedule defaults count as generated, so the template's replace them.
      every: getValues('schedule.every'),
      lookback: getValues('schedule.lookback'),
      noData: JSON.stringify(getValues('noData') ?? null),
    },
  };
  generatedValuesByForm.set(control, created);
  return created;
};

interface SyncRuleFormOptions {
  rule: CreateRuleData | null;
  queryCommitted: boolean;
  dispatch: RuleBuilderStepProps['dispatch'];
}

/**
 * Writes the rule the builder generates into the rule form: the query, grouping and custom
 * recovery always; the name, description and schedule only while the user hasn't changed them,
 * and the no-data handling and routing tags only on a new rule the user hasn't changed. Signal
 * rules get the whole query and none of the alert lifecycle settings.
 */
export const useSyncRuleForm = ({ rule, queryCommitted, dispatch }: SyncRuleFormOptions): void => {
  const { control, getValues, setValue, watch } = useFormContext<FormValues>();
  const [generated] = useState(() => getGeneratedValues(control, getValues));
  const { isNewRule } = generated.current;
  const isAlert = watch('kind') === 'alert';

  useEffect(() => {
    if (isAlert && isNewRule && (getValues('metadata.routingTags') ?? []).length === 0) {
      setValue('metadata.routingTags', [DIGITAL_EXPERIENCE_ALERT_TAG]);
    }
  }, [isAlert, isNewRule, getValues, setValue]);

  useEffect(() => {
    if (!rule) {
      if (queryCommitted) {
        dispatch({ type: 'INVALIDATE_QUERY' });
      }
      return;
    }

    const segment = rule.query.breach?.segment ?? '';
    setValue(
      'query',
      isAlert
        ? { base: rule.query.base, breach: { segment } }
        : {
            base: segment ? `${rule.query.base}\n| ${segment}` : rule.query.base,
            breach: { segment: '' },
          }
    );
    setValue('timeField', rule.time_field);
    setValue('grouping', rule.grouping);

    if (isAlert && rule.recovery?.strategy === recoveryStrategy.condition) {
      setValue('recovery', rule.recovery);
    }

    const replaceIfGenerated = (
      key: 'name' | 'description' | 'every' | 'lookback' | 'noData',
      current: string,
      next: string,
      write: (value: string) => void
    ) => {
      if (!current || current === generated.current[key]) {
        write(next);
      }
      generated.current[key] = next;
    };
    const description = rule.metadata.description ?? '';
    replaceIfGenerated('name', getValues('metadata.name'), rule.metadata.name, (value) =>
      setValue('metadata.name', value)
    );
    replaceIfGenerated(
      'description',
      getValues('metadata.description') ?? '',
      description,
      (value) => setValue('metadata.description', value)
    );
    if (isNewRule) {
      replaceIfGenerated('every', getValues('schedule.every'), rule.schedule.every, (value) =>
        setValue('schedule.every', value)
      );
      if (rule.schedule.lookback) {
        replaceIfGenerated(
          'lookback',
          getValues('schedule.lookback'),
          rule.schedule.lookback,
          (value) => setValue('schedule.lookback', value)
        );
      }
      const { no_data: noData } = rule;
      if (isAlert && noData) {
        replaceIfGenerated(
          'noData',
          JSON.stringify(getValues('noData') ?? null),
          JSON.stringify(noData),
          () => setValue('noData', noData)
        );
      }
    }

    if (!queryCommitted) {
      dispatch({ type: 'COMMIT_QUERY' });
    }
  }, [rule, isAlert, isNewRule, generated, queryCommitted, dispatch, getValues, setValue]);
};

/** Writes only the custom recovery the builder generates, as the Outcome step owns nothing else. */
export const useSyncRuleRecovery = (recovery: CreateRuleData['recovery'] | undefined): void => {
  const { getValues, setValue } = useFormContext<FormValues>();
  const syncStarted = useRef(false);

  useEffect(() => {
    if (recovery?.strategy !== recoveryStrategy.condition) {
      return;
    }
    // The first sync only normalizes the stored segment; later ones follow the user's edits.
    const shouldDirty = syncStarted.current;
    syncStarted.current = true;
    const current = getValues('recovery');
    if (current?.strategy !== recoveryStrategy.condition || current.segment === recovery.segment) {
      return;
    }
    setValue('recovery', recovery, { shouldDirty });
  }, [recovery, getValues, setValue]);
};
