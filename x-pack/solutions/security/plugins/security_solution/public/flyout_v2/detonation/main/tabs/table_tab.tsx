/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { FieldsTable } from '../../../entity/generic/main/components/fields_table';
import { DETONATION_DEFAULT_PINNED_FIELDS, DETONATION_DOCUMENT } from '../../report_document';

export const DETONATION_TABLE_TAB_TEST_ID = 'detonationTableTab';
const TABLE_STORAGE_KEY = 'securitySolution.flyoutV2.detonation.tableTabPins';

/**
 * Table tab of the detonation report flyout: every field of the report with its value, filterable
 * and with the option to pin fields to the top, like the Table tab of the alert flyout.
 */
export const TableTab = memo(() => (
  <div data-test-subj={DETONATION_TABLE_TAB_TEST_ID}>
    <FieldsTable
      document={DETONATION_DOCUMENT}
      tableStorageKey={TABLE_STORAGE_KEY}
      defaultPinnedFields={DETONATION_DEFAULT_PINNED_FIELDS}
    />
  </div>
));

TableTab.displayName = 'TableTab';
