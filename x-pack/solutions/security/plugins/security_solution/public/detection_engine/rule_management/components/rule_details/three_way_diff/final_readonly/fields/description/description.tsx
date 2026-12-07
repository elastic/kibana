/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { RuleDescription } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';

interface DescriptionReadOnlyProps {
  description: RuleDescription;
}

export function DescriptionReadOnly({ description }: DescriptionReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.DESCRIPTION_FIELD_LABEL,
          description: <Description description={description} />,
        },
      ]}
    />
  );
}

interface DescriptionProps {
  description: RuleDescription;
}

function Description({ description }: DescriptionProps) {
  return <>{description}</>;
}
