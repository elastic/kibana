/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ObservablesLimitCallout } from './observables_limit_callout';

const NEAR = 'cases-observables-limit-near';
const REACHED = 'cases-observables-limit-reached';

const renderCallout = (totalObservables: number, limit: number) =>
  render(<ObservablesLimitCallout totalObservables={totalObservables} limit={limit} />, {
    wrapper: I18nProvider,
  });

/** The live region a callout renders when it announces itself on mount. */
const queryAnnouncement = (testSubj: string) =>
  within(screen.getByTestId(testSubj)).queryByRole('status');

describe('ObservablesLimitCallout', () => {
  it.each([
    [44, 50],
    [8_999, 10_000],
  ])('renders nothing for %s of %s observables', (total, limit) => {
    const { container } = renderCallout(total, limit);

    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    [45, 50, 'This case holds 45 of 50 observables'],
    [49, 50, 'This case holds 49 of 50 observables'],
    [9_000, 10_000, 'This case holds 9,000 of 10,000 observables'],
  ])('says %s of %s observables is near the limit', (total, limit, title) => {
    renderCallout(total, limit);

    expect(screen.getByTestId(NEAR)).toHaveTextContent(title);
    expect(screen.getByTestId(NEAR)).toHaveTextContent(
      'Observables over the limit are not added, including ones extracted from attached alerts.'
    );
    expect(screen.queryByTestId(REACHED)).not.toBeInTheDocument();
  });

  it.each([
    [50, 50, 'This case holds the maximum of 50 observables'],
    [57, 50, 'This case holds more than the maximum of 50 observables'],
    [10_000, 10_000, 'This case holds the maximum of 10,000 observables'],
  ])('says %s of %s observables is at the limit', (total, limit, title) => {
    renderCallout(total, limit);

    expect(screen.getByTestId(REACHED)).toHaveTextContent(title);
    expect(screen.getByTestId(REACHED)).toHaveTextContent(
      'New observables are not added, including ones extracted from attached alerts. Delete observables to make room for new ones.'
    );
    expect(screen.queryByTestId(NEAR)).not.toBeInTheDocument();
  });

  it('does not announce a callout that is there when the case opens', async () => {
    renderCallout(50, 50);

    // The live region is filled after a short delay; give it the time an announcement would take.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(queryAnnouncement(REACHED)).not.toBeInTheDocument();
  });

  it('announces a callout that appears after the case changes', async () => {
    const { rerender } = renderCallout(44, 50);

    rerender(<ObservablesLimitCallout totalObservables={45} limit={50} />);
    await waitFor(() =>
      expect(queryAnnouncement(NEAR)).toHaveTextContent('This case holds 45 of 50 observables')
    );

    rerender(<ObservablesLimitCallout totalObservables={50} limit={50} />);
    await waitFor(() =>
      expect(queryAnnouncement(REACHED)).toHaveTextContent(
        'This case holds the maximum of 50 observables'
      )
    );
  });

  it('announces a callout that comes back to the state the case opened in', async () => {
    const { rerender } = renderCallout(50, 50);

    rerender(<ObservablesLimitCallout totalObservables={49} limit={50} />);
    await waitFor(() =>
      expect(queryAnnouncement(NEAR)).toHaveTextContent('This case holds 49 of 50 observables')
    );

    rerender(<ObservablesLimitCallout totalObservables={50} limit={50} />);
    await waitFor(() =>
      expect(queryAnnouncement(REACHED)).toHaveTextContent(
        'This case holds the maximum of 50 observables'
      )
    );
  });
});
