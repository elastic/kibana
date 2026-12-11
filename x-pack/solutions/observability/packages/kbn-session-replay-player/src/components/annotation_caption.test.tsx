/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { AnnotationCaption } from './annotation_caption';

describe('AnnotationCaption', () => {
  it('shows the caption text as a status', () => {
    render(<AnnotationCaption text="Payment API returned 502" />);

    expect(screen.getByRole('status')).toHaveTextContent('Payment API returned 502');
  });
});
