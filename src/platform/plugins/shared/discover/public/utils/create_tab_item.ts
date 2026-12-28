/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { v4 as uuid } from 'uuid';
import { i18n } from '@kbn/i18n';
import { getNextTabNumber, type TabItem } from '@kbn/unified-tabs';

const DEFAULT_TAB_LABEL = i18n.translate('discover.defaultTabLabel', {
  defaultMessage: 'Untitled',
});

/** Creates a tab with a new ID and the next available default label. */
export const createTabItem = (allTabs: TabItem[] = []): TabItem => {
  const nextNumber = getNextTabNumber(allTabs, DEFAULT_TAB_LABEL);
  const label = nextNumber ? `${DEFAULT_TAB_LABEL} ${nextNumber}` : DEFAULT_TAB_LABEL;

  return { id: uuid(), label };
};
