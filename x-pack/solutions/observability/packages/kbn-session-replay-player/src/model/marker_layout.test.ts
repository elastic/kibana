/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarker } from '../types';
import {
  bySeverity,
  isIconAtStart,
  laneReachPx,
  layoutMarkerLanes,
  layoutMarkers,
} from './marker_layout';
import type { ReplayMarkerStyles } from '../types';

const marker = (id: string, kind: ReplayMarker['kind'], timestamp: number): ReplayMarker => ({
  id,
  kind,
  timestamp,
  label: id,
});

const options = { startTimestamp: 1_000, endTimestamp: 11_000, widthPx: 1_000 };

describe('layoutMarkers', () => {
  it('positions markers proportionally on the timeline', () => {
    const buckets = layoutMarkers(
      [marker('a', 'click', 1_000), marker('b', 'error', 6_000)],
      options
    );

    expect(buckets.map(({ offsetMs, positionPx }) => [offsetMs, positionPx])).toEqual([
      [0, 0],
      [5_000, 500],
    ]);
  });

  it('groups markers closer than the minimum spacing and keeps all of them', () => {
    const buckets = layoutMarkers(
      [marker('a', 'click', 1_000), marker('b', 'click', 1_050), marker('c', 'click', 6_000)],
      options
    );

    expect(buckets).toHaveLength(2);
    expect(buckets[0].markers.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(buckets[0].offsetMs).toBe(0);
  });

  it('shows the highest-priority kind of a bucket so errors are never hidden by clicks', () => {
    const [bucket] = layoutMarkers(
      [marker('c', 'click', 1_000), marker('n', 'navigation', 1_020), marker('e', 'error', 1_040)],
      options
    );

    expect(bucket.kind).toBe('error');
    expect(bucket.markers).toHaveLength(3);
  });

  it('prefers navigation over click', () => {
    const [bucket] = layoutMarkers(
      [marker('c', 'click', 1_000), marker('n', 'navigation', 1_020)],
      options
    );

    expect(bucket.kind).toBe('navigation');
  });

  it('clamps markers just outside the recording and drops markers far outside it', () => {
    const buckets = layoutMarkers(
      [
        marker('early', 'click', 500),
        marker('late', 'click', 11_800),
        marker('too-early', 'click', -5_000),
        marker('too-late', 'click', 20_000),
      ],
      options
    );

    expect(buckets.map(({ markers, offsetMs }) => [markers[0].id, offsetMs])).toEqual([
      ['early', 0],
      ['late', 10_000],
    ]);
  });

  it('respects a custom spacing', () => {
    const closeMarkers = [marker('a', 'click', 1_000), marker('b', 'click', 1_500)];

    expect(layoutMarkers(closeMarkers, { ...options, minSpacingPx: 100 })).toHaveLength(1);
    expect(layoutMarkers(closeMarkers, { ...options, minSpacingPx: 1 })).toHaveLength(2);
  });

  it('orders buckets by offset regardless of input order', () => {
    const buckets = layoutMarkers(
      [marker('b', 'click', 9_000), marker('a', 'click', 2_000)],
      options
    );

    expect(buckets.map(({ markers }) => markers[0].id)).toEqual(['a', 'b']);
  });

  it.each([
    ['a zero-length recording', { ...options, endTimestamp: 1_000 }],
    ['a zero width', { ...options, widthPx: 0 }],
  ])('returns no buckets for %s', (_name, layoutOptions) => {
    expect(layoutMarkers([marker('a', 'click', 1_000)], layoutOptions)).toEqual([]);
  });

  describe('styles', () => {
    const pages = (...offsetsMs: number[]): ReplayMarker[] =>
      offsetsMs.map((offsetMs, index) => marker(`page-${index}`, 'navigation', 1_000 + offsetMs));
    const colorsOf = (markers: ReplayMarker[], styles?: ReplayMarkerStyles) =>
      layoutMarkers(markers, { ...options, styles }).map(({ color }) => color);

    it('leaves the colour to the theme without a style', () => {
      expect(colorsOf(pages(0, 4_000))).toEqual([undefined, undefined]);
    });

    it('hands the palette out in time order, repeating it', () => {
      const markers = pages(8_000, 0, 4_000);

      expect(colorsOf(markers, { navigation: { palette: ['red', 'blue'] } })).toEqual([
        'red',
        'blue',
        'red',
      ]);
    });

    it('counts the markers of each kind on their own', () => {
      const markers = [marker('c', 'click', 1_000), ...pages(4_000), marker('d', 'click', 9_000)];

      expect(
        colorsOf(markers, {
          click: { palette: ['red', 'blue'] },
          navigation: { palette: ['green'] },
        })
      ).toEqual(['red', 'green', 'blue']);
    });

    it('prefers the colour of the marker, then the palette, then the solid colour', () => {
      const markers = [{ ...pages(0)[0], color: 'own' }, ...pages(4_000)];

      expect(
        colorsOf(markers, { navigation: { color: 'solid', palette: ['red', 'blue'] } })
      ).toEqual(['own', 'blue']);
      expect(colorsOf(pages(0), { navigation: { color: 'solid' } })).toEqual(['solid']);
    });

    describe('merged markers', () => {
      const close = pages(0, 20);

      it('use the cluster colour', () => {
        const [bucket] = layoutMarkers(close, {
          ...options,
          styles: { navigation: { palette: ['red', 'blue'], clusterColor: 'gray' } },
        });

        expect(bucket.color).toBe('gray');
      });

      it('use the last colour of the palette without one', () => {
        const [bucket] = layoutMarkers(close, {
          ...options,
          styles: { navigation: { color: 'solid', palette: ['red', 'blue', 'green'] } },
        });

        expect(bucket.color).toBe('green');
      });

      it('use the solid colour without a palette, and the theme without a style', () => {
        const solid = layoutMarkers(close, {
          ...options,
          styles: { navigation: { color: 'solid' } },
        });
        const unstyled = layoutMarkers(close, options);

        expect([solid[0].color, unstyled[0].color]).toEqual(['solid', undefined]);
      });

      it('use the cluster icon, else the icon the markers have', () => {
        const styled = (style: ReplayMarkerStyles['navigation']) =>
          layoutMarkers(close, { ...options, styles: { navigation: style } })[0].icon;

        expect(styled({ icon: 'document', clusterIcon: 'documents' })).toBe('documents');
        expect(styled({ icon: 'document' })).toBe('document');
        expect(
          layoutMarkers([{ ...close[0], icon: 'pin' }, close[1]], {
            ...options,
            styles: { navigation: { color: 'red' } },
          })[0].icon
        ).toBe('pin');
      });

      it('are a tick where the kind has no style', () => {
        const [bucket] = layoutMarkers([{ ...close[0], icon: 'pin' }, close[1]], options);

        expect(bucket.icon).toBeUndefined();
      });
    });

    it('gives a marker the icon of its kind unless it has its own', () => {
      const markers = [{ ...pages(0)[0], icon: 'pin' }, ...pages(5_000)];

      const buckets = layoutMarkers(markers, {
        ...options,
        styles: { navigation: { icon: 'document' } },
      });

      expect(buckets.map(({ icon }) => icon)).toEqual(['pin', 'document']);
    });
  });
});

describe('layoutMarkerLanes', () => {
  it('places every kind below the line, as a square, unless it is styled otherwise', () => {
    const buckets = layoutMarkerLanes([marker('a', 'click', 1_000)], options);

    expect(buckets.map(({ placement, shape }) => [placement, shape])).toEqual([
      ['below', 'square'],
    ]);
  });

  it('takes the placement and shape of the kind from its style', () => {
    const buckets = layoutMarkerLanes([marker('a', 'error', 1_000)], {
      ...options,
      styles: { error: { placement: 'above', shape: 'tick' } },
    });

    expect(buckets.map(({ placement, shape }) => [placement, shape])).toEqual([['above', 'tick']]);
  });

  it('keeps markers of different placements apart even when they sit at the same moment', () => {
    const buckets = layoutMarkerLanes([marker('a', 'click', 1_000), marker('b', 'error', 1_000)], {
      ...options,
      styles: { error: { placement: 'behind' } },
    });

    expect(buckets.map(({ placement, markers }) => [placement, markers.length])).toEqual([
      ['behind', 1],
      ['below', 1],
    ]);
  });

  it('merges markers that share a placement and sit close together', () => {
    const buckets = layoutMarkerLanes(
      [marker('a', 'click', 1_000), marker('b', 'click', 1_050)],
      options
    );

    expect(buckets).toHaveLength(1);
    expect(buckets[0].markers).toHaveLength(2);
  });

  it('merges sooner in a lane that holds icons, which are wider', () => {
    // 12px apart: far enough for squares, too close for icons.
    const markers = [marker('a', 'navigation', 1_000), marker('b', 'navigation', 1_120)];

    expect(layoutMarkerLanes(markers, options)).toHaveLength(2);
    expect(
      layoutMarkerLanes(markers, { ...options, styles: { navigation: { icon: 'document' } } })
    ).toHaveLength(1);
  });

  it('puts markers 8px from the line, and icons 12px, unless their kind says otherwise', () => {
    const [byDefault] = layoutMarkerLanes([marker('a', 'click', 1_000)], options);
    const [icon] = layoutMarkerLanes(
      [{ ...marker('a', 'navigation', 1_000), icon: 'document' }],
      options
    );
    const [custom] = layoutMarkerLanes([marker('a', 'click', 1_000)], {
      ...options,
      styles: { click: { placementOffsetPx: 20 } },
    });

    expect([byDefault.offsetPx, icon.offsetPx, custom.offsetPx]).toEqual([8, 12, 20]);
  });

  it('never puts a marker on the other side of the line', () => {
    const [bucket] = layoutMarkerLanes([marker('a', 'click', 1_000)], {
      ...options,
      styles: { click: { placementOffsetPx: -5 } },
    });

    expect(bucket.offsetPx).toBe(0);
  });

  it('sizes ticks from 1px and squares and dots from 4px by default', () => {
    const [square] = layoutMarkerLanes([marker('a', 'click', 1_000)], options);
    const [tick] = layoutMarkerLanes([marker('a', 'click', 1_000)], {
      ...options,
      styles: { click: { shape: 'tick' } },
    });

    expect([square.sizePx, tick.sizePx]).toEqual([4, 1]);
  });

  it('merges later when the markers are bigger', () => {
    // 12px apart: clear of each other as 4px squares, not as 16px ones.
    const markers = [marker('a', 'click', 1_000), marker('b', 'click', 1_120)];

    expect(layoutMarkerLanes(markers, options)).toHaveLength(2);
    expect(
      layoutMarkerLanes(markers, { ...options, styles: { click: { size: 'l' } } })
    ).toHaveLength(1);
  });

  it.each([
    ['xxs', 8],
    ['xs', 12],
    ['s', 16],
    ['m', 20],
    ['l', 24],
  ] as const)('draws an icon %s at %ipx, 12px by default', (size, pixels) => {
    const iconMarker = { ...marker('a', 'navigation', 1_000), icon: 'document' as const };
    const [sized] = layoutMarkerLanes([iconMarker], {
      ...options,
      styles: { navigation: { size } },
    });
    const [byDefault] = layoutMarkerLanes([iconMarker], options);

    expect([sized.sizePx, byDefault.sizePx]).toEqual([pixels, 12]);
  });

  it('reaches further for an icon, which has space around it', () => {
    const iconMarker = { ...marker('a', 'navigation', 1_000), icon: 'document' as const };
    const [icon] = layoutMarkerLanes([iconMarker], options);
    const [square] = layoutMarkerLanes([marker('a', 'click', 1_000)], options);

    expect([icon.extentPx, square.extentPx]).toEqual([16, 4]);
  });

  describe('laneReachPx', () => {
    const reach = (styles: ReplayMarkerStyles, placement: 'above' | 'below') =>
      laneReachPx(
        layoutMarkerLanes(
          [marker('a', 'click', 1_000), { ...marker('b', 'error', 6_000), icon: 'warning' }],
          { ...options, styles }
        ),
        placement
      );

    it('is the offset plus half of what the furthest marker spans', () => {
      // A 4px square at 8px, and a 12px icon with 2px around it at 12px.
      expect(reach({}, 'below')).toBe(20);
      expect(reach({ click: { placementOffsetPx: 20 } }, 'below')).toBe(22);
    });

    it('is undefined where the lane holds nothing', () => {
      expect(reach({}, 'above')).toBeUndefined();
    });
  });
});

describe('layoutMarkers of a page next to a click', () => {
  const styles: ReplayMarkerStyles = {
    navigation: { palette: ['red', 'blue'], icon: 'document', clusterIcon: 'documents' },
  };

  it('keeps the page as it is, in its own colour and icon', () => {
    const [bucket] = layoutMarkers(
      [marker('page', 'navigation', 1_000), marker('click', 'click', 1_050)],
      { ...options, styles }
    );

    expect(bucket.markers).toHaveLength(2);
    expect([bucket.color, bucket.icon]).toEqual(['red', 'document']);
  });

  it('turns several pages into a cluster in the cluster colour and icon', () => {
    const [bucket] = layoutMarkers(
      [marker('a', 'navigation', 1_000), marker('b', 'navigation', 1_050)],
      { ...options, styles }
    );

    expect([bucket.color, bucket.icon]).toEqual(['blue', 'documents']);
  });
});

describe('isIconAtStart', () => {
  const first = { ...marker('start', 'navigation', 1_000), icon: 'document' } as const;
  const atStart = (placement: 'behind' | 'below', markerAtStart: ReplayMarker = first): boolean => {
    const [bucket] = layoutMarkerLanes([markerAtStart], {
      ...options,
      styles: { navigation: { placement } },
    });
    return isIconAtStart(bucket);
  };

  it('holds for an icon behind the line at the very start', () => {
    expect(atStart('behind')).toBe(true);
  });

  it('does not hold below the line, without an icon, or further along', () => {
    expect([
      atStart('below'),
      atStart('behind', marker('start', 'navigation', 1_000)),
      atStart('behind', { ...first, timestamp: 6_000 }),
    ]).toEqual([false, false, false]);
  });
});

describe('bySeverity', () => {
  it('lists errors, then page changes, then clicks', () => {
    const ordered = bySeverity([
      marker('click-1', 'click', 1_000),
      marker('page', 'navigation', 1_010),
      marker('error', 'error', 1_020),
    ]);

    expect(ordered.map(({ id }) => id)).toEqual(['error', 'page', 'click-1']);
  });

  it('keeps the time order within a kind', () => {
    const ordered = bySeverity([
      marker('click-1', 'click', 1_000),
      marker('error-1', 'error', 1_010),
      marker('click-2', 'click', 1_020),
      marker('error-2', 'error', 1_030),
    ]);

    expect(ordered.map(({ id }) => id)).toEqual(['error-1', 'error-2', 'click-1', 'click-2']);
  });

  it('leaves the markers it is given as they were', () => {
    const markers = [marker('click', 'click', 1_000), marker('error', 'error', 1_010)];
    bySeverity(markers);

    expect(markers.map(({ id }) => id)).toEqual(['click', 'error']);
  });
});
