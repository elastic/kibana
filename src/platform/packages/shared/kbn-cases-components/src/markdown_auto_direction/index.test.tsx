/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiMarkdownFormat, getDefaultEuiMarkdownParsingPlugins } from '@elastic/eui';

import { markdownAutoDirectionPlugin } from '.';

const parsingPluginList = [...getDefaultEuiMarkdownParsingPlugins(), markdownAutoDirectionPlugin];

const renderMarkdown = (markdown: string) =>
  render(<EuiMarkdownFormat parsingPluginList={parsingPluginList}>{markdown}</EuiMarkdownFormat>);

describe('markdownAutoDirectionPlugin', () => {
  it('sets the direction of each paragraph separately', () => {
    renderMarkdown('تم حظر العنوان 10.0.0.1 في Kibana.\n\nThe address was blocked.');

    expect(screen.getByText('تم حظر العنوان 10.0.0.1 في Kibana.')).toHaveAttribute('dir', 'auto');
    expect(screen.getByText('The address was blocked.')).toHaveAttribute('dir', 'auto');
  });

  it('sets the direction of headings', () => {
    renderMarkdown('## ملخص الحادثة');

    expect(screen.getByRole('heading')).toHaveAttribute('dir', 'auto');
  });

  it('sets the direction of table cells and leaves the column order unchanged', () => {
    renderMarkdown('| المضيف |\n| --- |\n| خادم web-01 |');

    expect(screen.getByRole('columnheader')).toHaveAttribute('dir', 'auto');
    expect(screen.getByRole('cell')).toHaveAttribute('dir', 'auto');
    expect(screen.getByRole('table')).not.toHaveAttribute('dir');
  });

  it.each([
    ['without blank lines', '- الأول\n- الثاني'],
    ['with blank lines', '- الأول\n\n- الثاني'],
  ])('sets the direction on the list and not on its items %s', (_, markdown) => {
    renderMarkdown(markdown);

    const list = screen.getByRole('list');

    expect(list).toHaveAttribute('dir', 'auto');
    expect(list.querySelector('[dir]')).toBeNull();
  });

  it('does not set the direction of code blocks', () => {
    const { container } = renderMarkdown('```\nhost.name: "web-01"\n```');

    expect(container.querySelector('[dir]')).toBeNull();
  });
});
