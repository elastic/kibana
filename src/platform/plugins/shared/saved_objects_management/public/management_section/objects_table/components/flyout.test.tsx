/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getSharedConflictsMock,
  importFileMock,
  resolveImportErrorsMock,
} from './flyout.test.mocks';

import React from 'react';
import { shallowWithI18nProvider } from '@kbn/test-jest-helpers';
import { coreMock, httpServiceMock } from '@kbn/core/public/mocks';
import type { FailedImportConflict } from '../../../lib/resolve_import_errors';
import type { FlyoutProps, FlyoutState } from './flyout';
import { FlyoutClass as Flyout } from './flyout';
import type { ShallowWrapper } from 'enzyme';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';

const mockFile = {
  name: 'foo.ndjson',
  path: '/home/foo.ndjson',
} as unknown as File;

const baseProps = {
  euiTablePersist: {
    pageSize: 5,
    onTableChange: () => {},
    sorting: { sort: { direction: 'asc' as const, field: 'foo' as const } },
  },
};

describe('Flyout', () => {
  let defaultProps: FlyoutProps;

  const shallowRender = (props: FlyoutProps) => {
    return shallowWithI18nProvider(
      <Flyout {...baseProps} {...props} />
    ) as unknown as ShallowWrapper<FlyoutProps, FlyoutState, Flyout>;
  };

  beforeEach(() => {
    const { http } = coreMock.createStart();
    const search = dataPluginMock.createStartContract().search;
    const basePath = httpServiceMock.createBasePath();

    defaultProps = {
      close: jest.fn(),
      done: jest.fn(),
      newIndexPatternUrl: '',
      dataViews: {
        getCache: jest.fn().mockImplementation(() => [
          { id: '1', attributes: {} },
          { id: '2', attributes: {} },
        ]),
      } as any,
      http,
      search,
      basePath,
      allowedTypes: [],
    };
  });

  it('should render import step', async () => {
    const component = shallowRender(defaultProps);

    // Ensure all promises resolve
    await new Promise((resolve) => process.nextTick(resolve));
    // Ensure the state changes are reflected
    component.update();

    expect(component).toMatchSnapshot();
  });

  it('should allow picking a file', async () => {
    const component = shallowRender(defaultProps);

    // Ensure all promises resolve
    await new Promise((resolve) => process.nextTick(resolve));
    // Ensure the state changes are reflected
    component.update();

    expect(component.state('file')).toBe(undefined);
    component.find('EuiFilePicker').simulate('change', [mockFile]);
    expect(component.state('file')).toBe(mockFile);
  });

  it('should allow removing a file', async () => {
    const component = shallowRender(defaultProps);

    // Ensure all promises resolve
    await Promise.resolve();
    // Ensure the state changes are reflected
    component.update();

    expect(component.state('file')).toBe(undefined);
    component.find('EuiFilePicker').simulate('change', [mockFile]);
    expect(component.state('file')).toBe(mockFile);
    component.find('EuiFilePicker').simulate('change', []);
    expect(component.state('file')).toBe(undefined);
  });

  it('should only allow import once a file is selected', async () => {
    const component = shallowRender(defaultProps);

    // Ensure all promises resolve
    await Promise.resolve();
    // Ensure state changes are reflected
    component.update();

    expect(component.state('file')).toBe(undefined);
    const importButton = await component.find(
      'EuiButton[data-test-subj="importSavedObjectsImportBtn"]'
    );
    expect(importButton.prop('isDisabled')).toBe(true);
    component.find('EuiFilePicker').simulate('change', [mockFile]);

    // Ensure state changes are reflected
    component.update();
    const enabledImportButton = await component.find(
      'EuiButton[data-test-subj="importSavedObjectsImportBtn"]'
    );
    expect(enabledImportButton.prop('isDisabled')).toBe(false);
  });

  it('should show "missing_file" error on import if import button is bypassed and no file is selected', async () => {
    const component = shallowRender(defaultProps);

    // Ensure all promises resolve
    await new Promise((resolve) => process.nextTick(resolve));
    // Ensure the state changes are reflected
    component.update();

    // Go through the import flow
    await component.instance().import();
    component.update();
    // Ensure all promises resolve
    await Promise.resolve();

    expect(component.state('error')).toBe('missing_file');
    expect(component.state('status')).toBe('error');

    const callOutText = await component
      .find('p[data-test-subj="importSavedObjectsErrorText"]')
      .text();
    expect(callOutText).toBe('missing_file');
  });

  describe('conflicts', () => {
    beforeEach(() => {
      importFileMock.mockImplementation(() => ({
        success: false,
        successCount: 0,
        errors: [
          {
            id: '1',
            type: 'visualization',
            title: 'My Visualization',
            error: {
              type: 'missing_references',
              references: [
                {
                  id: 'MyIndexPattern*',
                  type: 'index-pattern',
                },
              ],
            },
          },
        ],
      }));
      resolveImportErrorsMock.mockImplementation(() => ({
        status: 'success',
        importCount: 1,
        failedImports: [],
      }));
    });

    it('should figure out unmatchedReferences', async () => {
      const component = shallowRender(defaultProps);

      // Ensure all promises resolve
      await new Promise((resolve) => process.nextTick(resolve));
      // Ensure the state changes are reflected
      component.update();

      component.setState({ file: mockFile });
      await component.instance().import();

      // "Automatically overwrite conflicts" is the default, but the first import never overwrites
      expect(importFileMock).toHaveBeenCalledWith(defaultProps.http, mockFile, {
        createNewCopies: false,
        overwrite: false,
      });
      expect(component.state('importMode')).toEqual({ createNewCopies: false, overwrite: true });
      expect(component.state()).toMatchObject({
        importCount: 0,
        status: 'idle',
        error: undefined,
        unmatchedReferences: [
          {
            existingIndexPatternId: 'MyIndexPattern*',
            newIndexPatternId: undefined,
            list: [
              {
                id: '1',
                type: 'visualization',
                title: 'My Visualization',
              },
            ],
          },
        ],
      });
    });

    it('should allow conflict resolution', async () => {
      const component = shallowRender(defaultProps);

      // Ensure all promises resolve
      await new Promise((resolve) => process.nextTick(resolve));
      // Ensure the state changes are reflected
      component.update();

      component.setState({ file: mockFile });
      await component.instance().import();

      // Ensure it looks right
      component.update();
      expect(component).toMatchSnapshot();

      // Ensure we can change the resolution
      component.instance().onIndexChanged('MyIndexPattern*', { target: { value: '2' } });
      expect(component.state('unmatchedReferences')![0].newIndexPatternId).toBe('2');

      // Let's resolve now
      await component
        .find('EuiButton[data-test-subj="importSavedObjectsConfirmBtn"]')
        .simulate('click');
      // Ensure all promises resolve
      await new Promise((resolve) => process.nextTick(resolve));
      expect(resolveImportErrorsMock).toMatchSnapshot();
    });
  });

  describe('shared object overwrites', () => {
    const conflicts: FailedImportConflict[] = [
      {
        obj: { type: 'index-pattern', id: '1', meta: { title: 'logs-*' } },
        error: { type: 'conflict' },
      },
      {
        obj: { type: 'dashboard', id: '2', meta: { title: 'My dashboard' } },
        error: { type: 'conflict' },
      },
    ];
    const sharedConflicts = [conflicts[0]];

    const renderFlyout = async () => {
      const component = shallowRender(defaultProps);
      await new Promise((resolve) => process.nextTick(resolve));
      component.update();
      return component;
    };

    it('skips nothing and shows no warning when no conflicting object is shared', async () => {
      getSharedConflictsMock.mockResolvedValueOnce([]);
      const component = await renderFlyout();

      const skipped = await component.instance().getSkippedOverwrites(conflicts);

      expect(getSharedConflictsMock).toHaveBeenCalledWith(defaultProps.http, conflicts);
      expect(skipped).toEqual(new Set());
      expect(component.state('sharedOverwriteRecord')).toBeUndefined();
    });

    it('shows the warning and skips nothing when the user chooses to overwrite', async () => {
      getSharedConflictsMock.mockResolvedValueOnce(sharedConflicts);
      const component = await renderFlyout();

      const skippedPromise = component.instance().getSkippedOverwrites(conflicts);
      await new Promise((resolve) => process.nextTick(resolve));
      component.update();

      const modal = component.find('SharedOverwriteModal');
      expect(modal.prop('conflicts')).toEqual(sharedConflicts);
      (modal.prop('onFinish') as (overwrite: boolean) => void)(true);

      expect(await skippedPromise).toEqual(new Set());
      expect(component.state('sharedOverwriteRecord')).toBeUndefined();
    });

    it('skips the shared objects when the user chooses to skip them', async () => {
      getSharedConflictsMock.mockResolvedValueOnce(sharedConflicts);
      const component = await renderFlyout();

      const skippedPromise = component.instance().getSkippedOverwrites(conflicts);
      await new Promise((resolve) => process.nextTick(resolve));
      component.update();

      (component.find('SharedOverwriteModal').prop('onFinish') as (overwrite: boolean) => void)(
        false
      );

      expect(await skippedPromise).toEqual(new Set(['index-pattern:1']));
    });
  });

  describe('summary', () => {
    it('should display summary when import is complete', async () => {
      const component = shallowRender(defaultProps);

      // Ensure all promises resolve
      await Promise.resolve();
      // Ensure the state changes are reflected
      component.update();

      importFileMock.mockImplementation(() => ({
        success: false,
        successCount: 0,
      }));
      const failedImports = Symbol();
      const successfulImports = Symbol();
      resolveImportErrorsMock.mockImplementation(() => ({
        status: 'success',
        importCount: 0,
        failedImports,
        successfulImports,
      }));

      component.setState({ file: mockFile });

      // Go through the import flow
      await component.instance().import();
      component.update();

      // Ensure all promises resolve
      await Promise.resolve();

      expect(component.state('status')).toBe('success');
      expect(component.find('EuiFlyout ImportSummary')).toMatchSnapshot();
      const cancelButton = await component.find(
        'EuiButtonEmpty[data-test-subj="importSavedObjectsCancelBtn"]'
      );
      expect(cancelButton.prop('disabled')).toBe(true);
    });
  });
});
