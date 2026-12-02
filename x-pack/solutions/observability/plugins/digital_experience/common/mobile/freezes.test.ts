/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobilePanelQuery } from './filters';
import {
  freezeSessionsStat,
  withAnrRates,
  withDeviceAnrRates,
  withFreezeSeries,
  withHangDurations,
  withHangRates,
} from './freezes';

const normalized = (text: string) => text.replace(/\s+/g, ' ');

const printed = () =>
  normalized(
    withFreezeSeries(mobilePanelQuery({ serviceName: 'shop-mobile' }), {
      value: 1,
      unit: 'd',
    }).print('basic')
  );

describe('withFreezeSeries', () => {
  it('keeps the ANRs and hangs only, their kind read once as a string', () => {
    // As a string, so a stream that maps the kind as another type doesn't fail the whole query
    expect(printed()).toContain(
      '| EVAL kind = TO_STRING(`attributes.elastic.error.kind`) | WHERE kind IN ("anr", "hang") |'
    );
  });

  it('counts the freezes per bucket and kind, sorted and capped', () => {
    // `@timestamp` by name, so a user who can read no logs gets no rows instead of an error
    expect(printed()).toContain(
      '| STATS freezes = COUNT(*) BY bucket = BUCKET(@timestamp, 1 day), kind | SORT bucket ASC | LIMIT 10000'
    );
  });

  it("doesn't read the crash events: a freeze isn't a crash", () => {
    expect(printed()).not.toContain('app.crash');
  });
});

describe('freezeSessionsStat', () => {
  it('counts the sessions with an ANR or a hang, case-insensitive', () => {
    expect(
      normalized(
        mobilePanelQuery({ serviceName: 'shop-mobile' }).pipe`STATS ${freezeSessionsStat()}`.print(
          'basic'
        )
      )
    ).toContain(
      '| STATS freeze_sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))) WHERE (TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang"))'
    );
  });
});

describe('withAnrRates', () => {
  const printedAnrRates = (daily: boolean) =>
    normalized(
      withAnrRates(mobilePanelQuery({ serviceName: 'shop-mobile' }), daily).print('basic')
    );

  it('counts the Android users, and those with an ANR the user could see', () => {
    const query = printedAnrRates(false);

    expect(query).toContain('| WHERE platform == "android" |');
    // An ANR without `user_perceived`, from an SDK that doesn't tell, counts
    expect(query).toContain(
      'TO_STRING(`attributes.elastic.error.kind`) == "anr" AND COALESCE(TO_BOOLEAN(`attributes.elastic.error.user_perceived`), TRUE)'
    );
    expect(query).toMatch(
      /\| STATS users = COUNT_DISTINCT\(.+\), anr_users = COUNT_DISTINCT\(anr_user\)$/
    );
  });

  it('only counts non-empty installation ids', () => {
    expect(printedAnrRates(false)).toContain(
      'COUNT_DISTINCT(CASE(`resource.attributes.app.installation.id` != "", `resource.attributes.app.installation.id`, NULL))'
    );
  });

  it('groups per day when daily, sorted and capped', () => {
    expect(printedAnrRates(true)).toContain(
      'BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket ASC | LIMIT 10000'
    );
    expect(printedAnrRates(false)).not.toContain('BUCKET(');
  });
});

describe('withHangRates', () => {
  const printedHangRates = () =>
    normalized(withHangRates(mobilePanelQuery({ serviceName: 'shop-mobile' })).print('basic'));

  it('counts the iOS users and sessions, and those with a hang', () => {
    const query = printedHangRates();
    const isHang = 'TO_STRING(`attributes.elastic.error.kind`) == "hang"';

    expect(query).toContain('| WHERE platform == "ios" |');
    expect(query).toContain(
      `hang_users = COUNT_DISTINCT(CASE(\`resource.attributes.app.installation.id\` != "", \`resource.attributes.app.installation.id\`, NULL)) WHERE ${isHang}`
    );
    // Case-insensitive, as EDOT iOS writes uppercase session ids in crash reports
    expect(query).toContain(
      `hang_sessions = COUNT_DISTINCT(TO_LOWER(CASE(\`attributes.session.id\` != "", \`attributes.session.id\`, NULL))) WHERE ${isHang}`
    );
    expect(query).toContain(
      'sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL)))'
    );
  });
});

describe('withHangDurations', () => {
  const printedHangDurations = () =>
    normalized(withHangDurations(mobilePanelQuery({ serviceName: 'shop-mobile' })).print('basic'));

  it('keeps the hangs with a duration, read as a number', () => {
    expect(printedHangDurations()).toContain(
      '| WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang" | EVAL duration_ms = TO_DOUBLE(`attributes.elastic.error.duration`) | WHERE duration_ms >= 0 |'
    );
  });

  it('counts the hangs per duration bin and threshold', () => {
    expect(printedHangDurations()).toContain(
      '| STATS hangs = COUNT(*) BY duration_bin = CASE(duration_ms < 1000, "under_1s", duration_ms < 2000, "1s_to_2s", duration_ms < 5000, "2s_to_5s", "5s_and_over"), threshold = TO_DOUBLE(`attributes.elastic.error.threshold`) | LIMIT 10000'
    );
  });
});

describe('withDeviceAnrRates', () => {
  const printedDeviceRates = () =>
    normalized(withDeviceAnrRates(mobilePanelQuery({ serviceName: 'shop-mobile' })).print('basic'));

  it('counts the Android users and those with a user-perceived ANR per device model', () => {
    const query = printedDeviceRates();

    expect(query).toContain('| WHERE platform == "android" |');
    expect(query).toContain(
      'anr_users = COUNT_DISTINCT(anr_user) BY device_model = COALESCE(CASE(`resource.attributes.device.model.name` != "", `resource.attributes.device.model.name`, NULL), CASE(`resource.attributes.device.model.identifier` != "", `resource.attributes.device.model.identifier`, NULL))'
    );
  });

  it('keeps the 10 models with the most users, without the documents of no model', () => {
    expect(printedDeviceRates()).toContain(
      '| WHERE device_model IS NOT NULL | SORT users DESC, device_model ASC | LIMIT 10'
    );
  });
});
