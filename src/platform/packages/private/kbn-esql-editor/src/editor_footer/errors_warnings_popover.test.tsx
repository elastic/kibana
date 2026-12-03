/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { MonacoMessage } from '@kbn/code-editor';
import { ErrorsWarningsFooterPopover } from './errors_warnings_popover';
import { getNoTimeFieldWarning, NO_TIME_FIELD_EXAMPLE } from '../no_time_field_warning';

// The test environment renders a bare code block: expose what the popover asks of it
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiCodeBlock: ({
    children,
    language,
    isCopyable,
    'data-test-subj': dataTestSubj,
  }: {
    children: React.ReactNode;
    language?: string;
    isCopyable?: boolean;
    'data-test-subj'?: string;
  }) => (
    <pre
      data-test-subj={dataTestSubj}
      data-language={language}
      data-copyable={String(Boolean(isCopyable))}
    >
      {children}
    </pre>
  ),
}));

const otherWarning: MonacoMessage = {
  message: 'a warning from ES',
  code: 'warningFromES',
  startColumn: 1,
  startLineNumber: 3,
  endColumn: 5,
  endLineNumber: 3,
  severity: 4,
};

describe('ErrorsWarningsFooterPopover', () => {
  const renderPopover = (items: MonacoMessage[]) =>
    render(
      <ErrorsWarningsFooterPopover
        isPopoverOpen
        items={items}
        type="warning"
        setIsPopoverOpen={jest.fn()}
        onErrorClick={jest.fn()}
      />
    );

  it('shows the example of the no time field warning as code', () => {
    renderPopover([getNoTimeFieldWarning()]);

    expect(screen.getByTestId('ESQLEditor-noTimeFieldExample')).toHaveTextContent(
      NO_TIME_FIELD_EXAMPLE
    );
  });

  it('shows the example as copyable ES|QL, without its row being a button', () => {
    renderPopover([getNoTimeFieldWarning()]);
    const example = screen.getByTestId('ESQLEditor-noTimeFieldExample');

    expect(example).toHaveAttribute('data-language', 'esql');
    expect(example).toHaveAttribute('data-copyable', 'true');
    expect(example.closest('dd')).not.toHaveAttribute('role', 'button');
  });

  it('shows no code for other warnings, and their row is a button', () => {
    renderPopover([otherWarning]);

    expect(screen.getByText('a warning from ES')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLEditor-noTimeFieldExample')).not.toBeInTheDocument();
    const content = within(screen.getByTestId('ESQLEditor-errors-warnings-content'));
    expect(content.getAllByRole('button')).toHaveLength(1);
  });

  it('moves the cursor to the line of a warning when its row is clicked', () => {
    const onErrorClick = jest.fn();
    render(
      <ErrorsWarningsFooterPopover
        isPopoverOpen
        items={[otherWarning, getNoTimeFieldWarning()]}
        type="warning"
        setIsPopoverOpen={jest.fn()}
        onErrorClick={onErrorClick}
      />
    );

    fireEvent.click(screen.getByText('a warning from ES'));
    expect(onErrorClick).toHaveBeenCalledWith(otherWarning);

    fireEvent.click(screen.getByText('Line 1'));
    expect(onErrorClick).toHaveBeenCalledTimes(1);
  });

  it('keeps the line of every warning', () => {
    renderPopover([otherWarning, getNoTimeFieldWarning()]);

    expect(screen.getByText('Line 3')).toBeInTheDocument();
    expect(screen.getByText('Line 1')).toBeInTheDocument();
  });
});
