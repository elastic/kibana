/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiFieldSearch, EuiFormRow } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { validateKql } from './active_alert_fields';

const SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.searchPlaceholder',
  { defaultMessage: 'Filter alerts using KQL, e.g. service.name: checkout' }
);

const SEARCH_LABEL = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.searchLabel', {
  defaultMessage: 'Filter active alerts',
});

const SEARCH_SYNTAX_ERROR = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.searchSyntaxError',
  { defaultMessage: 'Invalid KQL syntax. Fix the query and press Enter to filter.' }
);

export interface ActiveAlertsSearchProps {
  /** Called with a query that parses, or an empty string to clear. */
  onSearch: (queryString: string) => void;
}

/** A KQL filter for the alerts list. An invalid query is flagged and never applied. */
export function ActiveAlertsSearch({ onSearch }: ActiveAlertsSearchProps) {
  const [value, setValue] = useState('');
  const isInvalid = !validateKql(value).isValid;

  return (
    <EuiFormRow
      fullWidth
      isInvalid={isInvalid}
      error={isInvalid ? SEARCH_SYNTAX_ERROR : undefined}
      data-test-subj="nightshiftHomepageV2ActiveAlertsSearchRow"
    >
      <EuiFieldSearch
        fullWidth
        compressed
        isClearable
        isInvalid={isInvalid}
        value={value}
        placeholder={SEARCH_PLACEHOLDER}
        aria-label={SEARCH_LABEL}
        onChange={(event) => {
          setValue(event.target.value);
          // Clearing applies at once; a typed query waits for Enter.
          if (event.target.value === '') {
            onSearch('');
          }
        }}
        onSearch={(searchValue) => {
          if (validateKql(searchValue).isValid) {
            onSearch(searchValue.trim());
          }
        }}
        data-test-subj="nightshiftHomepageV2ActiveAlertsSearch"
      />
    </EuiFormRow>
  );
}
