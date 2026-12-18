/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { docLinks: undefined } }),
}));
jest.mock('../../../../components/namespace_combo_box', () => ({
  ...jest.requireActual('../../../../components/namespace_combo_box'),
  NamespaceComboBox: ({
    namespace,
    validationError,
    onNamespaceChange,
    helpTextAsTooltip,
    tooltipContent,
    'data-test-subj': dataTestSubj,
  }: {
    namespace?: string;
    validationError?: string[] | null;
    onNamespaceChange: (ns: string) => void;
    helpTextAsTooltip?: boolean;
    tooltipContent?: string;
    'data-test-subj'?: string;
  }) => (
    <div
      data-help-as-tooltip={String(!!helpTextAsTooltip)}
      data-tooltip-content={tooltipContent ?? ''}
    >
      <input
        data-test-subj={dataTestSubj}
        value={namespace ?? ''}
        onChange={(e) => onNamespaceChange(e.target.value)}
      />
      {validationError?.map((e) => (
        <span key={e} data-test-subj="namespaceError">
          {e}
        </span>
      ))}
    </div>
  ),
}));

import { InstanceNamespaceField, getNamespaceError } from './instance_namespace_field';

function renderField(props: Partial<React.ComponentProps<typeof InstanceNamespaceField>> = {}) {
  const onChange = jest.fn();
  render(
    <I18nProvider>
      <InstanceNamespaceField namespace="" onChange={onChange} {...props} />
    </I18nProvider>
  );
  return { onChange };
}

describe('getNamespaceError', () => {
  it('accepts an empty namespace so the policy inherits one', () => {
    expect(getNamespaceError('')).toBeUndefined();
  });

  it('rejects an uppercase namespace', () => {
    expect(getNamespaceError('Prod')).toBe('Namespace must be lowercase');
  });

  it('rejects a hyphenated namespace', () => {
    expect(getNamespaceError('prod-eu')).toBe('Namespace contains invalid characters');
  });
});

describe('InstanceNamespaceField', () => {
  it('reports the typed namespace', () => {
    const { onChange } = renderField();
    fireEvent.change(screen.getByTestId('serviceSettings-namespaceField'), {
      target: { value: 'prod' },
    });
    expect(onChange).toHaveBeenCalledWith('prod');
  });

  it('shows the validation error for an invalid namespace', () => {
    renderField({ namespace: 'Prod' });
    expect(screen.getByTestId('namespaceError')).toHaveTextContent('Namespace must be lowercase');
  });

  it('shows the help text as a tooltip next to the label', () => {
    renderField();
    expect(screen.getByTestId('serviceSettings-namespaceField').parentElement).toHaveAttribute(
      'data-help-as-tooltip',
      'true'
    );
  });

  it('keeps the default tooltip text for the global namespace', () => {
    renderField();
    expect(screen.getByTestId('serviceSettings-namespaceField').parentElement).toHaveAttribute(
      'data-tooltip-content',
      ''
    );
  });

  it('says an empty namespace uses the global one for a duplicate', () => {
    renderField({ emptyUsesGlobal: true });
    expect(
      screen.getByTestId('serviceSettings-namespaceField').parentElement?.dataset.tooltipContent
    ).toContain('Leave empty to use the global namespace');
  });

  it('shows the note under the field', () => {
    renderField({ note: 'Existing data stays in the old namespace.' });
    expect(screen.getByTestId('serviceSettings-namespaceField-note')).toHaveTextContent(
      'Existing data stays in the old namespace.'
    );
  });

  it('shows each note as its own paragraph', () => {
    renderField({ note: ['First note.', 'Second note.'] });
    expect(
      screen.getByTestId('serviceSettings-namespaceField-note').querySelectorAll('p')
    ).toHaveLength(2);
  });

  it('shows no note by default', () => {
    renderField();
    expect(screen.queryByTestId('serviceSettings-namespaceField-note')).not.toBeInTheDocument();
  });
});
