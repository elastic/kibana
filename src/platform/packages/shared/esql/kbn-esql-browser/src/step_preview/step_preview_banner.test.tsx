/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getQuerySteps } from '@kbn/esql-utils';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { getStepColumnChanges } from './column_changes';
import { StepPreviewBanner, type StepPreviewBannerProps } from './step_preview_banner';

jest.mock('./column_changes', () => ({ getStepColumnChanges: jest.fn() }));

const query = 'FROM logs | WHERE a > 1 | STATS c = COUNT(*) | SORT c';
const steps = getQuerySteps(query);

const setup = (props: Partial<StepPreviewBannerProps> = {}) => {
  const onStepChange = jest.fn();
  const onClose = jest.fn();
  renderWithI18n(
    <StepPreviewBanner
      request={{ query, steps, activeIndex: 1 }}
      isLoading={false}
      rowCount={3}
      closeLabel="Back to results"
      onStepChange={onStepChange}
      onClose={onClose}
      {...props}
    />
  );
  return { onStepChange, onClose };
};

describe('StepPreviewBanner', () => {
  beforeEach(() => {
    jest.mocked(getStepColumnChanges).mockReset().mockResolvedValue(undefined);
  });

  it('says which step is previewed and moves to the ones next to it', async () => {
    const { onStepChange, onClose } = setup();

    expect(screen.getByTestId('esqlStepPreviewPosition')).toHaveTextContent('Step 2 of 4: WHERE');

    await userEvent.click(screen.getByTestId('esqlStepPreviewPrevious'));
    expect(onStepChange).toHaveBeenLastCalledWith(0);
    await userEvent.click(screen.getByTestId('esqlStepPreviewNext'));
    expect(onStepChange).toHaveBeenLastCalledWith(2);

    await userEvent.click(screen.getByRole('button', { name: 'Back to results' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stops at the first step', () => {
    setup({ request: { query, steps, activeIndex: 0 } });

    expect(screen.getByTestId('esqlStepPreviewPrevious')).toBeDisabled();
    expect(screen.getByTestId('esqlStepPreviewNext')).toBeEnabled();
  });

  it('stops at the last step', () => {
    setup({ request: { query, steps, activeIndex: 3 } });

    expect(screen.getByTestId('esqlStepPreviewPrevious')).toBeEnabled();
    expect(screen.getByTestId('esqlStepPreviewNext')).toBeDisabled();
  });

  it.each([
    [0, '0 rows'],
    [1, '1 row'],
    [10, '10 rows'],
    [11, '10+ rows'],
  ])('shows %i returned rows as "%s"', (rowCount, text) => {
    setup({ rowCount });

    expect(screen.getByTestId('esqlStepPreviewRowCount')).toHaveTextContent(
      new RegExp(`^${text.replace('+', '\\+')}$`)
    );
  });

  it('shows that it loads instead of the rows of the step before', () => {
    setup({ isLoading: true });

    expect(screen.getByTestId('esqlStepPreviewLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('esqlStepPreviewRowCount')).not.toBeInTheDocument();
  });

  it('shows the column changes when they are known', async () => {
    jest.mocked(getStepColumnChanges).mockResolvedValue({ added: ['c'], removed: ['a', 'b'] });
    setup();

    expect(await screen.findByTestId('esqlStepPreviewColumnChanges')).toHaveTextContent(
      'columns +1 −2'
    );
  });

  it('only shows the out of date badge and the new tab button when they apply', async () => {
    setup();
    expect(screen.queryByTestId('esqlStepPreviewOutOfDate')).not.toBeInTheDocument();
    expect(screen.queryByTestId('esqlStepPreviewContinueInNewTab')).not.toBeInTheDocument();
  });

  it('continues in a new tab', async () => {
    const onContinueInNewTab = jest.fn();
    setup({ isOutOfDate: true, onContinueInNewTab });

    expect(screen.getByTestId('esqlStepPreviewOutOfDate')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('esqlStepPreviewContinueInNewTab'));
    expect(onContinueInNewTab).toHaveBeenCalledTimes(1);
  });
});
