/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, within } from '@testing-library/react';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import { MappingEditor } from './mapping_editor';
import type { MappingEditorValue } from './mapping_editor';

const docLinksMock = {
  links: {
    elasticsearch: {
      mappingKeyword: 'https://docs.example/keyword',
      mappingBoolean: 'https://docs.example/boolean',
      mappingIp: 'https://docs.example/ip',
      mappingDate: 'https://docs.example/date',
      mappingUnsignedLong: 'https://docs.example/unsigned_long',
      mappingNumber: 'https://docs.example/number',
    },
    dataFederation: {},
  },
} as unknown as DocLinksStart;

describe('MappingEditor', () => {
  it('does not clear the draft name when a reserved field name is submitted', () => {
    const Wrapper = () => {
      const [value, setValue] = React.useState<MappingEditorValue>({ dynamic: true, fields: [] });

      return (
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <MappingEditor
                value={value}
                onChange={setValue}
                reservedFieldNames={['@timestamp']}
              />
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      );
    };

    const { getByTestId, getByText } = render(<Wrapper />);

    fireEvent.click(getByTestId('dataFederationMappingEditorAddField'));

    fireEvent.change(getByTestId('dataFederationMappingEditorFieldName'), {
      target: { value: '@timestamp' },
    });

    fireEvent.click(getByTestId('dataFederationMappingEditorDraftAddField'));

    expect(getByText('This field name is reserved.')).toBeInTheDocument();

    // Draft field value remains.
    expect((getByTestId('dataFederationMappingEditorFieldName') as HTMLInputElement).value).toBe(
      '@timestamp'
    );
  });

  it('does not apply edits until Update is clicked', () => {
    const Wrapper = () => {
      const [value, setValue] = useState<MappingEditorValue>({
        dynamic: true,
        fields: [
          {
            id: 'field-1',
            name: 'foo',
            path: '',
            type: 'keyword',
            format: '',
          },
        ],
      });

      return (
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <MappingEditor
                value={value}
                onChange={(next) =>
                  setValue((prev) =>
                    typeof next === 'function'
                      ? (next as (p: MappingEditorValue) => MappingEditorValue)(prev)
                      : next
                  )
                }
              />
              <div data-test-subj="mappingEditorValueJson">{JSON.stringify(value)}</div>
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      );
    };

    const { getByTestId } = render(<Wrapper />);

    // Enter edit mode for the first field.
    fireEvent.click(getByTestId('dataFederationMappingEditorEditField'));

    // Change name while editing.
    fireEvent.change(getByTestId('dataFederationMappingEditorFieldName'), {
      target: { value: 'bar' },
    });

    // Underlying mapping value should not change until Update.
    expect(getByTestId('mappingEditorValueJson').textContent).toContain('"name":"foo"');

    fireEvent.click(getByTestId('dataFederationMappingEditorUpdateField'));

    expect(getByTestId('mappingEditorValueJson').textContent).toContain('"name":"bar"');
  });

  it('prompts to confirm before removing a field', () => {
    const Wrapper = () => {
      const [value, setValue] = React.useState<MappingEditorValue>({ dynamic: true, fields: [] });

      return (
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <MappingEditor value={value} onChange={setValue} />
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      );
    };

    const { getAllByTestId, getByTestId, getByText, queryByText } = render(<Wrapper />);

    fireEvent.click(getByTestId('dataFederationMappingEditorAddField'));
    fireEvent.change(getByTestId('dataFederationMappingEditorFieldName'), {
      target: { value: 'foo' },
    });
    fireEvent.click(getByTestId('dataFederationMappingEditorDraftAddField'));

    expect(getByText('foo')).toBeInTheDocument();

    fireEvent.click(getAllByTestId('dataFederationMappingEditorRemoveField')[0]);
    const modal = getByTestId('dataFederationMappingEditorConfirmRemoveFieldModal');
    expect(modal).toBeInTheDocument();

    fireEvent.click(within(modal).getByText('Cancel'));
    expect(getByText('foo')).toBeInTheDocument();

    fireEvent.click(getAllByTestId('dataFederationMappingEditorRemoveField')[0]);
    const modal2 = getByTestId('dataFederationMappingEditorConfirmRemoveFieldModal');
    fireEvent.click(within(modal2).getByText('Remove field'));

    expect(queryByText('foo')).toBeNull();
  });

  it('shows the validation callout below the fields after an invalid field is submitted', () => {
    const Wrapper = () => {
      const [value, setValue] = useState<MappingEditorValue>({
        dynamic: false,
        fields: [
          { id: 'field-1', name: 'status_code', path: 'status', type: 'integer', format: '' },
          { id: 'field-2', name: 'status_code', path: 'http_status', type: 'keyword', format: '' },
        ],
      });

      return (
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <MappingEditor value={value} onChange={setValue} />
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      );
    };

    const { getAllByTestId, getByTestId, getByText, queryByTestId } = render(<Wrapper />);

    expect(queryByTestId('dataFederationMappingEditorValidationError')).toBeNull();

    fireEvent.click(getAllByTestId('dataFederationMappingEditorEditField')[0]);
    fireEvent.click(getByTestId('dataFederationMappingEditorUpdateField'));

    expect(getByText('Names must be unique.')).toBeInTheDocument();
    const testSubjsInDocumentOrder = Array.from(
      document.querySelectorAll(
        '[data-test-subj="dataFederationMappingEditorField"], [data-test-subj="dataFederationMappingEditorValidationError"]'
      ),
      (element) => element.getAttribute('data-test-subj')
    );
    expect(testSubjsInDocumentOrder).toEqual([
      'dataFederationMappingEditorField',
      'dataFederationMappingEditorField',
      'dataFederationMappingEditorValidationError',
    ]);
  });

  describe('when importing the inferred schema maps every field', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const renderEditor = (initialFields: MappingEditorValue['fields'] = []) => {
      const Wrapper = () => {
        const [value, setValue] = useState<MappingEditorValue>({
          dynamic: true,
          fields: initialFields,
        });

        return (
          <I18nProvider>
            <EuiProvider>
              <KibanaContextProvider services={{ docLinks: docLinksMock }}>
                <MappingEditor
                  value={value}
                  onChange={setValue}
                  datasetFormat="csv"
                  previewMode="integrated-import-mapped"
                />
              </KibanaContextProvider>
            </EuiProvider>
          </I18nProvider>
        );
      };
      return render(<Wrapper />);
    };

    const confirmBulkRemove = ({ getByTestId }: ReturnType<typeof renderEditor>) => {
      fireEvent.click(getByTestId('dataFederationMappedFieldsDeleteSelected'));
      fireEvent.click(
        within(getByTestId('dataFederationMappingEditorConfirmBulkRemoveModal')).getByText('Delete')
      );
    };

    it('maps every inferred field on import and removes them all when all are selected', () => {
      const editor = renderEditor();
      const { getAllByTestId, getByTestId, queryAllByTestId, queryByTestId } = editor;

      fireEvent.click(getByTestId('dataFederationMappingEditorAddFieldMenu'));
      fireEvent.click(getByTestId('dataFederationMappingEditorPreviewInferredSchema'));
      act(() => {
        jest.runAllTimers();
      });

      expect(getAllByTestId('dataFederationMappingEditorField').length).toBeGreaterThan(0);
      expect(queryByTestId('dataFederationInferredFieldsSection')).toBeNull();

      fireEvent.click(getByTestId('dataFederationMappedFieldsSelectAll'));
      confirmBulkRemove(editor);

      expect(queryAllByTestId('dataFederationMappingEditorField')).toHaveLength(0);
    });

    it('removes only the selected mapped fields', () => {
      const editor = renderEditor(
        ['a', 'b', 'c'].map((name) => ({
          id: `field-${name}`,
          name,
          path: '',
          type: 'keyword',
          format: '',
        }))
      );
      const { getAllByTestId, queryByText } = editor;

      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[0]);
      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[1]);
      confirmBulkRemove(editor);

      expect(getAllByTestId('dataFederationMappingEditorField')).toHaveLength(1);
      expect(queryByText('a')).toBeNull();
      expect(queryByText('c')).toBeInTheDocument();
    });

    it('filters the mapped fields by search and selects only the visible ones', () => {
      const editor = renderEditor(
        ['alpha', 'beta', 'alphabet'].map((name) => ({
          id: `field-${name}`,
          name,
          path: '',
          type: 'keyword',
          format: '',
        }))
      );
      const { getAllByTestId, getByTestId, queryByText } = editor;

      fireEvent.change(getByTestId('dataFederationMappedFieldsSearch'), {
        target: { value: 'ALPHA' },
      });

      expect(getAllByTestId('dataFederationMappingEditorField')).toHaveLength(2);
      expect(queryByText('beta')).toBeNull();

      fireEvent.click(getByTestId('dataFederationMappedFieldsSelectAll'));
      confirmBulkRemove(editor);

      fireEvent.change(getByTestId('dataFederationMappedFieldsSearch'), { target: { value: '' } });
      expect(getAllByTestId('dataFederationMappingEditorField')).toHaveLength(1);
      expect(queryByText('beta')).toBeInTheDocument();
    });
  });
});
