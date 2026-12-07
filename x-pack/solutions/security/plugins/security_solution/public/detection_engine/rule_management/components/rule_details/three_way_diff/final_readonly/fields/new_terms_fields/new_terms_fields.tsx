/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { NewTermsFields as NewTermsFieldsType } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';
import { NewTermsFields } from '../../../../rule_definition_section';

interface NewTermsFieldsReadOnlyProps {
  newTermsFields: NewTermsFieldsType;
}

export function NewTermsFieldsReadOnly({ newTermsFields }: NewTermsFieldsReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.NEW_TERMS_FIELDS_FIELD_LABEL,
          description: <NewTermsFields newTermsFields={newTermsFields} />,
        },
      ]}
    />
  );
}
