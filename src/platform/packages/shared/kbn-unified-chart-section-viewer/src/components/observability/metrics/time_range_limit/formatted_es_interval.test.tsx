/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { FormattedEsInterval } from './formatted_es_interval';

describe('FormattedEsInterval', () => {
  const renderInterval = (interval: string) =>
    render(<FormattedEsInterval interval={interval} />, { wrapper: IntlProvider });

  it('formats a single day', () => {
    expect(renderInterval('1d').getByText('1 day')).toBeInTheDocument();
  });

  it('formats several days', () => {
    expect(renderInterval('7d').getByText('7 days')).toBeInTheDocument();
  });

  it('formats hours', () => {
    expect(renderInterval('12h').getByText('12 hours')).toBeInTheDocument();
  });

  it('shows an unrecognized token unchanged', () => {
    expect(renderInterval('1nanos').getByText('1nanos')).toBeInTheDocument();
  });
});
