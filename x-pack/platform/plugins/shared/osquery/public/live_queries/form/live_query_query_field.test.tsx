/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';
import type { UseFormReturn } from 'react-hook-form';
import { useForm, FormProvider } from 'react-hook-form';

import type { LiveQueryFormFields } from '.';
import { QUERY_TIMEOUT } from '../../../common/constants';
import type { OsqueryCapabilities } from '../../__test_helpers__/create_mock_kibana_services';
import { ROLE_CAPABILITIES } from '../../__test_helpers__/create_mock_kibana_services';

const mockUseKibana = jest.fn();

jest.mock('../../common/lib/kibana', () => ({
  ...jest.requireActual('../../common/lib/kibana'),
  useKibana: () => mockUseKibana(),
}));

jest.mock('../../editor', () => ({
  OsqueryEditor: ({
    defaultValue,
    onChange,
  }: {
    defaultValue: string;
    onChange: (value: string) => void;
  }) => (
    <div data-test-subj="osqueryEditor">
      {defaultValue}
      <button type="button" data-test-subj="pasteSql" onClick={() => onChange('SELECT 2')} />
    </div>
  ),
}));

jest.mock('../../packs/queries/lazy_ecs_mapping_editor_field', () => ({
  ECSMappingEditorField: () => <div data-test-subj="ecsMappingEditor">ECS Mapping</div>,
}));

jest.mock('../../saved_queries/saved_queries_dropdown', () => ({
  SavedQueriesDropdown: ({ onChange }: { onChange: (savedQuery: unknown) => void }) => (
    <div data-test-subj="savedQueriesDropdown">
      Saved Queries
      <button
        type="button"
        data-test-subj="selectSavedQuery"
        onClick={() =>
          onChange({
            savedQueryId: 'saved-query-b',
            query: 'SELECT 1',
            ecs_mapping: { 'host.name': { field: 'name' } },
            timeout: 120,
          })
        }
      />
      <button type="button" data-test-subj="clearSavedQuery" onClick={() => onChange(null)} />
    </div>
  ),
}));

jest.mock('../../form/timeout_field', () => ({
  TimeoutField: () => <div data-test-subj="timeoutField">Timeout</div>,
}));

let formMethods: UseFormReturn<LiveQueryFormFields>;

const readFormValues = () => formMethods.getValues();

const setupKibana = (capabilities: Partial<OsqueryCapabilities> = {}) => {
  const osqueryCapabilities = {
    ...ROLE_CAPABILITIES.admin,
    ...capabilities,
  };

  mockUseKibana.mockReturnValue({
    services: {
      application: {
        capabilities: {
          osquery: osqueryCapabilities,
        },
      },
    },
  });
};

const FormWrapper: React.FC<{
  children: React.ReactNode;
  defaultValues?: Partial<LiveQueryFormFields>;
}> = ({ children, defaultValues }) => {
  const methods = useForm<LiveQueryFormFields>({
    defaultValues: {
      queryType: 'query',
      query: '',
      ecs_mapping: {},
      ...defaultValues,
    },
  });

  formMethods = methods;

  // The real form registers these fields without an input (live_queries/form/index.tsx)
  methods.register('savedQueryId');
  methods.register('timeout');
  methods.register('ecs_mapping');

  return (
    <EuiProvider>
      <IntlProvider locale="en">
        <FormProvider {...methods}>{children}</FormProvider>
      </IntlProvider>
    </EuiProvider>
  );
};

// Import after all mocks are registered (jest.mock is hoisted above imports by babel-jest)
import LiveQueryQueryField from './live_query_query_field';

