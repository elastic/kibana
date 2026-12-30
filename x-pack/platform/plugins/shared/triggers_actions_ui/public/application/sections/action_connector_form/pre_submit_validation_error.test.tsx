/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { PreSubmitValidationError } from './pre_submit_validation_error';

const renderError = (message: React.ReactNode) =>
  render(
    <I18nProvider>
      <PreSubmitValidationError message={message} />
    </I18nProvider>
  );

describe('PreSubmitValidationError', () => {
  it('shows a plain string as a danger callout', () => {
    const { getByTestId } = renderError('Turn on one direction to save.');

    const callout = getByTestId('pre-submit-validation-error');
    expect(callout).toHaveTextContent('Turn on one direction to save.');
    expect(callout).toHaveClass('euiCallOut--danger');
  });

  it('shows an element as it is, without wrapping it in another callout', () => {
    const { getByTestId, queryByTestId } = renderError(
      <div data-test-subj="own-callout">Already styled by the connector type</div>
    );

    expect(getByTestId('own-callout')).toBeInTheDocument();
    expect(queryByTestId('pre-submit-validation-error')).not.toBeInTheDocument();
  });

  it.each([null, undefined, ''])('shows nothing for %p', (message) => {
    const { container } = renderError(message);

    expect(container).toBeEmptyDOMElement();
  });
});
