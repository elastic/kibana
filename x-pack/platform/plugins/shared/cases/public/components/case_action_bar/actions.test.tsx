/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { mount } from 'enzyme';

import {
  noDeleteCasesPermissions,
  noUpdateCasesPermissions,
  TestProviders,
} from '../../common/mock';
import { basicCase, basicPush } from '../../containers/mock';
import { Actions } from './actions';
import * as i18n from '../case_view/translations';
import * as api from '../../containers/api';
import { waitFor } from '@testing-library/react';
import { KibanaServices } from '../../common/lib/kibana';
import type { CasesPermissions } from '../../../common';

vi.mock('../../containers/api');
vi.mock('./apply_template_modal', () => {
  const mockedModule = {
    ApplyTemplateModal: () => <div data-test-subj="apply-template-modal" />,
  };
  return { ...mockedModule, default: mockedModule };
});
vi.mock('../workflows/run_case_workflow_modal', () => {
  const mockedModule = {
    RunCaseWorkflowModal: () => <div data-test-subj="cases-run-workflow-modal" />,
  };
  return { ...mockedModule, default: mockedModule };
});

const mockCanExecuteWorkflow = vi.fn(() => false);

vi.mock('@kbn/workflows-ui', async () => {
  const actual = await vi.importActual('@kbn/workflows-ui');
  const mockedModule = {
    ...actual,
    useWorkflowsCapabilities: () => ({
      ...actual.useWorkflowsCapabilities(),
      canExecuteWorkflow: mockCanExecuteWorkflow(),
    }),
  };
  return { ...mockedModule, default: mockedModule };
});

vi.mock('react-router-dom', async () => {
  const original = await vi.importActual('react-router-dom');

  const mockedModule = {
    ...original,
    useHistory: () => ({
      useHistory: vi.fn(),
    }),
  };
  return { ...mockedModule, default: mockedModule };
});

const defaultProps = {
  caseData: basicCase,
  currentExternalIncident: null,
};

