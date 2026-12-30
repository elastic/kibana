/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';

import type { OsqueryCapabilities } from '../../__test_helpers__/create_mock_kibana_services';
import { ROLE_CAPABILITIES } from '../../__test_helpers__/create_mock_kibana_services';
import OsqueryResponseActionParamsForm from '.';

const mockUseKibana = jest.fn();

jest.mock('../../common/lib/kibana', () => ({
  ...jest.requireActual('../../common/lib/kibana'),
  useKibana: () => mockUseKibana(),
}));

jest.mock('../../packs/use_pack', () => ({
  usePack: () => ({ data: undefined }),
}));

jest.mock('../../live_queries/form/query_pack_selectable', () => ({
  QueryPackSelectable: () => <div data-test-subj="queryPackSelectable" />,
}));

jest.mock('./pack_field_wrapper', () => ({
  PackFieldWrapper: () => <div data-test-subj="packFieldWrapper" />,
}));

jest.mock('../../editor', () => ({
  OsqueryEditor: () => <div data-test-subj="osqueryEditor" />,
}));

jest.mock('../../packs/queries/lazy_ecs_mapping_editor_field', () => ({
  ECSMappingEditorField: () => <div data-test-subj="ecsMappingEditor" />,
}));

jest.mock('../../saved_queries/saved_queries_dropdown', () => ({
  SavedQueriesDropdown: () => <div data-test-subj="savedQueriesDropdown" />,
}));

jest.mock('../../form/timeout_field', () => ({
  TimeoutField: () => <div data-test-subj="timeoutField" />,
}));

const setupKibana = (capabilities: Partial<OsqueryCapabilities>) => {
  mockUseKibana.mockReturnValue({
    services: {
      application: {
        capabilities: {
          osquery: { ...ROLE_CAPABILITIES.admin, ...capabilities },
        },
      },
    },
  });
};

const renderForm = () =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <OsqueryResponseActionParamsForm onChange={jest.fn()} onError={jest.fn()} />
      </IntlProvider>
    </EuiProvider>
  );

describe('OsqueryResponseActionParamsForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('saved query picker', () => {
    it('should render the picker with writeLiveQueries and readSavedQueries without runSavedQueries', () => {
      setupKibana({ writeLiveQueries: true, runSavedQueries: false, readSavedQueries: true });

      renderForm();

      expect(screen.getByTestId('savedQueriesDropdown')).toBeInTheDocument();
    });

    it('should not render the picker without readSavedQueries', () => {
      setupKibana({ writeLiveQueries: true, runSavedQueries: true, readSavedQueries: false });

      renderForm();

      expect(screen.queryByTestId('savedQueriesDropdown')).not.toBeInTheDocument();
    });
  });
});
