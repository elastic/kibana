/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobilePanelQuery } from './filters';
import {
  freezeStats,
  withAnrRates,
  withDeviceAnrRates,
  withFreezeSessions,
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

const printedOf = (query: ReturnType<typeof mobilePanelQuery>) => normalized(query.print('basic'));

const documents = () => mobilePanelQuery({ serviceName: 'shop-mobile' });

const USER_PERCEIVED_ANR_USER =
  '| EVAL anr_user = CASE(TO_STRING(`attributes.elastic.error.kind`) == "anr" AND COALESCE(TO_BOOLEAN(`attributes.elastic.error.user_perceived`), TRUE), `resource.attributes.app.installation.id`, NULL)';

const ANR_RATE_STATS =
  '| STATS users = COUNT_DISTINCT(`resource.attributes.app.installation.id`), anr_users = COUNT_DISTINCT(anr_user)';

describe('withAnrRates', () => {
  it('counts the Android users, and those with a user-perceived ANR, per day', () => {
    // An SDK that doesn't say whether the user saw the ANR counts it, as Google Play would.
    expect(printedOf(withAnrRates(documents(), true))).toContain(
      `| WHERE platform == "android" ${USER_PERCEIVED_ANR_USER} ${ANR_RATE_STATS} BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket ASC | LIMIT 10000`
    );
  });

  it('counts them over the whole range when not daily', () => {
    const query = printedOf(withAnrRates(documents(), false));
    expect(query.slice(-ANR_RATE_STATS.length)).toBe(ANR_RATE_STATS);
  });
});

describe('withHangRates', () => {
  it('counts the iOS users and sessions, and those with a hang', () => {
    expect(printedOf(withHangRates(documents()))).toContain(
      '| WHERE platform == "ios" | STATS users = COUNT_DISTINCT(`resource.attributes.app.installation.id`), sessions = COUNT_DISTINCT(`attributes.session.id`), hang_users = COUNT_DISTINCT(`resource.attributes.app.installation.id`) WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang", hang_sessions = COUNT_DISTINCT(`attributes.session.id`) WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang"'
    );
  });
});

describe('withDeviceAnrRates', () => {
  it('counts the users of the Android device models with the most users, and their ANR users', () => {
    const query = printedOf(withDeviceAnrRates(documents()));
    expect(query).toContain(`${USER_PERCEIVED_ANR_USER} ${ANR_RATE_STATS} BY device_model = `);
    expect(query).toContain(
      '| WHERE device_model IS NOT NULL | SORT users DESC, device_model ASC | LIMIT 10'
    );
  });
});

describe('withHangDurations', () => {
  it('bins the hangs that report a duration, per threshold', () => {
    expect(printedOf(withHangDurations(documents()))).toContain(
      '| WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang" | EVAL duration_ms = TO_DOUBLE(`attributes.elastic.error.duration`) | WHERE duration_ms >= 0 | STATS hangs = COUNT(*) BY duration_bin = CASE(duration_ms < 1000, "under_1s", duration_ms < 2000, "1s_to_2s", duration_ms < 5000, "2s_to_5s", "5s_and_over"), threshold = TO_DOUBLE(`attributes.elastic.error.threshold`)'
    );
  });
});

describe('freezeStats', () => {
  it('counts the sessions with a freeze', () => {
    expect(printedOf(withFreezeSessions(documents()).pipe`STATS ${freezeStats()}`)).toContain(
      '| EVAL freeze_session = CASE(TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang"), `attributes.session.id`, NULL) | STATS freeze_sessions = COUNT_DISTINCT(freeze_session)'
    );
  });
});
