/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import type { FormValues } from '../types';
import { useRuleFormMeta, useRuleFormServices } from '../contexts';
import { validateTags } from './tags_field';
import { RoutingTagsInput } from './routing_tags_input';

export const RoutingTagsField = () => {
  const { control } = useFormContext<FormValues>();
  const { layout } = useRuleFormMeta();
  const { http } = useRuleFormServices();

  return (
    <Controller
      name="metadata.routingTags"
      control={control}
      rules={{ validate: validateTags }}
      render={({ field, fieldState: { error } }) => (
        <RoutingTagsInput
          http={http}
          value={field.value ?? []}
          onChange={field.onChange}
          onBlur={field.onBlur}
          error={error?.message}
          compressed={layout === 'flyout'}
          data-test-subj="ruleRoutingTagsInput"
        />
      )}
    />
  );
};
