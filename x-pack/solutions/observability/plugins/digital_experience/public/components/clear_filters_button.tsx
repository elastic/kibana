/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';

/**
 * The button that clears the filters of a page. In a toolbar it stays, disabled while there is
 * nothing to clear, so the row does not move when a filter is set.
 */
export function ClearFiltersButton({
  onClear,
  isDisabled = false,
  ebtElement,
  'data-test-subj': dataTestSubj,
}: {
  onClear: () => void;
  isDisabled?: boolean;
  /** Names the button in click telemetry. */
  ebtElement: string;
  'data-test-subj': string;
}) {
  return (
    <EuiButtonEmpty
      data-test-subj={dataTestSubj}
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
        element: ebtElement,
      })}
      size="xs"
      iconType="cross"
      isDisabled={isDisabled}
      onClick={onClear}
    >
      {i18n.translate('xpack.digitalExperience.filterPills.clearButtonLabel', {
        defaultMessage: 'Clear filters',
      })}
    </EuiButtonEmpty>
  );
}
