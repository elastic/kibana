/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiIcon, EuiTextColor, useEuiFontSize } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { useFormatters } from '../../../hooks/use_formatters';
import { formatChange, type FormattedChange } from '../../../utils/compared_value';

const FROM_ZERO_LABEL = i18n.translate('xpack.digitalExperience.errors.change.fromZero', {
  defaultMessage: 'From 0',
});

const changeColor = (change: FormattedChange | null) => {
  if (!change) {
    return 'primary';
  }
  if (change.isNegligible) {
    return 'subdued';
  }
  return change.direction > 0 ? 'danger' : 'success';
};

export function ErrorChange({ current, previous }: { current: number; previous: number }) {
  const formatters = useFormatters();
  const font = useEuiFontSize('xs');
  const change = formatChange(
    { value: current, previous, delta: current - previous },
    'relative',
    formatters
  );
  if (!change && current === 0) {
    return <EmptyCellValue />;
  }

  return (
    <EuiTextColor
      color={changeColor(change)}
      css={{ ...font, whiteSpace: 'nowrap' }}
      title={i18n.translate('xpack.digitalExperience.errors.change.previous', {
        defaultMessage: 'Previous period: {previous}',
        values: { previous: formatters.formatNumber(previous) },
      })}
    >
      {change && change.direction !== 0 && (
        <EuiIcon type={change.direction > 0 ? 'sortUp' : 'sortDown'} size="s" aria-hidden={true} />
      )}
      {change?.label ?? FROM_ZERO_LABEL}
    </EuiTextColor>
  );
}
