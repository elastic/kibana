/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { Loading } from './loading';

describe('<Loading />', () => {
  it('uses EuiIcon by default', () => {
    const { container } = render(<Loading />);
    expect(container.firstChild).toMatchInlineSnapshot(`
      <div
        class="canvasLoading css-1bn8xt9-loadingStyles"
      >
        <span
          aria-hidden="true"
          color="ghost"
          data-euiicon-type="clock"
        />
      </div>
    `);
  });

  it('uses EuiLoadingSpinner when animating', () => {
    const { container } = render(<Loading animated />);
    expect(container.firstChild).toMatchInlineSnapshot(`
      <div
        class="canvasLoading css-1bn8xt9-loadingStyles"
      >
        <span
          aria-label="Loading"
          class="euiLoadingSpinner emotion-euiLoadingSpinner-m"
          role="progressbar"
        >
          <span
            aria-hidden="true"
            class="css-my7xpd-clip"
          >
            <svg
              class="css-41d0h9-arc"
              viewBox="0 0 24 24"
            >
              <circle
                class="euiLoadingSpinner__track"
                cx="12"
                cy="12"
                pathLength="360"
                r="11"
                stroke-dasharray="210 150"
                stroke-dashoffset="-285"
              />
              <circle
                class="euiLoadingSpinner__arc"
                cx="12"
                cy="12"
                pathLength="360"
                r="11"
                stroke-dasharray="150 210"
                stroke-dashoffset="-135"
              />
            </svg>
          </span>
          <span
            aria-hidden="true"
            class="css-my7xpd-clip"
          >
            <svg
              class="css-41d0h9-arc"
              viewBox="0 0 24 24"
            >
              <circle
                class="euiLoadingSpinner__track"
                cx="12"
                cy="12"
                pathLength="360"
                r="11"
                stroke-dasharray="210 150"
                stroke-dashoffset="-285"
              />
              <circle
                class="euiLoadingSpinner__arc"
                cx="12"
                cy="12"
                pathLength="360"
                r="11"
                stroke-dasharray="150 210"
                stroke-dashoffset="-135"
              />
            </svg>
          </span>
        </span>
      </div>
    `);
  });
});
