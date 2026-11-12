/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Timeline } from './timeline';
import type { ReplayMarker } from '../types';

const START = 1_000_000;

const marker = (id: string, kind: ReplayMarker['kind'], offsetMs: number): ReplayMarker => ({
  id,
  kind,
  timestamp: START + offsetMs,
  label: id,
});

const renderTimeline = (props: Partial<React.ComponentProps<typeof Timeline>> = {}) => {
  const onSeek = jest.fn();
  render(
    <Timeline
      offsetMs={10_000}
      durationMs={60_000}
      startTimestamp={START}
      onSeek={onSeek}
      {...props}
    />
  );
  return { onSeek, slider: screen.getByRole('slider', { name: 'Replay position' }) };
};

// jsdom reports no layout; give every element a width so markers and ranges can be placed.
const withWidth = () => {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 600, height: 10, right: 600, bottom: 10 } as DOMRect);
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
};

const railOf = (slider: HTMLElement): HTMLElement => {
  const rail = slider.firstElementChild;
  if (!(rail instanceof HTMLElement)) {
    throw new Error('The slider has no rail');
  }
  return rail;
};

describe('Timeline', () => {
  it('exposes the position to assistive technology', () => {
    const { slider } = renderTimeline();

    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '60000');
    expect(slider).toHaveAttribute('aria-valuenow', '10000');
    expect(slider).toHaveAttribute('aria-valuetext', '0:10 of 1:00');
  });

  it('seeks with the keyboard', () => {
    const { slider, onSeek } = renderTimeline();

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyDown(slider, { key: 'End' });

    expect(onSeek).toHaveBeenNthCalledWith(1, 15_000);
    expect(onSeek).toHaveBeenNthCalledWith(2, 60_000);
  });

  it('leaves other keys alone', () => {
    const { slider, onSeek } = renderTimeline();

    fireEvent.keyDown(slider, { key: 'a' });

    expect(onSeek).not.toHaveBeenCalled();
  });

  it('seeks to a point on the track by pointer', () => {
    const { slider, onSeek } = renderTimeline();
    railOf(slider).getBoundingClientRect = () =>
      ({ left: 100, width: 200, top: 0, height: 10, right: 300, bottom: 10 } as DOMRect);

    fireEvent(slider, new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }));

    expect(onSeek).toHaveBeenCalledWith(30_000);
  });

  it('moves the position while dragging and stops when released', () => {
    const { slider, onSeek } = renderTimeline();
    railOf(slider).getBoundingClientRect = () =>
      ({ left: 0, width: 200, top: 0, height: 10, right: 200, bottom: 10 } as DOMRect);

    fireEvent(slider, new MouseEvent('pointerdown', { bubbles: true, clientX: 20 }));
    fireEvent(slider, new MouseEvent('pointermove', { bubbles: true, clientX: 100 }));
    fireEvent(slider, new MouseEvent('pointerup', { bubbles: true, clientX: 100 }));
    onSeek.mockClear();
    fireEvent(slider, new MouseEvent('pointermove', { bubbles: true, clientX: 150 }));

    expect(onSeek).not.toHaveBeenCalled();
  });

  it('grabs the handle without jumping, then follows the pointer', () => {
    const { slider, onSeek } = renderTimeline();
    railOf(slider).getBoundingClientRect = () =>
      ({ left: 0, width: 200, top: 0, height: 10, right: 200, bottom: 10 } as DOMRect);
    const handle = screen.getByTestId('sessionReplayTimelineHandle');

    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 40 }));
    expect(onSeek).not.toHaveBeenCalled();
    expect(handle).toHaveAttribute('data-dragging', 'true');

    fireEvent(slider, new MouseEvent('pointermove', { bubbles: true, clientX: 100 }));
    expect(onSeek).toHaveBeenLastCalledWith(30_000);
  });

  it('places the handle at the current position', () => {
    renderTimeline({ offsetMs: 15_000 });

    expect(screen.getByTestId('sessionReplayTimelineHandle')).toHaveStyle({ left: '25%' });
  });

  it('does not seek an empty recording', () => {
    const { slider, onSeek } = renderTimeline({ durationMs: 0, offsetMs: 0 });
    railOf(slider).getBoundingClientRect = () => ({ left: 0, width: 200 } as DOMRect);

    fireEvent(slider, new MouseEvent('pointerdown', { bubbles: true, clientX: 100 }));

    expect(onSeek).not.toHaveBeenCalled();
  });

  describe('inactive stretches', () => {
    it('paints the stretches without activity on the line', () => {
      const restore = withWidth();
      renderTimeline({
        idleRanges: [
          { startMs: 10_000, endMs: 40_000 },
          { startMs: 50_000, endMs: 50_050 },
        ],
      });

      const painted = screen.getAllByTestId('sessionReplayIdleRange');

      expect(painted).toHaveLength(1);
      expect(painted[0]).toHaveStyle({ width: '50%' });
      restore();
    });

    it('says in the position text that there was no activity', () => {
      const { slider } = renderTimeline({
        offsetMs: 20_000,
        idleRanges: [{ startMs: 10_000, endMs: 40_000 }],
      });

      expect(slider).toHaveAttribute('aria-valuetext', '0:20 of 1:00, no activity');
    });

    it('paints nothing when there are none', () => {
      renderTimeline();

      expect(screen.queryByTestId('sessionReplayIdleRange')).not.toBeInTheDocument();
    });
  });

  describe('markers', () => {
    it('seeks to a marker and names it', () => {
      const restore = withWidth();
      const { onSeek } = renderTimeline({
        markers: [marker('checkout', 'navigation', 20_000)],
      });

      const tick = screen.getByLabelText('Page at 0:20: checkout');
      fireEvent(tick, new MouseEvent('pointerdown', { bubbles: true, clientX: 5 }));

      expect(onSeek).toHaveBeenCalledWith(20_000);
      restore();
    });

    it('merges close markers and shows the most important kind', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [
          marker('click-a', 'click', 20_000),
          marker('boom', 'error', 20_100),
          marker('click-b', 'click', 20_200),
        ],
      });

      const buttons = screen.getAllByTestId('sessionReplayMarker');

      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAttribute('data-marker-kind', 'error');
      expect(buttons[0]).toHaveAttribute('aria-label', '3 events from 0:20, including Error: boom');
      restore();
    });

    it('shows the details of a marker in a popup on hover', async () => {
      const restore = withWidth();
      renderTimeline({
        markers: [{ ...marker('checkout', 'navigation', 20_000), label: '/checkout?step=2' }],
      });

      fireEvent.mouseOver(screen.getByTestId('sessionReplayMarker'));

      const details = await screen.findByTestId('sessionReplayMarkerDetails');
      expect(details).toHaveTextContent('/checkout?step=2');
      expect(screen.getByText('Page at 0:20')).toBeInTheDocument();
      restore();
    });

    it('lists the events of a merged marker and counts the rest', async () => {
      const restore = withWidth();
      renderTimeline({
        markers: [
          marker('boom', 'error', 20_000),
          ...Array.from({ length: 6 }, (_, index) => marker(`click-${index}`, 'click', 20_050)),
        ],
      });

      fireEvent.mouseOver(screen.getByTestId('sessionReplayMarker'));

      const details = await screen.findByTestId('sessionReplayMarkerDetails');
      expect(screen.getByText('7 events from 0:20')).toBeInTheDocument();
      expect(details).toHaveTextContent('0:20 Error: boom');
      expect(details.querySelectorAll('p')).toHaveLength(6);
      expect(details).toHaveTextContent('and 2 more');
      restore();
    });

    it('draws a single event as a tick and merged events as one wider tick', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [
          marker('click', 'click', 10_000),
          marker('error-a', 'error', 30_000),
          marker('click-b', 'click', 30_050),
        ],
      });

      const [single, merged] = screen.getAllByTestId('sessionReplayMarker');
      expect(single).toHaveAttribute('data-marker-kind', 'click');
      expect(single).toHaveAttribute('data-offset-ms', '10000');
      expect(single).toHaveAttribute('data-merged', 'false');
      expect(merged).toHaveAttribute('data-marker-kind', 'error');
      expect(merged).toHaveAttribute('data-merged', 'true');
      expect(screen.queryByTestId('euiIcon')).not.toBeInTheDocument();
      restore();
    });

    it('seeks exactly to a merged marker when it is pressed', () => {
      const restore = withWidth();
      const { onSeek } = renderTimeline({
        markers: [marker('a', 'click', 30_000), marker('b', 'error', 30_050)],
      });

      fireEvent(
        screen.getByTestId('sessionReplayMarker'),
        new MouseEvent('pointerdown', { bubbles: true, clientX: 5 })
      );

      expect(onSeek).toHaveBeenCalledWith(30_000);
      restore();
    });

    it('draws a lone marker that carries an icon as that icon, in the gutter at the very start', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [{ ...marker('start', 'navigation', 0), icon: 'document' }],
      });

      const icon = screen.getByTestId('sessionReplayMarker');
      expect(icon.querySelector('[data-euiicon-type="document"]')).not.toBeNull();
      expect(icon.parentElement?.style.left).toMatch(/^calc\(.+ \/ -2\)$/);
      restore();
    });

    it('draws a merged marker as a tick even when one of its markers has an icon', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [
          { ...marker('start', 'navigation', 0), icon: 'document' },
          marker('click', 'click', 50),
        ],
      });

      const merged = screen.getByTestId('sessionReplayMarker');
      expect(merged).toHaveAttribute('data-merged', 'true');
      expect(merged.querySelector('[data-euiicon-type]')).toBeNull();
      restore();
    });

    it('places markers at the very start and end on the line', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [marker('start', 'navigation', 0), marker('end', 'navigation', 60_000)],
      });

      const lefts = screen
        .getAllByTestId('sessionReplayMarker')
        .map((tick) => tick.parentElement?.style.left);
      expect(lefts).toEqual(['0px', '600px']);
      restore();
    });

    it('shows no markers before the start of the recording is known', () => {
      renderTimeline({ startTimestamp: undefined, markers: [marker('a', 'error', 1_000)] });

      expect(screen.queryByTestId('sessionReplayMarker')).not.toBeInTheDocument();
    });
  });
});
