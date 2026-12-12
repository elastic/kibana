/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import type { ESQLValue } from '@kbn/entity-inventory-plugin/common';
import { EmptyCellValue } from './entity_table_cells';

export const BADGE_CELL_VALUE_TEST_SUBJ = 'entityInventoryBadgeCellValue';

const toBadgeTexts = (value: ESQLValue | undefined): string[] => {
  const items = Array.isArray(value) ? value : [value];
  return items.flatMap((item) => (item === null || item === undefined ? [] : [String(item)]));
};

/** Shows each present value of a cell as a hollow badge, or the placeholder when there is none. */
export const BadgeCell = ({ value }: { value: ESQLValue | undefined }) => {
  const texts = toBadgeTexts(value);

  if (texts.length === 0) {
    return <EmptyCellValue />;
  }

  return (
    <>
      {texts.map((text, index) => (
        <EuiBadge
          key={`${index}-${text}`}
          color="hollow"
          data-test-subj={BADGE_CELL_VALUE_TEST_SUBJ}
        >
          {text}
        </EuiBadge>
      ))}
    </>
  );
};
