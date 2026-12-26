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

import type { SimulatedErrorControls } from '../../prototype_error_states';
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
    dataFederation: { grantReadAccess: 'https://docs.example/grant' },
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

    it('only shows the count in the bulk delete modal, without the field names', () => {
      const { getAllByTestId, getByTestId, queryByText } = renderEditor(
        ['order_id', 'customer_name'].map((name) => ({
          id: `field-${name}`,
          name,
          path: '',
          type: 'keyword',
          format: '',
        }))
      );

      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[0]);
      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[1]);
      fireEvent.click(getByTestId('dataFederationMappedFieldsDeleteSelected'));

      const modal = getByTestId('dataFederationMappingEditorConfirmBulkRemoveModal');
      expect(modal).toHaveTextContent('delete the mappings for 2 fields?');
      expect(within(modal).queryByText('order_id')).toBeNull();
      expect(within(modal).queryByText('customer_name')).toBeNull();
      // The names remain in the field list behind the modal.
      expect(queryByText('order_id')).toBeInTheDocument();
    });

    it('names the field in the modal when a single field is selected', () => {
      const { getAllByTestId, getByTestId } = renderEditor([
        { id: 'field-a', name: 'order_id', path: '', type: 'keyword', format: '' },
        { id: 'field-b', name: 'email', path: '', type: 'keyword', format: '' },
      ]);

      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[0]);
      fireEvent.click(getByTestId('dataFederationMappedFieldsDeleteSelected'));

      expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveModal')).toHaveTextContent(
        'delete the mapping for "order_id"?'
      );
    });

    it('explains that unmapped fields are still inferred when the schema is inferred', () => {
      const { getAllByTestId, getByTestId } = renderEditor([
        { id: 'field-a', name: 'a', path: '', type: 'keyword', format: '' },
        { id: 'field-b', name: 'b', path: '', type: 'keyword', format: '' },
      ]);

      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[0]);
      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[1]);
      fireEvent.click(getByTestId('dataFederationMappedFieldsDeleteSelected'));

      expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveNote')).toHaveTextContent(
        'Fields without a mapping are still inferred at query time.'
      );
    });

    it('explains that unmapped fields are not queryable when the schema is fixed', () => {
      const Wrapper = () => {
        const [value, setValue] = useState<MappingEditorValue>({
          dynamic: false,
          fields: ['a', 'b'].map((name) => ({
            id: `field-${name}`,
            name,
            path: '',
            type: 'keyword' as const,
            format: '',
          })),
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
      const { getAllByTestId, getByTestId } = render(<Wrapper />);

      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[0]);
      fireEvent.click(getAllByTestId('dataFederationMappedFieldSelect')[1]);
      fireEvent.click(getByTestId('dataFederationMappedFieldsDeleteSelected'));

      expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveNote')).toHaveTextContent(
        'Fields without a mapping will no longer be available in queries.'
      );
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
  describe('when importing the inferred schema fails with a simulated error', () => {
    // Latest mapping value held by the test wrapper, to assert it is left untouched.
    const latestMapping: { current: MappingEditorValue | undefined } = { current: undefined };

    beforeEach(() => {
      jest.useFakeTimers();
      latestMapping.current = undefined;
    });
    afterEach(() => jest.useRealTimers());

    const renderEditor = (
      simulatedError: SimulatedErrorControls,
      datasetFormat = 'csv',
      initialFields: MappingEditorValue['fields'] = [],
      { legacyRoot = false }: { legacyRoot?: boolean } = {}
    ) => {
      const Wrapper = ({ controls }: { controls: SimulatedErrorControls }) => {
        const [value, setValue] = useState<MappingEditorValue>({
          dynamic: true,
          fields: initialFields,
        });
        latestMapping.current = value;

        return (
          <I18nProvider>
            <EuiProvider>
              <KibanaContextProvider services={{ docLinks: docLinksMock }}>
                <MappingEditor
                  value={value}
                  onChange={setValue}
                  datasetFormat={datasetFormat}
                  previewMode="integrated-import-mapped"
                  simulatedError={controls}
                />
              </KibanaContextProvider>
            </EuiProvider>
          </I18nProvider>
        );
      };
      const view = render(<Wrapper controls={simulatedError} />, { legacyRoot });
      return {
        ...view,
        setControls: (controls: SimulatedErrorControls) =>
          view.rerender(<Wrapper controls={controls} />),
      };
    };

    type Editor = ReturnType<typeof renderEditor>;

    const importFields = ({ getByTestId }: Editor) => {
      fireEvent.click(getByTestId('dataFederationMappingEditorAddFieldMenu'));
      fireEvent.click(getByTestId('dataFederationMappingEditorPreviewInferredSchema'));
      act(() => {
        jest.runAllTimers();
      });
    };

    const promptId = (id: string) => `createDatasetWizardInferSchemaError-${id}`;

    it.each([
      ['no_data', 'No files found'],
      ['access_denied', 'Access denied'],
      ['unreachable', "Can't reach the data source"],
      ['parse_error', "Files couldn't be read as CSV"],
      ['unknown', 'Something went wrong'],
    ] as const)('shows the %s error where the inferred fields would appear', (id, title) => {
      const editor = renderEditor({ scenario: id, onNavigate: jest.fn() });

      importFields(editor);

      expect(editor.getByTestId(promptId(id))).toHaveTextContent(title);
      expect(editor.queryAllByTestId('dataFederationMappingEditorField')).toHaveLength(0);
      expect(editor.queryByTestId('dataFederationInferredFieldsSection')).toBeNull();
    });

    it('shows the loading state before the error', () => {
      const editor = renderEditor({ scenario: 'unreachable', onNavigate: jest.fn() });

      fireEvent.click(editor.getByTestId('dataFederationMappingEditorAddFieldMenu'));
      fireEvent.click(editor.getByTestId('dataFederationMappingEditorPreviewInferredSchema'));

      expect(editor.getByText('Inferring schema from dataset...')).toBeInTheDocument();
      expect(editor.queryByTestId(promptId('unreachable'))).toBeNull();
    });

    it('keeps failing when retrying while the error is still selected', () => {
      const editor = renderEditor({ scenario: 'unreachable', onNavigate: jest.fn() });
      importFields(editor);

      fireEvent.click(editor.getByTestId('createDatasetWizardInferSchemaErrorRetry'));

      // The retry runs again, so the error is replaced by the loading state until it fails again.
      expect(editor.queryByTestId(promptId('unreachable'))).toBeNull();
      expect(editor.getByText('Inferring schema from dataset...')).toBeInTheDocument();
      act(() => {
        jest.runAllTimers();
      });
      expect(editor.getByTestId(promptId('unreachable'))).toBeInTheDocument();
      expect(editor.queryAllByTestId('dataFederationMappingEditorField')).toHaveLength(0);
    });

    it('imports the fields when retrying after the error was switched off', () => {
      const editor = renderEditor({ scenario: 'access_denied', onNavigate: jest.fn() });
      importFields(editor);
      expect(editor.getByTestId(promptId('access_denied'))).toBeInTheDocument();

      editor.setControls({ scenario: 'none', onNavigate: jest.fn() });
      expect(editor.queryByTestId(promptId('access_denied'))).toBeNull();

      importFields(editor);

      expect(editor.queryAllByTestId('dataFederationMappingEditorField').length).toBeGreaterThan(0);
    });

    it('names the dataset format in the parse error', () => {
      const editor = renderEditor({ scenario: 'parse_error', onNavigate: jest.fn() }, 'parquet');

      importFields(editor);

      expect(editor.getByTestId(promptId('parse_error'))).toHaveTextContent(
        "Files couldn't be read as Parquet"
      );
    });

    it('links to the data source permissions docs when access is denied', () => {
      const editor = renderEditor({ scenario: 'access_denied', onNavigate: jest.fn() });
      importFields(editor);

      expect(
        editor.getByTestId('createDatasetWizardInferSchemaErrorPermissionsLink')
      ).toHaveAttribute('href', 'https://docs.example/grant');
    });

    it('sends the user back to the dataset step to check the path or the data source', () => {
      const noData = { scenario: 'no_data', onNavigate: jest.fn() } as const;
      const editor = renderEditor(noData);
      importFields(editor);

      fireEvent.click(editor.getByTestId('createDatasetWizardInferSchemaErrorCheckPath'));

      expect(noData.onNavigate).toHaveBeenCalledWith('dataset');
    });

    it('keeps the fields that were already mapped', () => {
      const editor = renderEditor({ scenario: 'unreachable', onNavigate: jest.fn() }, 'csv', [
        { id: 'field-a', name: 'a', path: '', type: 'keyword', format: '' },
      ]);

      importFields(editor);

      expect(editor.getByTestId(promptId('unreachable'))).toBeInTheDocument();
      expect(editor.getAllByTestId('dataFederationMappingEditorField')).toHaveLength(1);
    });

    describe.each([
      ['batched updates', false],
      // The management app still mounts with the legacy root, which does not batch the state
      // updates made when the import timer fires.
      ['legacy root (unbatched updates)', true],
    ])('with %s', (_label, legacyRoot) => {
      const existingFields: MappingEditorValue['fields'] = [
        { id: 'field-a', name: 'a', path: '', type: 'keyword', format: '' },
      ];

      it.each(['no_data', 'access_denied', 'unreachable', 'parse_error', 'unknown'] as const)(
        'leaves the mapping exactly as it was when the import fails with %s',
        (scenario) => {
          const editor = renderEditor({ scenario, onNavigate: jest.fn() }, 'csv', existingFields, {
            legacyRoot,
          });
          const before = latestMapping.current;

          importFields(editor);

          expect(editor.getByTestId(promptId(scenario))).toBeInTheDocument();
          expect(latestMapping.current).toEqual(before);
          expect(latestMapping.current).toEqual({ dynamic: true, fields: existingFields });
          expect(editor.getAllByTestId('dataFederationMappingEditorField')).toHaveLength(1);
        }
      );

      it('does not import when the error is selected while the import is still running', () => {
        const editor = renderEditor({ scenario: 'none', onNavigate: jest.fn() }, 'csv', [], {
          legacyRoot,
        });

        fireEvent.click(editor.getByTestId('dataFederationMappingEditorAddFieldMenu'));
        fireEvent.click(editor.getByTestId('dataFederationMappingEditorPreviewInferredSchema'));
        editor.setControls({ scenario: 'unreachable', onNavigate: jest.fn() });
        act(() => {
          jest.runAllTimers();
        });

        expect(latestMapping.current).toEqual({ dynamic: true, fields: [] });
        expect(editor.queryAllByTestId('dataFederationMappingEditorField')).toHaveLength(0);
      });

      it('imports once "No error" is picked and the import is retried', () => {
        const editor = renderEditor(
          { scenario: 'unreachable', onNavigate: jest.fn() },
          'csv',
          existingFields,
          { legacyRoot }
        );
        importFields(editor);
        expect(latestMapping.current?.fields).toEqual(existingFields);

        editor.setControls({ scenario: 'none', onNavigate: jest.fn() });
        importFields(editor);

        expect(editor.queryByTestId(promptId('unreachable'))).toBeNull();
        expect(latestMapping.current?.fields.length).toBeGreaterThan(1);
        expect(latestMapping.current?.fields[0]).toEqual(existingFields[0]);
        expect(latestMapping.current?.dynamic).toBe(true);
      });
    });
  });

  it('imports the inferred fields when no error is simulated', () => {
    jest.useFakeTimers();
    const Wrapper = () => {
      const [value, setValue] = useState<MappingEditorValue>({ dynamic: true, fields: [] });
      return (
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <MappingEditor
                value={value}
                onChange={setValue}
                datasetFormat="csv"
                previewMode="integrated-import-mapped"
                simulatedError={{ scenario: 'none', onNavigate: jest.fn() }}
              />
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      );
    };
    const { getByTestId, getAllByTestId } = render(<Wrapper />, { legacyRoot: true });

    fireEvent.click(getByTestId('dataFederationMappingEditorAddFieldMenu'));
    fireEvent.click(getByTestId('dataFederationMappingEditorPreviewInferredSchema'));
    act(() => {
      jest.runAllTimers();
    });

    expect(getAllByTestId('dataFederationMappingEditorField').length).toBeGreaterThan(0);
    jest.useRealTimers();
  });
});
