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
    ({ left: 0, top: 0, width: 600, height: 10, right: 600, bottom: 10 }) as DOMRect;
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
      ({ left: 100, width: 200, top: 0, height: 10, right: 300, bottom: 10 }) as DOMRect;

    fireEvent(slider, new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }));

    expect(onSeek).toHaveBeenCalledWith(30_000);
  });

  it('moves the position while dragging and stops when released', () => {
    const { slider, onSeek } = renderTimeline();
    railOf(slider).getBoundingClientRect = () =>
      ({ left: 0, width: 200, top: 0, height: 10, right: 200, bottom: 10 }) as DOMRect;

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
      ({ left: 0, width: 200, top: 0, height: 10, right: 200, bottom: 10 }) as DOMRect;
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
    railOf(slider).getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;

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

      const tick = screen.getByLabelText('Page view at 0:20: checkout');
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
      expect(screen.getByText('Page view at 0:20')).toBeInTheDocument();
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

    it('lists the most severe events of a merged marker first, however late they came', async () => {
      const restore = withWidth();
      renderTimeline({
        markers: [
          ...Array.from({ length: 6 }, (_, index) =>
            marker(`click-${index}`, 'click', 20_000 + index * 10)
          ),
          { ...marker('late-page', 'navigation', 20_100), label: '/late' },
          { ...marker('late-error', 'error', 20_120), label: 'late boom' },
        ],
      });

      fireEvent.mouseOver(screen.getByTestId('sessionReplayMarker'));

      const details = await screen.findByTestId('sessionReplayMarkerDetails');
      const rows = [...details.querySelectorAll('p')].map((row) => row.textContent);
      expect(rows[0]).toContain('late boom');
      expect(rows[1]).toContain('/late');
      expect(rows).toHaveLength(6);
      expect(rows[5]).toBe('and 3 more');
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

    it('draws a lone marker that carries an icon as that icon, centred on the start of the line', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [{ ...marker('start', 'navigation', 0), icon: 'document' }],
      });

      const icon = screen.getByTestId('sessionReplayMarker');
      expect(icon.querySelector('[data-euiicon-type="document"]')).not.toBeNull();
      expect(icon.parentElement?.style.left).toBe('0px');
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

  describe('segment markers', () => {
    const pages = [
      marker('home', 'navigation', 0),
      marker('search', 'navigation', 20_000),
      marker('cart', 'navigation', 40_000),
    ];
    const styles = {
      navigation: {
        splitsLine: true,
        breakOffsetPx: 2,
        icon: 'document',
        clusterIcon: 'documents',
        palette: ['red', 'blue', 'green'],
      },
    } as const;

    it('colours the line in segments, one for each of these markers', () => {
      const restore = withWidth();
      renderTimeline({ markers: pages, markerStyles: styles });

      const colors = [...screen.getByTestId('sessionReplaySegments').children].map((segment) =>
        segment.getAttribute('data-segment-color')
      );
      expect(colors).toEqual(['red', 'blue', 'green']);
      restore();
    });

    it('breaks the line at each marker after the first', () => {
      const restore = withWidth();
      renderTimeline({ markers: pages, markerStyles: styles });

      const breaks = screen.getAllByTestId('sessionReplaySegmentBreak');
      expect(breaks.map((gap) => [gap.style.left, gap.style.width])).toEqual([
        ['198px', '4px'],
        ['398px', '4px'],
      ]);
      restore();
    });

    it('keeps the line whole when the offset is 0', () => {
      const restore = withWidth();
      renderTimeline({
        markers: pages,
        markerStyles: { navigation: { splitsLine: true, breakOffsetPx: 0 } },
      });

      expect(screen.queryByTestId('sessionReplaySegmentBreak')).not.toBeInTheDocument();
      restore();
    });

    it('draws the markers as icons beneath the line, in the colour of their segment', () => {
      const restore = withWidth();
      renderTimeline({ markers: pages, markerStyles: styles });

      const icons = screen.getAllByTestId('sessionReplayMarker');
      expect(icons.map((icon) => icon.getAttribute('data-placement'))).toEqual([
        'below',
        'below',
        'below',
      ]);
      expect(icons.map((icon) => icon.style.color)).toEqual(['red', 'blue', 'green']);
      expect(icons[0].querySelector('[data-euiicon-type="document"]')).not.toBeNull();
      expect(screen.getByTestId('sessionReplayTimeline')).toHaveAttribute(
        'data-lane-below',
        'true'
      );
      restore();
    });

    it('merges close markers into one cluster icon in the last colour of the palette', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [...pages, marker('cart-2', 'navigation', 40_300)],
        markerStyles: styles,
      });

      const icons = screen.getAllByTestId('sessionReplayMarker');
      expect(icons).toHaveLength(3);
      expect(icons[2]).toHaveAttribute('data-merged', 'true');
      expect(icons[2].querySelector('[data-euiicon-type="documents"]')).not.toBeNull();
      expect(icons[2].style.color).toBe('green');
      // The second marker of the cluster sits too close to leave a gap of its own.
      expect(screen.getAllByTestId('sessionReplaySegmentBreak')).toHaveLength(2);
      restore();
    });

    it('keeps the other markers in their own placement', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [...pages, marker('click', 'click', 10_000)],
        markerStyles: { ...styles, click: { placement: 'behind' } },
      });

      const click = screen
        .getAllByTestId('sessionReplayMarker')
        .find((element) => element.getAttribute('data-marker-kind') === 'click');
      expect(click).toHaveAttribute('data-placement', 'behind');
      restore();
    });
  });

  describe('placement and shape', () => {
    const click = [marker('click', 'click', 10_000)];

    it('puts every marker below the line, as a square, by default', () => {
      const restore = withWidth();
      renderTimeline({ markers: click });

      const [square] = screen.getAllByTestId('sessionReplayMarker');
      expect(square).toHaveAttribute('data-placement', 'below');
      expect(square).toHaveAttribute('data-shape', 'square');
      expect(screen.getByTestId('sessionReplayTimeline')).toHaveAttribute(
        'data-lane-below',
        'true'
      );
      expect(screen.getByTestId('sessionReplayTimeline')).toHaveAttribute(
        'data-lane-above',
        'false'
      );
      restore();
    });

    it.each(['dot', 'tick'] as const)('draws the %s shape a kind asks for', (shape) => {
      const restore = withWidth();
      renderTimeline({ markers: click, markerStyles: { click: { shape } } });

      expect(screen.getByTestId('sessionReplayMarker')).toHaveAttribute('data-shape', shape);
      restore();
    });

    it('sizes a tick by its width', () => {
      const restore = withWidth();
      renderTimeline({ markers: click, markerStyles: { click: { shape: 'tick', size: 's' } } });

      expect(screen.getByTestId('sessionReplayMarker').style.width).toBe('4px');
      restore();
    });

    it('sizes a square by its width and height', () => {
      const restore = withWidth();
      renderTimeline({ markers: click, markerStyles: { click: { size: 'm' } } });

      expect(screen.getByTestId('sessionReplayMarker').style.width).toBe('12px');
      restore();
    });

    it('draws squares at 4px by default', () => {
      const restore = withWidth();
      renderTimeline({ markers: click });

      expect(screen.getByTestId('sessionReplayMarker').style.width).toBe('4px');
      restore();
    });

    it.each([
      ['xxs', '8px'],
      ['xs', '12px'],
      ['l', '24px'],
    ] as const)('sizes an icon by its size, %s being %s', (size, pixels) => {
      const restore = withWidth();
      renderTimeline({
        markers: [{ ...marker('page', 'navigation', 10_000), icon: 'document' }],
        markerStyles: { navigation: { size } },
      });

      const glyph = screen
        .getByTestId('sessionReplayMarker')
        .querySelector<HTMLElement>('[data-euiicon-type="document"]');
      expect(glyph?.style.width).toBe(pixels);
      expect(glyph?.style.height).toBe(pixels);
      restore();
    });

    describe('a gap before the line for an icon at the very start', () => {
      const first = { ...marker('start', 'navigation', 0), icon: 'document' } as const;
      const gap = () => screen.getByTestId('sessionReplayTimeline').getAttribute('data-start-gap');

      it('is left when the icon is drawn behind the line, and the icon sits in it', () => {
        const restore = withWidth();
        renderTimeline({ markers: [first], markerStyles: { navigation: { placement: 'behind' } } });

        expect(gap()).toBe('true');
        expect(screen.getByTestId('sessionReplayMarker').parentElement?.style.left).toBe('-8px');
        restore();
      });

      it.each(['below', 'above'] as const)(
        'is not left when the icon is %s the line',
        (placement) => {
          const restore = withWidth();
          renderTimeline({ markers: [first], markerStyles: { navigation: { placement } } });

          expect(gap()).toBe('false');
          restore();
        }
      );

      it('is not left when the marker at the start has no icon', () => {
        const restore = withWidth();
        renderTimeline({
          markers: [marker('start', 'navigation', 0)],
          markerStyles: { navigation: { placement: 'behind' } },
        });

        expect(gap()).toBe('false');
        restore();
      });

      it('is not left when the icon is behind the line further along', () => {
        const restore = withWidth();
        renderTimeline({
          markers: [{ ...first, timestamp: START + 20_000 }],
          markerStyles: { navigation: { placement: 'behind' } },
        });

        expect(gap()).toBe('false');
        restore();
      });
    });

    it('makes room only on the side the markers are on', () => {
      const restore = withWidth();
      renderTimeline({ markers: click, markerStyles: { click: { placement: 'above' } } });

      const timeline = screen.getByTestId('sessionReplayTimeline');
      expect(timeline).toHaveAttribute('data-lane-above', 'true');
      expect(timeline).toHaveAttribute('data-lane-below', 'false');
      restore();
    });

    it('lets the bar reach as far as the furthest marker of each side', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [...click, marker('error', 'error', 20_000)],
        markerStyles: { click: { placementOffsetPx: 20 }, error: { placement: 'above' } },
      });

      const timeline = screen.getByTestId('sessionReplayTimeline');
      // The offset plus half the 4px square.
      expect(timeline.style.getPropertyValue('--sessionReplayBelowReach')).toBe('22px');
      expect(timeline.style.getPropertyValue('--sessionReplayAboveReach')).toBe('10px');
      restore();
    });

    it('ignores the offset of markers behind the line', () => {
      const restore = withWidth();
      renderTimeline({
        markers: click,
        markerStyles: { click: { placement: 'behind', placementOffsetPx: 20 } },
      });

      expect(
        screen
          .getByTestId('sessionReplayTimeline')
          .style.getPropertyValue('--sessionReplayBelowReach')
      ).toBe('');
      restore();
    });

    it('makes no room for markers behind the line', () => {
      const restore = withWidth();
      renderTimeline({ markers: click, markerStyles: { click: { placement: 'behind' } } });

      const timeline = screen.getByTestId('sessionReplayTimeline');
      expect(timeline).toHaveAttribute('data-lane-above', 'false');
      expect(timeline).toHaveAttribute('data-lane-below', 'false');
      restore();
    });

    it('merges only the markers that share a placement', () => {
      const restore = withWidth();
      renderTimeline({
        markers: [marker('click', 'click', 10_000), marker('error', 'error', 10_100)],
        markerStyles: { error: { placement: 'above' } },
      });

      expect(screen.getAllByTestId('sessionReplayMarker')).toHaveLength(2);
      restore();
    });
  });
});
