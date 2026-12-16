/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { Moment } from 'moment';
import { EuiDatePicker, useEuiTheme } from '@elastic/eui';

interface TimePickerPopoverProps {
  position: { top?: number; left?: number };
  popoverRef: Ref<HTMLDivElement>;
  selectedDate: Moment;
  onDateChange: (date: Moment) => void;
  onDateSelect: (date: Moment) => void;
}

export const TimePickerPopover = ({
  position,
  popoverRef,
  selectedDate,
  onDateChange,
  onDateSelect,
}: TimePickerPopoverProps) => {
  const { euiTheme } = useEuiTheme();

  if (Object.keys(position).length === 0) {
    return null;
  }

  return createPortal(
    <div
      tabIndex={0}
      style={{
        ...position,
        backgroundColor: euiTheme.colors.emptyShade,
        borderRadius: euiTheme.border.radius.small,
        position: 'absolute',
        overflow: 'auto',
        zIndex: euiTheme.levels.modal,
        border: euiTheme.border.thin,
      }}
      ref={popoverRef}
      data-test-subj="ESQLEditor-timepicker-popover"
    >
      <EuiDatePicker
        selected={selectedDate}
        autoFocus
        onChange={(date) => {
          if (date) {
            onDateChange(date);
          }
        }}
        onSelect={(date, event) => {
          if (date && event) {
            onDateSelect(date);
          }
        }}
        inline
        showTimeSelect={true}
        shadow={true}
      />
    </div>,
    document.body
  );
};
