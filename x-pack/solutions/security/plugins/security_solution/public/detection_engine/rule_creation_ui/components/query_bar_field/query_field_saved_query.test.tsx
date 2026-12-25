/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import type { SavedQuery } from '@kbn/data-plugin/public';
import type { Query } from '@kbn/es-query';

import { QueryBarField } from '.';
import type { FieldValueQueryBar } from './types';
import { QueryBar } from '../../../../common/components/query_bar';
import { useSavedQueryServices } from '../../../../common/utils/saved_query_services';
import { TestProviders } from '../../../../common/mock';
import type { FormHook } from '../../../../shared_imports';
import { Form, UseField, useForm } from '../../../../shared_imports';

jest.mock('../../../../common/components/query_bar', () => ({
  QueryBar: jest.fn(() => null),
}));
jest.mock('../../../../common/utils/saved_query_services');

const MISSING_SAVED_QUERY_ID = 'non-existent';

const mockQueryBar = QueryBar as unknown as jest.Mock;
const mockUseSavedQueryServices = useSavedQueryServices as jest.Mock;

interface QueryBarProps {
  savedQuery?: SavedQuery;
  onSavedQuery: (savedQuery: SavedQuery | undefined) => void;
  onChangedQuery: (query: Query) => void;
}

const buildSavedQuery = (id: string, query: string): SavedQuery => ({
  id,
  namespaces: [],
  attributes: {
    title: `saved query ${id}`,
    description: '',
    query: { query, language: 'kuery' },
    filters: [],
  },
});

const buildFieldValue = (overrides: Partial<FieldValueQueryBar> = {}): FieldValueQueryBar => ({
  query: { query: '', language: 'kuery' },
  filters: [],
  saved_id: null,
  ...overrides,
});

/** The props of the latest render of the mocked query bar. */
const getQueryBarProps = (): QueryBarProps => mockQueryBar.mock.calls.at(-1)?.[0];

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('QueryBarField saved query handling', () => {
  const getSavedQuery = jest.fn();
  const onSavedQueryError = jest.fn();
  let form: FormHook<{ queryBar: FieldValueQueryBar }>;

  const getFieldValue = (): FieldValueQueryBar => form.getFormData().queryBar;

  const Harness = ({
    initialValue,
    resetToSavedQuery = false,
  }: {
    initialValue: FieldValueQueryBar;
    resetToSavedQuery?: boolean;
  }) => {
    const { form: hookForm } = useForm<{ queryBar: FieldValueQueryBar }>({
      defaultValue: { queryBar: initialValue },
      options: { stripEmptyFields: false },
    });
    form = hookForm;

    return (
      <Form form={hookForm}>
        <UseField
          path="queryBar"
          component={QueryBarField}
          componentProps={{
            idAria: 'queryBarAria',
            dataTestSubj: 'queryBar',
            indexPattern: { fields: [], title: 'logs-*' },
            isLoading: false,
            openTimelineSearch: false,
            onCloseTimelineSearch: jest.fn(),
            onSavedQueryError,
            resetToSavedQuery,
          }}
        />
      </Form>
    );
  };

  const renderField = (props: React.ComponentProps<typeof Harness>) =>
    render(
      <TestProviders>
        <Harness {...props} />
      </TestProviders>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSavedQueryServices.mockReturnValue({ getSavedQuery });
  });

  describe('when the saved query of the rule does not exist', () => {
    const missingValue = buildFieldValue({ saved_id: MISSING_SAVED_QUERY_ID });

    beforeEach(() => {
      getSavedQuery.mockRejectedValue(new Error('Saved object [query/non-existent] not found'));
    });

    it('reports the failure to load the saved query', async () => {
      renderField({ initialValue: missingValue });

      await waitFor(() => expect(onSavedQueryError).toHaveBeenCalled());
      expect(getSavedQuery).toHaveBeenCalledWith(MISSING_SAVED_QUERY_ID);
      expect(getQueryBarProps().savedQuery).toBeUndefined();
    });

    it('keeps the saved query that the user selects instead', async () => {
      const replacement = buildSavedQuery('replacement', 'process.name: test');
      renderField({ initialValue: missingValue });
      await waitFor(() => expect(onSavedQueryError).toHaveBeenCalled());

      act(() => getQueryBarProps().onSavedQuery(replacement));

      await waitFor(() => expect(getQueryBarProps().savedQuery).toEqual(replacement));
      expect(getFieldValue()).toMatchObject({
        saved_id: replacement.id,
        query: replacement.attributes.query,
      });
    });

    it('drops the missing saved query when the user types a custom query', async () => {
      renderField({ initialValue: missingValue });
      await waitFor(() => expect(onSavedQueryError).toHaveBeenCalled());

      act(() => getQueryBarProps().onChangedQuery({ query: 'host.name: *', language: 'kuery' }));

      await waitFor(() =>
        expect(getFieldValue()).toMatchObject({
          saved_id: null,
          query: { query: 'host.name: *', language: 'kuery' },
        })
      );
    });

    it('does not drop the replacement saved query when the failed load settles after the selection', async () => {
      const replacement = buildSavedQuery('replacement', 'process.name: test');
      const missingSavedQueryLoad = createDeferred<SavedQuery>();
      getSavedQuery.mockImplementation((id: string) =>
        id === MISSING_SAVED_QUERY_ID ? missingSavedQueryLoad.promise : Promise.resolve(replacement)
      );
      renderField({ initialValue: missingValue });
      await waitFor(() => expect(getSavedQuery).toHaveBeenCalledWith(MISSING_SAVED_QUERY_ID));

      act(() => getQueryBarProps().onSavedQuery(replacement));
      await waitFor(() => expect(getQueryBarProps().savedQuery).toEqual(replacement));

      const rendersBeforeFailure = mockQueryBar.mock.calls.length;
      await act(async () => {
        missingSavedQueryLoad.reject(new Error('Saved object [query/non-existent] not found'));
        await missingSavedQueryLoad.promise.catch(() => undefined);
      });

      // A query bar that loses its saved query clears the query the user selected.
      const rendersAfterFailure = mockQueryBar.mock.calls.slice(rendersBeforeFailure);
      expect(rendersAfterFailure.every(([props]) => props.savedQuery?.id === replacement.id)).toBe(
        true
      );
      expect(getFieldValue()).toMatchObject({
        saved_id: replacement.id,
        query: replacement.attributes.query,
      });
    });
  });

  describe('when the saved query of the rule exists', () => {
    const savedQuery = buildSavedQuery('existing', 'process.name: test');
    const customValue = buildFieldValue({
      saved_id: savedQuery.id,
      query: { query: 'custom query', language: 'kuery' },
    });

    beforeEach(() => {
      getSavedQuery.mockResolvedValue(savedQuery);
    });

    it('replaces the query with the one of the saved query when it is loaded dynamically', async () => {
      renderField({ initialValue: customValue, resetToSavedQuery: true });

      await waitFor(() =>
        expect(getFieldValue()).toMatchObject({
          saved_id: savedQuery.id,
          query: savedQuery.attributes.query,
        })
      );
    });

    it('keeps the query of the rule when it is not loaded dynamically', async () => {
      renderField({ initialValue: customValue, resetToSavedQuery: false });
      await waitFor(() => expect(getQueryBarProps().savedQuery).toEqual(savedQuery));

      expect(getFieldValue()).toMatchObject({
        saved_id: savedQuery.id,
        query: { query: 'custom query', language: 'kuery' },
      });
    });
  });
});
