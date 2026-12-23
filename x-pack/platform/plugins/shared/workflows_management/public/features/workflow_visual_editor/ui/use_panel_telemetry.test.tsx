/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import React from 'react';
import { usePanelTelemetry } from './use_panel_telemetry';
import type { GraphTelemetry } from '../model/graph_telemetry';
import { GraphTelemetryProvider } from '../model/graph_telemetry';
import { createMockGraphTelemetry } from '../model/graph_telemetry.mock';

type Params = Parameters<typeof usePanelTelemetry>[0];

const initialParams: Params = {
  target: 'step',
  type: 'console',
  origin: 'edit',
  tab: 'form',
  fragment: 'name: a\ntype: console\n',
};

const setup = (reporter: GraphTelemetry) => {
  const hook = renderHook((params: Params) => usePanelTelemetry(params), {
    initialProps: initialParams,
    wrapper: ({ children }) => (
      <GraphTelemetryProvider value={reporter}>{children}</GraphTelemetryProvider>
    ),
  });
  return hook;
};

describe('usePanelTelemetry', () => {
  let reporter: jest.Mocked<GraphTelemetry>;

  beforeEach(() => {
    reporter = createMockGraphTelemetry();
  });

  it('reports the panel opening once, with the tab it opened on', () => {
    const { rerender } = setup(reporter);
    rerender({ ...initialParams, fragment: `${initialParams.fragment}x` });

    expect(reporter.reportStepConfigured).toHaveBeenCalledTimes(1);
    expect(reporter.reportStepConfigured).toHaveBeenCalledWith({
      target: 'step',
      type: 'console',
      origin: 'edit',
      initialTab: 'form',
    });
  });

  it('reports each change of tab, once', () => {
    const { rerender } = setup(reporter);

    rerender({ ...initialParams, tab: 'yaml' });
    rerender({ ...initialParams, tab: 'yaml', fragment: 'other' });
    rerender({ ...initialParams, tab: 'form', fragment: 'other' });

    expect(reporter.reportPanelTabChanged).toHaveBeenCalledTimes(2);
    expect(reporter.reportPanelTabChanged).toHaveBeenNthCalledWith(1, {
      target: 'step',
      tab: 'yaml',
      fromTab: 'form',
      hadValidationErrors: undefined,
    });
    expect(reporter.reportPanelTabChanged).toHaveBeenNthCalledWith(2, {
      target: 'step',
      tab: 'form',
      fromTab: 'yaml',
      hadValidationErrors: undefined,
    });
  });

  it('reports whether the step had validation errors as the user left the tab', () => {
    const { rerender } = setup(reporter);

    rerender({ ...initialParams, tab: 'yaml', hasValidationErrors: () => true });
    rerender({ ...initialParams, tab: 'form', hasValidationErrors: () => false });

    expect(reporter.reportPanelTabChanged).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ fromTab: 'form', hadValidationErrors: true })
    );
    expect(reporter.reportPanelTabChanged).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ fromTab: 'yaml', hadValidationErrors: false })
    );
  });

  it('only checks for validation errors when the tab changes', () => {
    const hasValidationErrors = jest.fn(() => false);
    const { rerender } = setup(reporter);

    rerender({ ...initialParams, fragment: 'other', hasValidationErrors });
    rerender({ ...initialParams, fragment: 'another', hasValidationErrors });
    expect(hasValidationErrors).not.toHaveBeenCalled();

    rerender({ ...initialParams, fragment: 'another', tab: 'yaml', hasValidationErrors });
    expect(hasValidationErrors).toHaveBeenCalledTimes(1);
  });

  describe('step_edited', () => {
    it('is not reported for a panel closed without an edit', () => {
      const { unmount } = setup(reporter);
      unmount();

      expect(reporter.reportStepEdited).not.toHaveBeenCalled();
    });

    it('is reported once, on close, however many keystrokes the edit took', () => {
      const { rerender, unmount } = setup(reporter);
      ['a', 'ab', 'abc', 'abcd'].forEach((typed) =>
        rerender({
          ...initialParams,
          fragment: `name: a\ntype: console\nwith:\n  message: ${typed}\n`,
        })
      );
      expect(reporter.reportStepEdited).not.toHaveBeenCalled();

      unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
      expect(reporter.reportStepEdited).toHaveBeenCalledWith({
        target: 'step',
        type: 'console',
        editedIn: 'form',
        firstEditedIn: 'form',
        lastEditedIn: 'form',
        tabSwitches: 0,
        fieldsEdited: 1,
        optionalFieldsAdded: 0,
      });
    });

    it('says yaml for an edit made in the YAML tab only', () => {
      const { rerender, unmount } = setup(reporter);
      rerender({ ...initialParams, tab: 'yaml' });
      rerender({ ...initialParams, tab: 'yaml', fragment: 'changed' });
      unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledWith(
        expect.objectContaining({ editedIn: 'yaml' })
      );
    });

    it('says both for edits made in each tab', () => {
      const { rerender, unmount } = setup(reporter);
      rerender({ ...initialParams, fragment: 'form edit' });
      rerender({ ...initialParams, tab: 'yaml', fragment: 'form edit' });
      rerender({ ...initialParams, tab: 'yaml', fragment: 'yaml edit' });
      unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
      expect(reporter.reportStepEdited).toHaveBeenCalledWith(
        expect.objectContaining({ editedIn: 'both' })
      );
    });

    describe('a session that mixes the tabs', () => {
      it('says where it started and where it ended, and how often the user switched', () => {
        const { rerender, unmount } = setup(reporter);
        rerender({ ...initialParams, fragment: 'name: a\ntype: console\nwith:\n  message: x\n' });
        rerender({
          ...initialParams,
          tab: 'yaml',
          fragment: 'name: a\ntype: console\nwith:\n  message: x\n',
        });
        rerender({
          ...initialParams,
          tab: 'yaml',
          fragment: 'name: a\ntype: console\nwith:\n  message: xy\n',
        });
        rerender({
          ...initialParams,
          tab: 'form',
          fragment: 'name: a\ntype: console\nwith:\n  message: xy\n',
        });
        rerender({
          ...initialParams,
          tab: 'yaml',
          fragment: 'name: a\ntype: console\nwith:\n  message: xy\n',
        });
        unmount();

        expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
        expect(reporter.reportStepEdited).toHaveBeenCalledWith(
          expect.objectContaining({
            editedIn: 'both',
            firstEditedIn: 'form',
            lastEditedIn: 'yaml',
            tabSwitches: 3,
          })
        );
      });

      it('counts a session that started in YAML and moved to the form the other way round', () => {
        const { rerender, unmount } = setup({ ...reporter });
        rerender({ ...initialParams, tab: 'yaml' });
        rerender({ ...initialParams, tab: 'yaml', fragment: 'changed' });
        rerender({ ...initialParams, tab: 'form', fragment: 'changed' });
        rerender({ ...initialParams, tab: 'form', fragment: 'changed again' });
        unmount();

        expect(reporter.reportStepEdited).toHaveBeenCalledWith(
          expect.objectContaining({ firstEditedIn: 'yaml', lastEditedIn: 'form', tabSwitches: 2 })
        );
      });
    });

    it('counts the fields that differ between opening and closing, not the keystrokes', () => {
      const { rerender, unmount } = setup(reporter);
      [
        'name: a\ntype: console\nwith:\n  message: h\n',
        'name: a\ntype: console\nwith:\n  message: hi\n',
      ].forEach((fragment) => rerender({ ...initialParams, fragment }));
      rerender({ ...initialParams, fragment: 'name: b\ntype: console\nwith:\n  message: hi\n' });
      unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledWith(
        expect.objectContaining({ fieldsEdited: 2 })
      );
    });

    it('counts the optional fields added in the form, and none when the user added no field', () => {
      const first = renderHook((params: Params) => usePanelTelemetry(params), {
        initialProps: initialParams,
        wrapper: ({ children }) => (
          <GraphTelemetryProvider value={reporter}>{children}</GraphTelemetryProvider>
        ),
      });
      first.result.current.noteOptionalFieldAdded();
      first.result.current.noteOptionalFieldAdded();
      first.rerender({
        ...initialParams,
        fragment: 'name: a\ntype: console\nwith:\n  message: x\n',
      });
      first.unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledWith(
        expect.objectContaining({ optionalFieldsAdded: 2 })
      );
    });

    it('does not count a fragment written from outside the panel as an edit made in it', () => {
      const { rerender, unmount } = setup(reporter);
      rerender({ ...initialParams, fragment: 'from outside', externalFragment: 'from outside' });
      unmount();

      expect(reporter.reportStepEdited).not.toHaveBeenCalled();
    });

    it('reports the type the panel has when it closes, since the YAML can change it', () => {
      const { rerender, unmount } = setup(reporter);
      rerender({ ...initialParams, fragment: 'x', type: 'wait' });
      unmount();

      expect(reporter.reportStepEdited).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'wait' })
      );
    });
  });

  it('reports nothing outside an editable graph editor, where no reporter is provided', () => {
    const { rerender, unmount } = renderHook((params: Params) => usePanelTelemetry(params), {
      initialProps: initialParams,
    });
    rerender({ ...initialParams, tab: 'yaml', fragment: 'changed' });
    unmount();

    // Nothing to assert on: it must simply not throw without a provider.
    expect(reporter.reportStepConfigured).not.toHaveBeenCalled();
  });
});
