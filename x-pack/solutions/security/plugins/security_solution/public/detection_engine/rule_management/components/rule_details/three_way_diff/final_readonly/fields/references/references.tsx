/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { RuleReferenceArray } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';
import { References } from '../../../../rule_about_section';
import { EmptyFieldValuePlaceholder } from '../../empty_field_value_placeholder';

interface ReferencesReadOnlyProps {
  references: RuleReferenceArray;
}

export function ReferencesReadOnly({ references }: ReferencesReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.REFERENCES_FIELD_LABEL,
          description: references.length ? (
            <References references={references} />
          ) : (
            <EmptyFieldValuePlaceholder />
          ),
        },
      ]}
    />
  );
}
