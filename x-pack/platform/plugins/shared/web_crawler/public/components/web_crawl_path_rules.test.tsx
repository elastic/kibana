/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithWebCrawlerContext } from '../test_utils';
import { WebCrawlPathRules } from './web_crawl_path_rules';

describe('WebCrawlPathRules', () => {
  const onIncludePathsChange = jest.fn();
  const onExcludePathsChange = jest.fn();

  const renderPathRules = (props: Partial<ComponentProps<typeof WebCrawlPathRules>> = {}) =>
    renderWithWebCrawlerContext(
      <WebCrawlPathRules
        includePaths=""
        excludePaths=""
        isIncludeInvalid={false}
        isExcludeInvalid={false}
        onIncludePathsChange={onIncludePathsChange}
        onExcludePathsChange={onExcludePathsChange}
        {...props}
      />
    );

  const getIncludeInput = () => screen.getByTestId('webCrawlIncludePaths');
  const getExcludeInput = () => screen.getByTestId('webCrawlExcludePaths');

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders two enabled, valid inputs with an accessible name, showing the text as typed', () => {
    renderPathRules({ includePaths: '/docs,  /blog,', excludePaths: ' /tags /search' });

    expect(
      screen.getByRole('textbox', {
        name: 'Only crawl pages under these paths, separated by commas',
      })
    ).toBe(getIncludeInput());
    expect(
      screen.getByRole('textbox', {
        name: 'Do not crawl pages under these paths, separated by commas',
      })
    ).toBe(getExcludeInput());
    expect(getIncludeInput()).toHaveValue('/docs,  /blog,');
    expect(getExcludeInput()).toHaveValue(' /tags /search');
    for (const input of [getIncludeInput(), getExcludeInput()]) {
      expect(input).toBeEnabled();
      expect(input).not.toBeInvalid();
      expect(input.className).not.toMatch(/compressed/);
    }
  });

  it('reports the text typed into each input to its own handler', () => {
    renderPathRules();

    fireEvent.change(getIncludeInput(), { target: { value: '/docs, blog ' } });

    expect(onIncludePathsChange).toHaveBeenCalledWith('/docs, blog ');
    expect(onExcludePathsChange).not.toHaveBeenCalled();

    fireEvent.change(getExcludeInput(), { target: { value: '/tags' } });

    expect(onExcludePathsChange).toHaveBeenCalledWith('/tags');
    expect(onIncludePathsChange).toHaveBeenCalledTimes(1);
  });

  it('marks only the input that is invalid', () => {
    const { unmount } = renderPathRules({ isIncludeInvalid: true });

    expect(getIncludeInput()).toBeInvalid();
    expect(getExcludeInput()).not.toBeInvalid();

    unmount();
    renderPathRules({ isExcludeInvalid: true });

    expect(getExcludeInput()).toBeInvalid();
    expect(getIncludeInput()).not.toBeInvalid();
  });

  it('disables and compresses both inputs when asked to', () => {
    renderPathRules({ isDisabled: true, compressed: true });

    for (const input of [getIncludeInput(), getExcludeInput()]) {
      expect(input).toBeDisabled();
      expect(input.className).toMatch(/compressed/);
    }
  });
});
