/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { DocumentTypeBadge } from './document_type_badge';
import { TYPE_BADGE_TEST_ID } from './test_ids';

const buildHit = (flattened: DataTableRecord['flattened']): DataTableRecord =>
  ({ id: '1', raw: {}, flattened, isAnchor: false }) as DataTableRecord;

describe('<DocumentTypeBadge />', () => {
  it('renders an Alert badge for detection alerts', () => {
    const { getByTestId } = render(
      <DocumentTypeBadge hit={buildHit({ 'event.kind': 'signal' })} />
    );

    expect(getByTestId(TYPE_BADGE_TEST_ID)).toHaveTextContent('Alert');
  });

  it('renders an Event badge for events', () => {
    const { getByTestId } = render(<DocumentTypeBadge hit={buildHit({ 'event.kind': 'event' })} />);

    expect(getByTestId(TYPE_BADGE_TEST_ID)).toHaveTextContent('Event');
  });

  it('renders an Event badge for external alerts', () => {
    const { getByTestId } = render(<DocumentTypeBadge hit={buildHit({ 'event.kind': 'alert' })} />);

    expect(getByTestId(TYPE_BADGE_TEST_ID)).toHaveTextContent('Event');
  });
});