describe('CaseView actions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('clicking trash toggles modal', () => {
    const wrapper = mount(
      <TestProviders>
        <Actions {...defaultProps} />
      </TestProviders>
    );

    expect(wrapper.find('[data-test-subj="confirm-delete-case-modal"]').exists()).toBeFalsy();
    wrapper
      .find('button[data-test-subj="property-actions-case-ellipses"]')
      .first()
      .simulate('click');
    wrapper.find('button[data-test-subj="property-actions-case-trash"]').simulate('click');
    expect(wrapper.find('[data-test-subj="confirm-delete-case-modal"]').exists()).toBeTruthy();
  });

  it('clicking copy icon copies case id', () => {
    const originalClipboard = global.window.navigator.clipboard;

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockImplementation(() => Promise.resolve()),
      },
      writable: true,
    });

    const wrapper = mount(
      <TestProviders>
        <Actions {...defaultProps} />
      </TestProviders>
    );

    wrapper
      .find('button[data-test-subj="property-actions-case-ellipses"]')
      .first()
      .simulate('click');
    wrapper.find('button[data-test-subj="property-actions-case-copy"]').simulate('click');

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(basicCase.id);

    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
    });
  });

  it('does not show trash icon when user does not have deletion privileges', () => {
    const wrapper = mount(
      <TestProviders permissions={noDeleteCasesPermissions()}>
        <Actions {...defaultProps} />
      </TestProviders>
    );

    expect(wrapper.find('[data-test-subj="confirm-delete-case-modal"]').exists()).toBeFalsy();
    wrapper
      .find('button[data-test-subj="property-actions-case-ellipses"]')
      .first()
      .simulate('click');
    expect(wrapper.find('[data-test-subj="property-actions-case-trash"]').exists()).toBeFalsy();
    expect(wrapper.find('[data-test-subj="property-actions-case-copy"]').exists()).toBeTruthy();
  });

  it('toggle delete modal and confirm', async () => {
    const deleteCasesSpy = vi
      .spyOn(api, 'deleteCases')
      .mockRejectedValue(new Error('useDeleteCases: Test error'));

    const wrapper = mount(
      <TestProviders>
        <Actions {...defaultProps} />
      </TestProviders>
    );

    wrapper
      .find('button[data-test-subj="property-actions-case-ellipses"]')
      .first()
      .simulate('click');
    wrapper.find('button[data-test-subj="property-actions-case-trash"]').simulate('click');

    expect(wrapper.find('[data-test-subj="confirm-delete-case-modal"]').exists()).toBeTruthy();
    wrapper.find('button[data-test-subj="confirmModalConfirmButton"]').simulate('click');

    await waitFor(() => {
      expect(deleteCasesSpy).toHaveBeenCalledWith({ caseIds: ['basic-case-id'] });
    });
  });

  describe('Apply template action', () => {
    const enableTemplatesV2 = () =>
      vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ templates: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

    it('does not show the apply template action when templates v2 is disabled', () => {
      vi.spyOn(KibanaServices, 'getConfig').mockReturnValue(undefined);

      const wrapper = mount(
        <TestProviders>
          <Actions {...defaultProps} />
        </TestProviders>
      );

      wrapper
        .find('button[data-test-subj="property-actions-case-ellipses"]')
        .first()
        .simulate('click');

      expect(
        wrapper.find('button[data-test-subj="property-actions-case-indexEdit"]').exists()
      ).toBeFalsy();
    });

    it('shows the apply template action when templates v2 is enabled', () => {
      enableTemplatesV2();

      const wrapper = mount(
        <TestProviders>
          <Actions {...defaultProps} />
        </TestProviders>
      );

      wrapper
        .find('button[data-test-subj="property-actions-case-ellipses"]')
        .first()
        .simulate('click');

      expect(
        wrapper.find('button[data-test-subj="property-actions-case-indexEdit"]').exists()
      ).toBeTruthy();
    });

    it('clicking apply template opens the modal', () => {
      enableTemplatesV2();

      const wrapper = mount(
        <TestProviders>
          <Actions {...defaultProps} />
        </TestProviders>
      );

      expect(wrapper.find('[data-test-subj="apply-template-modal"]').exists()).toBeFalsy();

      wrapper
        .find('button[data-test-subj="property-actions-case-ellipses"]')
        .first()
        .simulate('click');
      wrapper.find('button[data-test-subj="property-actions-case-indexEdit"]').simulate('click');

      expect(wrapper.find('[data-test-subj="apply-template-modal"]').exists()).toBeTruthy();
    });
  });

  describe('Run workflow action', () => {
    const enableRunWorkflows = () =>
      vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ runWorkflows: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

    const openActions = (permissions?: CasesPermissions) => {
      const wrapper = mount(
        <TestProviders permissions={permissions}>
          <Actions {...defaultProps} />
        </TestProviders>
      );

      wrapper
        .find('button[data-test-subj="property-actions-case-ellipses"]')
        .first()
        .simulate('click');

      return wrapper;
    };

    beforeEach(() => {
      mockCanExecuteWorkflow.mockReturnValue(true);
    });

    it('shows the run workflow action and opens the modal', () => {
      enableRunWorkflows();

      const wrapper = openActions();

      expect(wrapper.find('[data-test-subj="cases-run-workflow-modal"]').exists()).toBeFalsy();

      wrapper.find('button[data-test-subj="property-actions-case-play"]').simulate('click');

      expect(wrapper.find('[data-test-subj="cases-run-workflow-modal"]').exists()).toBeTruthy();
    });

    it('does not show the run workflow action when running workflows is disabled', () => {
      vi.spyOn(KibanaServices, 'getConfig').mockReturnValue(undefined);

      const wrapper = openActions();

      expect(
        wrapper.find('button[data-test-subj="property-actions-case-play"]').exists()
      ).toBeFalsy();
    });

    it('does not show the run workflow action without update permissions', () => {
      enableRunWorkflows();

      const wrapper = openActions(noUpdateCasesPermissions());

      expect(
        wrapper.find('button[data-test-subj="property-actions-case-play"]').exists()
      ).toBeFalsy();
    });

    it('does not show the run workflow action when the user cannot execute workflows', () => {
      enableRunWorkflows();
      mockCanExecuteWorkflow.mockReturnValue(false);

      const wrapper = openActions();

      expect(
        wrapper.find('button[data-test-subj="property-actions-case-play"]').exists()
      ).toBeFalsy();
    });
  });

  it('displays active incident link', () => {
    const wrapper = mount(
      <TestProviders>
        <Actions
          {...defaultProps}
          currentExternalIncident={{
            ...basicPush,
          }}
        />
      </TestProviders>
    );

    expect(wrapper.find('[data-test-subj="confirm-delete-case-modal"]').exists()).toBeFalsy();

    wrapper
      .find('button[data-test-subj="property-actions-case-ellipses"]')
      .first()
      .simulate('click');
    expect(
      wrapper.find('[data-test-subj="property-actions-case-external"]').first().prop('aria-label')
    ).toEqual(i18n.VIEW_INCIDENT(basicPush.externalTitle));
  });
});
