/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestProviders } from '../../mock/test_providers';
import { EntityAiSummary } from './entity_ai_summary';
import {
  GRAPH_ENTITY_NODE_AI_SUMMARY_ID,
  GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID,
} from '../../test_ids';

const SUMMARY = {
  text: 'CORP\\jdoe_admin is critical risk, up 31.0 in the last 24 hours.',
};

const renderSummary = (props: Partial<React.ComponentProps<typeof EntityAiSummary>> = {}) =>
  render(
    <TestProviders>
      <EntityAiSummary summary={SUMMARY} {...props} />
    </TestProviders>
  );

describe('EntityAiSummary', () => {
  it('renders the "AI summary" title and the summary text', () => {
    renderSummary();

    expect(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).toBeInTheDocument();
    expect(screen.getByText('AI summary')).toBeInTheDocument();
    expect(screen.getByText(SUMMARY.text)).toBeInTheDocument();
  });

  it('clamps the text to 5 lines and exposes the full text as title', () => {
    renderSummary();

    const text = screen.getByText(SUMMARY.text);
    expect(text).toHaveStyleRule('display', '-webkit-box');
    expect(text).toHaveStyleRule('overflow', 'hidden');
    expect(text).toHaveStyleRule('-webkit-line-clamp', '5');
    expect(text).toHaveAttribute('title', SUMMARY.text);
  });

  it('renders markdown from the LLM as plain text, in the card and in the tooltip', () => {
    const markdown =
      'Risk is \`Extreme Impact\` with **12 open alerts** on [host_01](https://example.com/h).';
    const plain = 'Risk is Extreme Impact with 12 open alerts on host_01.';
    renderSummary({ summary: { ...SUMMARY, text: markdown } });

    const text = screen.getByText(plain);
    expect(text).toHaveAttribute('title', plain);
    expect(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).not.toHaveTextContent('\`');
    expect(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).not.toHaveTextContent('**');
  });

  it('does not render a generated-time line', () => {
    renderSummary();

    const panel = screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID);
    expect(panel).not.toHaveTextContent(/generated/i);
    expect(panel).not.toHaveTextContent(/ago/i);
  });

  it('renders the view details link and calls onViewDetails when clicked', () => {
    const onViewDetails = jest.fn();
    renderSummary({ onViewDetails });

    const link = screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID);
    expect(link).toHaveTextContent('View full summary');
    expect(link).not.toHaveTextContent('View in entity details');
    fireEvent.click(link);
    expect(onViewDetails).toHaveBeenCalledTimes(1);
  });

  it('separates the link from the summary text with a visible gap', () => {
    renderSummary({ onViewDetails: jest.fn() });

    const linkRow = screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID).parentElement;
    expect(linkRow).toHaveStyleRule('margin-top', '8px');
  });

  it('does not render the view details link without onViewDetails', () => {
    renderSummary();

    expect(
      screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID)
    ).not.toBeInTheDocument();
  });
});
