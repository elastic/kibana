/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { copyToClipboard } from '@elastic/eui';
import { useDetonationFlyoutApi, DETONATION_COPY_LINK_TEST_ID } from './use_detonation_flyout_api';
import { useOpenFlyoutTemplate } from '../shared/hooks/use_open_flyout_template';
import { DETONATION_REPORT_TITLE } from './translations';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(),
}));
jest.mock('../shared/hooks/use_open_flyout_template', () => ({
  useOpenFlyoutTemplate: jest.fn(),
}));
jest.mock('../shared/hooks/use_default_flyout_properties', () => ({
  useDefaultDocumentFlyoutProperties: () => ({
    maxWidth: 1000,
    minWidth: 400,
    ownFocus: false,
    paddingSize: 'm',
    resizable: true,
    size: 'm',
    flyoutMenuDisplayMode: 'always',
  }),
}));
jest.mock('../session_context', () => ({
  useFlyoutSessionContext: () => ({ historyKey: Symbol.for('history'), session: 'start' }),
}));

const addSuccess = jest.fn();
jest.mock('../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { notifications: { toasts: { addSuccess } } } }),
}));
jest.mock('./detonation_jobs', () => ({
  startDetonationJob: jest.fn(() => 'job-1'),
  cancelDetonationJob: jest.fn(),
}));

describe('useDetonationFlyoutApi', () => {
  const openFlyoutTemplate = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useOpenFlyoutTemplate).mockReturnValue(openFlyoutTemplate);
  });

  const open = (
    params?: Parameters<ReturnType<typeof useDetonationFlyoutApi>['openDetonationFlyout']>[0]
  ) => {
    const { result } = renderHook(() => useDetonationFlyoutApi());
    result.current.openDetonationFlyout(params);
    return openFlyoutTemplate.mock.calls[0];
  };

  it('opens the flyout with the template, at the default size', () => {
    const [, options, session] = open({ skipDetonation: true });

    expect(options).toEqual(
      expect.objectContaining({
        size: 'm',
        minWidth: 400,
        maxWidth: 1000,
        flyoutMenuProps: expect.objectContaining({ title: DETONATION_REPORT_TITLE }),
      })
    );
    expect(session).toBe('start');
  });

  it('puts "Copy link to Detonation" next to the close button when it opens on the report', () => {
    const [, options] = open({ skipDetonation: true });
    const [action] = options.flyoutMenuProps.trailingActions;

    expect(options.flyoutMenuProps.trailingActions).toHaveLength(1);
    expect(action['aria-label']).toBe('Copy link to Detonation');
    expect(action['data-test-subj']).toBe(DETONATION_COPY_LINK_TEST_ID);
  });

  it('copies the link and confirms it', () => {
    const [, options] = open({ skipDetonation: true });

    options.flyoutMenuProps.trailingActions[0].onClick();

    expect(copyToClipboard).toHaveBeenCalledWith(window.location.href);
    expect(addSuccess).toHaveBeenCalledWith('Link copied');
  });

  it('has no copy link action while the detonation is running', () => {
    const [, options] = open();

    expect(options.flyoutMenuProps.trailingActions).toEqual([]);
  });

  it('opens as a child of the current flyout', () => {
    const { result } = renderHook(() => useDetonationFlyoutApi());
    result.current.openDetonationFlyoutAsChild({ skipDetonation: true });

    expect(openFlyoutTemplate.mock.calls[0][2]).toBe('inherit');
  });
});
