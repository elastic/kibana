/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildTrailUrlSearch,
  getEffectivePin,
  getPinUrlState,
  parseTrailUrlState,
} from './trail_url_state';

describe('trail_url_state', () => {
  it('defaults to 24h page 1', () => {
    expect(parseTrailUrlState('')).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
    expect(parseTrailUrlState('?')).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
  });

  it('ignores an invalid range', () => {
    expect(parseTrailUrlState('?range=1y')).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
    expect(parseTrailUrlState('?range=')).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
  });

  describe.each(['tpPage', 'fpPage', 'otherPage'] as const)('%s', (param) => {
    it('falls back to 1 for hostile values', () => {
      ['0', '-2', '1.5', 'abc', '', '201', '1e2', '%20', '9'.repeat(30)].forEach((value) => {
        expect(parseTrailUrlState(`?${param}=${value}`)[param]).toBe(1);
      });
    });

    it('accepts the bounds 1 and 200', () => {
      expect(parseTrailUrlState(`?${param}=1`)[param]).toBe(1);
      expect(parseTrailUrlState(`?${param}=200`)[param]).toBe(200);
    });

    it('defaults to 1 and is omitted from the URL at 1', () => {
      expect(parseTrailUrlState('')[param]).toBe(1);
      expect(buildTrailUrlSearch({ [param]: 1 })).toBe('');
      expect(buildTrailUrlSearch({ [param]: 3 })).toBe(`${param}=3`);
    });

    it('is independent of the other two page params', () => {
      const others = (['tpPage', 'fpPage', 'otherPage'] as const).filter((name) => name !== param);
      const parsed = parseTrailUrlState(`?${param}=4`);
      expect(parsed[param]).toBe(4);
      others.forEach((name) => expect(parsed[name]).toBe(1));
    });
  });

  it('ignores the legacy page param', () => {
    const parsed = parseTrailUrlState('?page=3');

    expect(parsed).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
    expect(parsed).not.toHaveProperty('page');
  });

  it('still opens a trail whose URL carries the legacy page param', () => {
    expect(parseTrailUrlState('?range=7d&page=3&trail=exec-1&view=graph')).toEqual({
      range: '7d',
      trail: 'exec-1',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'graph',
      onlyPath: false,
    });
  });

  it('never writes the legacy page param', () => {
    const legacyState = { trail: 't', page: 3 };

    expect(buildTrailUrlSearch(legacyState)).toBe('trail=t');
  });

  it('writes the three page params in order tpPage, fpPage, otherPage after range', () => {
    expect(
      buildTrailUrlSearch({
        range: '7d',
        otherPage: 4,
        fpPage: 3,
        tpPage: 2,
        trail: 't',
      })
    ).toBe('range=7d&tpPage=2&fpPage=3&otherPage=4&trail=t');
  });

  it('round-trips range, trail, alert, the three pages and view', () => {
    const state = {
      range: '30d' as const,
      trail: 'batch-1',
      alert: 'alert-9',
      tpPage: 3,
      fpPage: 2,
      otherPage: 5,
      view: 'graph' as const,
      onlyPath: false,
    };

    expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
    expect(parseTrailUrlState(`?${buildTrailUrlSearch(state)}`)).toEqual(state);
  });

  it('limits trail and alert to 128 characters', () => {
    const atLimit = 'a'.repeat(128);
    const overLimit = 'a'.repeat(129);

    expect(parseTrailUrlState(`?trail=${atLimit}&alert=${atLimit}`)).toMatchObject({
      trail: atLimit,
      alert: atLimit,
    });
    const parsed = parseTrailUrlState(`?trail=${overLimit}&alert=${overLimit}`);
    expect(parsed.trail).toBeUndefined();
    expect(parsed.alert).toBeUndefined();
    expect(parseTrailUrlState('?trail=&alert=')).toEqual({
      range: '24h',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary',
      onlyPath: false,
    });
  });

  it('omits defaults and keeps a stable key order when building', () => {
    expect(buildTrailUrlSearch({})).toBe('');
    expect(buildTrailUrlSearch({ range: '24h', tpPage: 1, view: 'summary' })).toBe('');
    expect(buildTrailUrlSearch({ alert: 'a', trail: 't', tpPage: 2, range: '7d' })).toBe(
      'range=7d&tpPage=2&trail=t&alert=a'
    );
  });

  describe('view', () => {
    it('reads view=graph as graph', () => {
      expect(parseTrailUrlState('?trail=t&view=graph').view).toBe('graph');
    });

    it('reads view=graph as graph when only an alert is open', () => {
      expect(parseTrailUrlState('?alert=a&view=graph').view).toBe('graph');
    });

    it('ignores view=graph when no trail or alert is open, so a later trail opens on the summary', () => {
      ['?view=graph', '?range=7d&tpPage=2&view=graph', '?trail=&view=graph'].forEach((search) => {
        expect(parseTrailUrlState(search).view).toBe('summary');
      });
      expect(parseTrailUrlState(`?trail=${'a'.repeat(129)}&view=graph`).view).toBe('summary');
    });

    it('falls back to summary when view is absent, empty or not a known view', () => {
      ['', '?trail=t', '?view=', '?view=bogus', '?view=summary', '?view=GRAPH'].forEach(
        (search) => {
          expect(parseTrailUrlState(search).view).toBe('summary');
        }
      );
    });

    it('writes view=graph after alert for a graph view with a trail or an alert open', () => {
      expect(buildTrailUrlSearch({ trail: 't', view: 'graph' })).toBe('trail=t&view=graph');
      expect(buildTrailUrlSearch({ alert: 'a', view: 'graph' })).toBe('alert=a&view=graph');
      expect(
        buildTrailUrlSearch({ alert: 'a', trail: 't', tpPage: 2, range: '7d', view: 'graph' })
      ).toBe('range=7d&tpPage=2&trail=t&alert=a&view=graph');
    });

    it('never writes the summary view', () => {
      expect(buildTrailUrlSearch({ trail: 't', view: 'summary' })).toBe('trail=t');
      expect(buildTrailUrlSearch({ trail: 't' })).toBe('trail=t');
    });

    it('drops view when no trail or alert is open', () => {
      expect(buildTrailUrlSearch({ view: 'graph' })).toBe('');
      expect(buildTrailUrlSearch({ range: '7d', tpPage: 2, view: 'graph' })).toBe(
        'range=7d&tpPage=2'
      );
    });

    it('drops view when the trail and alert ids are over the bound', () => {
      expect(buildTrailUrlSearch({ trail: 'a'.repeat(129), view: 'graph' })).toBe('');
    });
  });

  it('encodes ids that carry reserved characters', () => {
    const state = {
      range: '24h' as const,
      trail: 'a b&c=d',
      tpPage: 1,
      fpPage: 1,
      otherPage: 1,
      view: 'summary' as const,
      onlyPath: false,
    };

    expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
  });

  describe('pin and only', () => {
    it('reads pin with a trail and with an alert', () => {
      expect(parseTrailUrlState('?trail=t&pin=a1')).toMatchObject({ trail: 't', pin: 'a1' });
      expect(parseTrailUrlState('?alert=a0&pin=a1')).toMatchObject({ alert: 'a0', pin: 'a1' });
    });

    it('drops a stale pin and only when no trail or alert is open', () => {
      [
        '?pin=a1',
        '?pin=a1&only=1',
        '?range=7d&tpPage=2&pin=a1&only=1',
        '?trail=&pin=a1&only=1',
      ].forEach((search) => {
        const parsed = parseTrailUrlState(search);
        expect(parsed.pin).toBeUndefined();
        expect(parsed.onlyPath).toBe(false);
      });
      expect(parseTrailUrlState(`?trail=${'a'.repeat(129)}&pin=a1&only=1`)).toEqual({
        range: '24h',
        tpPage: 1,
        fpPage: 1,
        otherPage: 1,
        view: 'summary',
        onlyPath: false,
      });
    });

    it('limits pin to 128 characters', () => {
      expect(parseTrailUrlState(`?trail=t&pin=${'a'.repeat(128)}`).pin).toBe('a'.repeat(128));
      expect(parseTrailUrlState(`?trail=t&pin=${'a'.repeat(129)}`).pin).toBeUndefined();
      expect(parseTrailUrlState('?trail=t&pin=').pin).toBeUndefined();
    });

    it('ignores an oversized pin, so the effective pin falls back to the alert', () => {
      const oversized = parseTrailUrlState(`?alert=a0&pin=${'a'.repeat(129)}`);

      expect(oversized.pin).toBeUndefined();
      expect(getEffectivePin(oversized)).toBe('a0');
      expect(
        getEffectivePin(parseTrailUrlState(`?trail=t&pin=${'a'.repeat(129)}`))
      ).toBeUndefined();
    });

    it('reads only=1 with a pin, or with an alert that is pinned by default', () => {
      expect(parseTrailUrlState('?trail=t&pin=a1&only=1').onlyPath).toBe(true);
      expect(parseTrailUrlState('?alert=a0&only=1').onlyPath).toBe(true);
      expect(parseTrailUrlState('?trail=t&alert=a0&only=1').onlyPath).toBe(true);
    });

    it('drops only when there is no effective pin', () => {
      expect(parseTrailUrlState('?trail=t&only=1').onlyPath).toBe(false);
    });

    it('reads only just for the value 1', () => {
      ['', '0', 'true', 'yes', '2'].forEach((value) => {
        expect(parseTrailUrlState(`?trail=t&pin=a1&only=${value}`).onlyPath).toBe(false);
      });
    });

    it('writes pin and only after alert and before view', () => {
      expect(
        buildTrailUrlSearch({
          range: '7d',
          tpPage: 2,
          trail: 't',
          alert: 'a0',
          pin: 'a1',
          onlyPath: true,
          view: 'graph',
        })
      ).toBe('range=7d&tpPage=2&trail=t&alert=a0&pin=a1&only=1&view=graph');
      expect(buildTrailUrlSearch({ trail: 't', pin: 'a1' })).toBe('trail=t&pin=a1');
    });

    it('writes only for a pin, or for an alert pinned by default', () => {
      expect(buildTrailUrlSearch({ alert: 'a0', onlyPath: true })).toBe('alert=a0&only=1');
      expect(buildTrailUrlSearch({ trail: 't', alert: 'a0', onlyPath: true })).toBe(
        'trail=t&alert=a0&only=1'
      );
    });

    it('drops only without an effective pin', () => {
      expect(buildTrailUrlSearch({ trail: 't', onlyPath: true })).toBe('trail=t');
      expect(buildTrailUrlSearch({ trail: 't', onlyPath: false, pin: 'a1' })).toBe(
        'trail=t&pin=a1'
      );
    });

    it('drops pin and only when no trail or alert is open, or when ids are over the bound', () => {
      expect(buildTrailUrlSearch({ pin: 'a1', onlyPath: true })).toBe('');
      expect(buildTrailUrlSearch({ trail: 't', pin: 'a'.repeat(129), onlyPath: true })).toBe(
        'trail=t'
      );
    });

    it('round-trips pin and only', () => {
      const state = {
        range: '30d' as const,
        trail: 'batch-1',
        pin: 'alert-9',
        tpPage: 3,
        fpPage: 1,
        otherPage: 1,
        view: 'graph' as const,
        onlyPath: true,
      };

      expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
    });

    it('takes the pin of the URL over the alert as the effective pin', () => {
      expect(getEffectivePin(parseTrailUrlState('?trail=t&alert=a0&pin=a1'))).toBe('a1');
      expect(getEffectivePin(parseTrailUrlState('?alert=a0'))).toBe('a0');
      expect(getEffectivePin(parseTrailUrlState('?trail=t'))).toBeUndefined();
      expect(getEffectivePin(parseTrailUrlState('?pin=a1'))).toBeUndefined();
    });
  });

  describe('proposal', () => {
    it('reads proposal with a trail and with an alert', () => {
      expect(parseTrailUrlState('?alert=a0&proposal=p1')).toMatchObject({
        alert: 'a0',
        proposal: 'p1',
      });
      expect(parseTrailUrlState('?trail=t&proposal=p1')).toMatchObject({
        trail: 't',
        proposal: 'p1',
      });
    });

    it('drops a stale proposal when no trail or alert is open', () => {
      ['?proposal=p1', '?range=7d&tpPage=2&proposal=p1', '?trail=&proposal=p1'].forEach(
        (search) => {
          expect(parseTrailUrlState(search).proposal).toBeUndefined();
        }
      );
      expect(parseTrailUrlState(`?trail=${'a'.repeat(129)}&proposal=p1`)).toEqual({
        range: '24h',
        tpPage: 1,
        fpPage: 1,
        otherPage: 1,
        view: 'summary',
        onlyPath: false,
      });
    });

    it('limits proposal to 128 characters', () => {
      expect(parseTrailUrlState(`?alert=a&proposal=${'a'.repeat(128)}`).proposal).toBe(
        'a'.repeat(128)
      );
      expect(parseTrailUrlState(`?alert=a&proposal=${'a'.repeat(129)}`).proposal).toBeUndefined();
      expect(parseTrailUrlState('?alert=a&proposal=').proposal).toBeUndefined();
    });

    it('does not pin the alert it was opened for', () => {
      const state = parseTrailUrlState('?alert=a0&proposal=p1&view=graph');

      expect(getEffectivePin(state)).toBeUndefined();
      expect(getEffectivePin({ alert: 'a0', proposal: 'p1' })).toBeUndefined();
      // Without a proposal the alert pins as before.
      expect(getEffectivePin({ alert: 'a0' })).toBe('a0');
    });

    it('still pins an explicit pin', () => {
      expect(getEffectivePin(parseTrailUrlState('?alert=a0&proposal=p1&pin=a1'))).toBe('a1');
      expect(getEffectivePin({ pin: 'a1', proposal: 'p1' })).toBe('a1');
    });

    it('drops only when the proposal leaves no effective pin, and keeps it for an explicit pin', () => {
      expect(parseTrailUrlState('?alert=a0&proposal=p1&only=1').onlyPath).toBe(false);
      expect(parseTrailUrlState('?alert=a0&proposal=p1&pin=a1&only=1').onlyPath).toBe(true);
      expect(buildTrailUrlSearch({ alert: 'a0', proposal: 'p1', onlyPath: true })).toBe(
        'alert=a0&proposal=p1'
      );
    });

    it('writes proposal after alert and before pin, only while a trail or an alert is open', () => {
      expect(buildTrailUrlSearch({ alert: 'a0', proposal: 'p1', view: 'graph' })).toBe(
        'alert=a0&proposal=p1&view=graph'
      );
      expect(
        buildTrailUrlSearch({
          range: '7d',
          tpPage: 2,
          trail: 't',
          alert: 'a0',
          proposal: 'p1',
          pin: 'a1',
          onlyPath: true,
          view: 'graph',
        })
      ).toBe('range=7d&tpPage=2&trail=t&alert=a0&proposal=p1&pin=a1&only=1&view=graph');
      expect(buildTrailUrlSearch({ proposal: 'p1' })).toBe('');
      expect(buildTrailUrlSearch({ alert: 'a0', proposal: 'p'.repeat(129) })).toBe('alert=a0');
    });

    it('round-trips proposal', () => {
      const state = {
        range: '30d' as const,
        alert: 'alert-9',
        proposal: 'dfa9c463-135a-4dbf-8804-22363c9f49a9',
        tpPage: 3,
        fpPage: 1,
        otherPage: 1,
        view: 'graph' as const,
        onlyPath: false,
      };

      expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
    });

    it('is absent from the state when the URL has none', () => {
      expect(parseTrailUrlState('?alert=a0')).not.toHaveProperty('proposal');
    });
  });

  describe('getPinUrlState', () => {
    const BATCH = 'resolved-batch';

    it('unpins an alert trail by opening the run it resolved to, dropping alert, pin and only', () => {
      expect(getPinUrlState({ alert: 'a0', onlyPath: true }, BATCH, undefined)).toEqual({
        trail: BATCH,
        alert: undefined,
        pin: undefined,
        onlyPath: false,
      });
    });

    it('unpins an alert trail that has an explicit pin the same way', () => {
      expect(getPinUrlState({ alert: 'a0', pin: 'a1', onlyPath: false }, BATCH, undefined)).toEqual(
        {
          trail: BATCH,
          alert: undefined,
          pin: undefined,
          onlyPath: false,
        }
      );
    });

    it('unpins a run trail by removing pin and only, keeping the run', () => {
      expect(getPinUrlState({ trail: 't', pin: 'a1', onlyPath: true }, BATCH, undefined)).toEqual({
        trail: 't',
        alert: undefined,
        pin: undefined,
        onlyPath: false,
      });
    });

    it('unpins a run trail opened with an alert by dropping the alert too', () => {
      expect(
        getPinUrlState({ trail: 't', alert: 'a0', onlyPath: false }, BATCH, undefined)
      ).toEqual({
        trail: 't',
        alert: undefined,
        pin: undefined,
        onlyPath: false,
      });
    });

    it('pins an alert of a run trail with pin, keeping the run', () => {
      expect(getPinUrlState({ trail: 't', onlyPath: false }, BATCH, 'a1')).toEqual({
        trail: 't',
        alert: undefined,
        pin: 'a1',
        onlyPath: false,
      });
    });

    it('pins another alert of a pinned run trail and keeps only', () => {
      expect(getPinUrlState({ trail: 't', pin: 'a1', onlyPath: true }, BATCH, 'a2')).toEqual({
        trail: 't',
        alert: undefined,
        pin: 'a2',
        onlyPath: true,
      });
    });

    it('pins another alert from an alert trail by switching to the run it resolved to', () => {
      expect(getPinUrlState({ alert: 'a0', onlyPath: false }, BATCH, 'a1')).toEqual({
        trail: BATCH,
        alert: undefined,
        pin: 'a1',
        onlyPath: false,
      });
    });

    it('keeps only when it moves the pin from an alert trail', () => {
      expect(getPinUrlState({ alert: 'a0', onlyPath: true }, BATCH, 'a1')).toEqual({
        trail: BATCH,
        alert: undefined,
        pin: 'a1',
        onlyPath: true,
      });
    });

    it('keeps the run and the alert of a trail opened with both when it pins', () => {
      expect(getPinUrlState({ trail: 't', alert: 'a0', onlyPath: false }, BATCH, 'a1')).toEqual({
        trail: 't',
        alert: 'a0',
        pin: 'a1',
        onlyPath: false,
      });
    });

    describe('a trail opened from a proposal', () => {
      it('pins an alert as trail and pin, dropping the alert and the proposal the user moved away from', () => {
        expect(
          getPinUrlState({ alert: 'a0', proposal: 'p1', onlyPath: false }, BATCH, 'a1')
        ).toEqual({
          trail: BATCH,
          alert: undefined,
          proposal: undefined,
          pin: 'a1',
          onlyPath: false,
        });
      });

      it('drops the alert and the proposal of a run trail that carries both', () => {
        expect(
          getPinUrlState({ trail: 't', alert: 'a0', proposal: 'p1', onlyPath: false }, BATCH, 'a1')
        ).toEqual({
          trail: 't',
          alert: undefined,
          proposal: undefined,
          pin: 'a1',
          onlyPath: false,
        });
      });

      it('unpins to the run it resolved to, dropping the proposal', () => {
        expect(
          getPinUrlState(
            { alert: 'a0', proposal: 'p1', pin: 'a1', onlyPath: true },
            BATCH,
            undefined
          )
        ).toEqual({
          trail: BATCH,
          alert: undefined,
          proposal: undefined,
          pin: undefined,
          onlyPath: false,
        });
      });

      it('writes no proposal for a trail that was not opened from one', () => {
        expect(
          getPinUrlState({ alert: 'a0', onlyPath: false }, BATCH, 'a1').proposal
        ).toBeUndefined();
        expect(
          getPinUrlState({ trail: 't', onlyPath: false }, BATCH, undefined).proposal
        ).toBeUndefined();
      });
    });

    it('does not mutate the state it was given', () => {
      const current = Object.freeze({ alert: 'a0', onlyPath: true });
      expect(() => getPinUrlState(current, BATCH, undefined)).not.toThrow();
    });
  });
});
