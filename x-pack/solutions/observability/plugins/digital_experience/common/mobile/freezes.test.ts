/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobilePanelQuery } from './filters';
import { withFreezeSeries } from './freezes';

const normalized = (text: string) => text.replace(/\s+/g, ' ');

const printed = () =>
  normalized(
    withFreezeSeries(mobilePanelQuery({ serviceName: 'shop-mobile' }), {
      value: 1,
      unit: 'd',
    }).print('basic')
  );

describe('withFreezeSeries', () => {
  it('keeps the ANRs and hangs only, their kind read as a string', () => {
    // As a string, so a stream that maps the kind as another type doesn't fail the whole query
    expect(printed()).toContain(
      '| WHERE TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang")'
    );
  });

  it('counts the freezes per bucket and kind, sorted and capped', () => {
    // `@timestamp` by name, so a user who can read no logs gets no rows instead of an error
    expect(printed()).toContain(
      '| STATS freezes = COUNT(*) BY bucket = BUCKET(@timestamp, "1 day"), kind = TO_STRING(`attributes.elastic.error.kind`) | SORT bucket ASC | LIMIT 10000'
    );
  });

  it("doesn't read the crash events: a freeze isn't a crash", () => {
    expect(printed()).not.toContain('app.crash');
  });
});
