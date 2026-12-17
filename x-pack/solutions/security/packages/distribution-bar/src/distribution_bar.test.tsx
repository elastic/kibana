/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { DistributionBar } from '..';

const testSubj = 'distribution-bar';

describe('DistributionBar', () => {
  it('should render', () => {
    const stats = [
      {
        key: 'passed',
        count: 90,
        color: 'green',
      },
      {
        key: 'failed',
        count: 10,
        color: 'red',
      },
    ];

    const { container } = render(<DistributionBar stats={stats} data-test-subj={testSubj} />);
    expect(container).toBeInTheDocument();
    expect(container.querySelectorAll(`[data-test-subj="${testSubj}__part"]`).length).toEqual(
      stats.length
    );
  });

  it('should render empty bar', () => {
    const { container } = render(<DistributionBar data-test-subj={testSubj} stats={[]} />);
    expect(container).toBeInTheDocument();
    expect(container.querySelectorAll(`[data-test-subj="${testSubj}__emptyBar"]`).length).toEqual(
      1
    );
    expect(container.querySelector(`[data-test-subj="${testSubj}__emptyBar"]`)).toBeInTheDocument();
  });

  it('should render pretty names', () => {
    const stats = [
      {
        key: 'low',
        count: 9,
        color: 'green',
      },
      {
        key: 'medium',
        count: 90,
        color: 'red',
      },
      {
        key: 'high',
        count: 900,
        color: 'red',
      },
      {
        key: 'critical',
        count: 9000,
        color: 'red',
      },
      {
        key: 'mega-critical',
        count: 90000,
        color: 'red',
      },
    ];
    const expectedPrettyNames = ['9', '90', '900', '9k', '90k'];

    const { container } = render(<DistributionBar stats={stats} data-test-subj={testSubj} />);
    expect(container).toBeInTheDocument();
    const parts = container.querySelectorAll(`[data-test-subj="${testSubj}__part"]`);
    parts.forEach((part, index) => {
      expect(part.textContent).toContain(expectedPrettyNames[index]);
    });
  });

  it('should render last tooltip by default', () => {
    const stats = [
      {
        key: 'low',
        count: 9,
        color: 'green',
      },
      {
        key: 'medium',
        count: 90,
        color: 'red',
      },
      {
        key: 'high',
        count: 900,
        color: 'red',
      },
    ];

    const { container } = render(
      <DistributionBar stats={stats} data-test-subj={testSubj} hideLastTooltip={true} />
    );
    expect(container).toBeInTheDocument();
    const parts = container.querySelectorAll(`[classname*="distribution_bar--tooltip"]`);
    parts.forEach((part, index) => {
      if (index < parts.length - 1) {
        expect(part).toHaveStyle({ opacity: 0 });
      } else {
        expect(part).toHaveStyle({ opacity: 1 });
      }
    });
  });

  it('should not render last tooltip when hideLastTooltip is true', () => {
    const stats = [
      {
        key: 'low',
        count: 9,
        color: 'green',
      },
      {
        key: 'medium',
        count: 90,
        color: 'red',
      },
      {
        key: 'high',
        count: 900,
        color: 'red',
      },
    ];

    const { container } = render(
      <DistributionBar stats={stats} data-test-subj={testSubj} hideLastTooltip={true} />
    );
    expect(container).toBeInTheDocument();
    const parts = container.querySelectorAll(`[classname*="distribution_bar--tooltip"]`);
    parts.forEach((part) => {
      expect(part).toHaveStyle({ opacity: 0 });
    });
  });

  describe('tooltip overflow edge cases', () => {
    let mockGetBoundingClientRect: jest.SpyInstance;

    beforeEach(() => {
      mockGetBoundingClientRect = jest.spyOn(Element.prototype, 'getBoundingClientRect');
    });

    afterEach(() => {
      mockGetBoundingClientRect.mockRestore();
    });

    it('should add flipped tooltip attribute for small segments', () => {
      const containerRect = {
        left: 0,
        right: 500,
        width: 500,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      const smallPartRect = {
        left: 0,
        right: 50,
        width: 50,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      const tooltipContentRect = {
        left: 0,
        right: 120,
        width: 120,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      const largePartRect = {
        left: 250,
        right: 500,
        width: 250,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      mockGetBoundingClientRect
        .mockReturnValueOnce(containerRect)
        .mockReturnValueOnce(smallPartRect)
        .mockReturnValueOnce(tooltipContentRect)
        .mockReturnValueOnce(largePartRect)
        .mockReturnValueOnce(tooltipContentRect);

      const stats = [
        {
          key: 'small',
          count: 1,
          color: 'green',
          label: 'Small',
        },
        {
          key: 'large',
          count: 1000,
          color: 'red',
          label: 'Large',
        },
      ];

      const { container } = render(<DistributionBar stats={stats} data-test-subj={testSubj} />);
      expect(container).toBeInTheDocument();

      const parts = container.querySelectorAll(`[data-test-subj="${testSubj}__part"]`);
      expect(parts.length).toEqual(stats.length);

      expect(parts[0].getAttribute('data-tooltip-flipped')).toBe('true');

      expect(parts[1].getAttribute('data-tooltip-flipped')).toBe('false');
    });

    it('should not flip tooltip when segment is in the right half and flipping would cause more overflow', () => {
      // Segment near the right side: flipping would extend the tooltip further right than
      // the current left overflow — so keep right-aligned.
      const containerRect = {
        left: 0,
        right: 300,
        width: 300,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
      const partRect = {
        left: 200,
        right: 220,
        width: 20,
        top: 0,
        bottom: 0,
        x: 200,
        y: 0,
        toJSON: () => ({}),
      };
      // Content is 250px wide: right-aligned overflows left by 30px; flipped overflows right by 120px.
      // The right side has only 100px of space vs 220px on the left, so don't flip.
      const tooltipContentRect = {
        left: 0,
        right: 250,
        width: 250,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      mockGetBoundingClientRect
        .mockReturnValueOnce(containerRect)
        .mockReturnValueOnce(partRect)
        .mockReturnValueOnce(tooltipContentRect);

      const stats = [
        {
          key: 'right-side',
          count: 10,
          color: 'orange',
          label: 'Right Side',
        },
      ];

      const { container } = render(<DistributionBar stats={stats} data-test-subj={testSubj} />);
      const parts = container.querySelectorAll(`[data-test-subj="${testSubj}__part"]`);
      expect(parts[0].getAttribute('data-tooltip-flipped')).toBe('false');
    });

    it('should not flip tooltip when there is enough space', () => {
      const containerRect = {
        left: 0,
        right: 500,
        width: 500,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
      const partRect = {
        left: 200,
        right: 500,
        width: 300,
        top: 0,
        bottom: 0,
        x: 200,
        y: 0,
        toJSON: () => ({}),
      };
      const tooltipRect = {
        left: 0,
        right: 120,
        width: 120,
        top: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };

      mockGetBoundingClientRect
        .mockReturnValueOnce(containerRect)
        .mockReturnValueOnce(partRect)
        .mockReturnValueOnce(tooltipRect);

      const stats = [
        {
          key: 'medium',
          count: 500,
          color: 'yellow',
          label: 'Medium',
        },
      ];

      const { container } = render(<DistributionBar stats={stats} data-test-subj={testSubj} />);

      const parts = container.querySelectorAll(`[data-test-subj="${testSubj}__part"]`);
      expect(parts[0].getAttribute('data-tooltip-flipped')).toBe('false');
    });
  });

  // todo: test tooltip visibility logic

  it('should let hidden labels catch the pointer by default, and not when isLabelInteractive is false', () => {
    const stats = [
      { key: 'a', count: 1, color: 'red' },
      { key: 'b', count: 9, color: 'green' },
    ];
    const getLabelBox = (isLabelInteractive?: boolean) => {
      const { container, unmount } = render(
        <DistributionBar
          stats={stats}
          isLabelInteractive={isLabelInteractive}
          data-test-subj={testSubj}
        />
      );
      const box = container.querySelector(`[data-test-subj="${testSubj}__part"] > div`);
      const pointerEvents = box ? getComputedStyle(box).pointerEvents : undefined;
      unmount();
      return pointerEvents;
    };

    expect(getLabelBox()).not.toEqual('none');
    expect(getLabelBox(false)).toEqual('none');
  });
});
