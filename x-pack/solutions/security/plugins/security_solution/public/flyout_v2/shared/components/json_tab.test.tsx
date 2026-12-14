/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiCopy } from '@elastic/eui';
import { JsonCodeEditor } from '@kbn/unified-doc-viewer-plugin/public';
import {
  JsonTab,
  JSON_TAB_CONTENT_TEST_ID,
  JSON_TAB_COPY_TO_CLIPBOARD_BUTTON_TEST_ID,
} from './json_tab';

const mockCopy = jest.fn();
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiCopy: jest.fn(({ children: functionAsChild }) => functionAsChild(mockCopy)),
}));
jest.mock('@kbn/unified-doc-viewer-plugin/public', () => ({
  JsonCodeEditor: jest.fn(() => <div data-test-subj="jsonCodeEditor" />),
}));

const PREFIX = 'prefix';
const value = { _id: '1', nested: { field: 'value' } };

// The constants the component subtracts from the window height.
const COPY_BUTTON_AND_PADDING = 24 + 24;
const FOOTER_HEIGHT = 72;

const renderJsonTab = (showFooterOffset: boolean) =>
  render(
    <IntlProvider locale="en">
      <JsonTab value={value} showFooterOffset={showFooterOffset} data-test-subj={PREFIX} />
    </IntlProvider>
  );

const lastEditorProps = () => {
  const calls = (JsonCodeEditor as unknown as jest.Mock).mock.calls;
  return calls[calls.length - 1][0];
};

describe('<JsonTab />', () => {
  const originalInnerHeight = window.innerHeight;

  beforeEach(() => {
    jest.clearAllMocks();
    window.innerHeight = 1000;
  });

  afterAll(() => {
    window.innerHeight = originalInnerHeight;
  });

  it('renders the editor with the value and the prefixed test ids', () => {
    const { getByTestId } = renderJsonTab(true);

    expect(getByTestId(`${PREFIX}${JSON_TAB_CONTENT_TEST_ID}`)).toBeInTheDocument();
    expect(lastEditorProps()).toEqual(
      expect.objectContaining({ json: value, hasLineNumbers: true, enableFindAction: true })
    );
  });

  it('copies the pretty-printed json to the clipboard', () => {
    const { getByTestId } = renderJsonTab(true);

    expect((EuiCopy as unknown as jest.Mock).mock.calls[0][0].textToCopy).toBe(
      JSON.stringify(value, null, 2)
    );
    fireEvent.click(getByTestId(`${PREFIX}${JSON_TAB_COPY_TO_CLIPBOARD_BUTTON_TEST_ID}`));
    expect(mockCopy).toHaveBeenCalled();
  });

  it('does not reserve room for a footer when showFooterOffset is true', () => {
    renderJsonTab(true);
    expect(lastEditorProps().height).toBe(1000 - COPY_BUTTON_AND_PADDING);
  });

  it('reserves room for the flyout footer when showFooterOffset is false', () => {
    renderJsonTab(false);
    expect(lastEditorProps().height).toBe(1000 - COPY_BUTTON_AND_PADDING - FOOTER_HEIGHT);
  });

  it('subtracts the top position of the container from the editor height', () => {
    const spy = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: 100 } as DOMRect);

    renderJsonTab(true);
    expect(lastEditorProps().height).toBe(1000 - 100 - COPY_BUTTON_AND_PADDING);

    spy.mockRestore();
  });

  it('leaves the editor height unset when the computed height is 0', () => {
    window.innerHeight = COPY_BUTTON_AND_PADDING;
    renderJsonTab(true);
    expect(lastEditorProps().height).toBeUndefined();
  });
});
