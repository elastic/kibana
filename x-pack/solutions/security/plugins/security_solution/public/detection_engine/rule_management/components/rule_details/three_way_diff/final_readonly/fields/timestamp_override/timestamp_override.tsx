/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { TimestampOverrideObject } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';
import { TimestampOverride } from '../../../../rule_about_section';
import { EmptyFieldValuePlaceholder } from '../../empty_field_value_placeholder';

interface TimestampOverrideReadOnlyProps {
  timestampOverride?: TimestampOverrideObject;
}

export function TimestampOverrideReadOnly({ timestampOverride }: TimestampOverrideReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.TIMESTAMP_OVERRIDE_FIELD_LABEL,
          description: timestampOverride?.field_name ? (
            <TimestampOverride timestampOverride={timestampOverride.field_name} />
          ) : (
            <EmptyFieldValuePlaceholder />
          ),
        },
      ]}
    />
  );
}