describe('LiveQueryQueryField', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setupKibana();
  });

  describe('Advanced accordion', () => {
    it('should render the Advanced accordion for admin role', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByText('Advanced')).toBeInTheDocument();
    });

    it('should hide the Advanced accordion for reader role', () => {
      setupKibana(ROLE_CAPABILITIES.reader);

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.queryByText('Advanced')).not.toBeInTheDocument();
    });

    it('should show the Advanced accordion for t1_analyst role', () => {
      setupKibana(ROLE_CAPABILITIES.t1_analyst);

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByText('Advanced')).toBeInTheDocument();
    });

    it('should start with accordion closed when no ECS mapping exists', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.queryByTestId('ecsMappingEditor')).not.toBeVisible();
    });

    it('should toggle accordion open on click', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      fireEvent.click(screen.getByText('Advanced'));

      expect(screen.getByTestId('ecsMappingEditor')).toBeVisible();
      expect(screen.getByTestId('timeoutField')).toBeVisible();
    });

    it('should toggle accordion closed after opening', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      // Open
      fireEvent.click(screen.getByText('Advanced'));
      expect(screen.getByTestId('ecsMappingEditor')).toBeVisible();

      // Close
      fireEvent.click(screen.getByText('Advanced'));
      expect(screen.queryByTestId('ecsMappingEditor')).not.toBeVisible();
    });
  });

  describe('query editor', () => {
    it('should render the osquery editor for admin role', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByTestId('osqueryEditor')).toBeInTheDocument();
    });

    it('should render a read-only code block for reader role', () => {
      setupKibana(ROLE_CAPABILITIES.reader);

      render(
        <FormWrapper defaultValues={{ query: 'SELECT * FROM uptime' }}>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.queryByTestId('osqueryEditor')).not.toBeInTheDocument();
    });
  });

  describe('saved queries dropdown', () => {
    it('should render saved queries dropdown when user has runSavedQueries permission', () => {
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByTestId('savedQueriesDropdown')).toBeInTheDocument();
    });

    it('should render saved queries dropdown with writeLiveQueries and readSavedQueries without runSavedQueries', () => {
      setupKibana({ writeLiveQueries: true, runSavedQueries: false, readSavedQueries: true });

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByTestId('savedQueriesDropdown')).toBeInTheDocument();
    });

    it('should render saved queries dropdown with runSavedQueries and readSavedQueries without writeLiveQueries', () => {
      setupKibana({ writeLiveQueries: false, runSavedQueries: true, readSavedQueries: true });

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.getByTestId('savedQueriesDropdown')).toBeInTheDocument();
    });

    it('should not render saved queries dropdown with writeLiveQueries but without readSavedQueries', () => {
      setupKibana({ writeLiveQueries: true, runSavedQueries: false, readSavedQueries: false });

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.queryByTestId('savedQueriesDropdown')).not.toBeInTheDocument();
    });

    it('should not render saved queries dropdown for reader role', () => {
      setupKibana(ROLE_CAPABILITIES.reader);

      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

      expect(screen.queryByTestId('savedQueriesDropdown')).not.toBeInTheDocument();
    });
  });

  describe('clearing a selected saved query', () => {
    const renderWithProbe = () =>
      render(
        <FormWrapper>
          <LiveQueryQueryField />
        </FormWrapper>
      );

    it('should drop the saved query id, ECS mapping and timeout when the picker is cleared', () => {
      renderWithProbe();

      fireEvent.click(screen.getByTestId('selectSavedQuery'));
      expect(readFormValues().ecs_mapping).toEqual({ 'host.name': { field: 'name' } });
      expect(readFormValues().savedQueryId).toBe('saved-query-b');

      fireEvent.click(screen.getByTestId('clearSavedQuery'));

      const values = readFormValues();
      expect(values.savedQueryId).toBeFalsy();
      expect(values.ecs_mapping).toEqual({});
      expect(values.timeout).toBe(QUERY_TIMEOUT.DEFAULT);
    });

    it('should not restore the cleared saved query when the parent resets the fields', () => {
      renderWithProbe();

      fireEvent.click(screen.getByTestId('selectSavedQuery'));
      fireEvent.click(screen.getByTestId('clearSavedQuery'));

      // The parent form does this when switching between single query and pack mode
      act(() => {
        formMethods.resetField('query');
        formMethods.resetField('savedQueryId');
        formMethods.resetField('ecs_mapping');
      });

      const values = readFormValues();
      expect(values.savedQueryId).toBeFalsy();
      expect(values.query).not.toBe('SELECT 1');
      expect(values.ecs_mapping).toEqual({});
    });

    it('should not re-bind the old saved query id when the SQL is edited after clearing', () => {
      renderWithProbe();

      fireEvent.click(screen.getByTestId('selectSavedQuery'));
      fireEvent.click(screen.getByTestId('clearSavedQuery'));
      fireEvent.click(screen.getByTestId('pasteSql'));

      const values = readFormValues();
      expect(values.savedQueryId).toBeFalsy();
      expect(values.query).toBe('SELECT 2');
    });
  });
});
