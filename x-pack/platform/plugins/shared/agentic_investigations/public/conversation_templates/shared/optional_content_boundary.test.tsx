/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { OptionalContentBoundary } from './optional_content_boundary';

const Throws = (): React.ReactElement => {
  throw new Error('boom');
};

const NeverResolves = React.lazy(() => new Promise<never>(() => {}));

describe('OptionalContentBoundary', () => {
  it('renders its children', () => {
    render(
      <OptionalContentBoundary>
        <span>count</span>
      </OptionalContentBoundary>
    );

    expect(screen.getByText('count')).toBeInTheDocument();
  });

  it('renders nothing when a child throws', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const { container } = render(
      <OptionalContentBoundary>
        <Throws />
      </OptionalContentBoundary>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing while a lazy child is loading', () => {
    const { container } = render(
      <OptionalContentBoundary>
        <NeverResolves />
      </OptionalContentBoundary>
    );

    expect(container).toBeEmptyDOMElement();
  });
});
