/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../indices';
import { mobileDocuments } from './documents';
import { mobilePanelQuery } from './filters';
import {
  completeDaysOf,
  freezeSessionStats,
  isCompleteDay,
  reportedFreezeSessions,
  withAnrRates,
  withDeviceAnrRates,
  withFreezeReports,
  withFreezeSeries,
  withHangDurations,
  withHangRates,
} from './freezes';

const normalized = (text: string) => text.replace(/\s+/g, ' ');

const printed = () =>
  normalized(
    withFreezeSeries(
      mobilePanelQuery({ serviceName: 'shop-mobile' }, mobileDocuments({ indices: LOCAL_INDICES })),
      {
        value: 1,
        unit: 'd',
      }
    ).print('basic')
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

describe('freezeSessionStats', () => {
  const sessions =
    'COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL)))';
  const anrSessions = `anr_sessions = ${sessions} WHERE TO_STRING(\`attributes.elastic.error.kind\`) == "anr"`;
  const hangSessions = `hang_sessions = ${sessions} WHERE TO_STRING(\`attributes.elastic.error.kind\`) == "hang"`;
  const printedSessionStats = (reports: { anr: boolean; hang: boolean }) =>
    normalized(
      mobilePanelQuery({ serviceName: 'shop-mobile' }, mobileDocuments({ indices: LOCAL_INDICES }))
        .pipe`STATS ${freezeSessionStats(reports)}, n = COUNT(*)`.print('basic')
    );

  it('counts the sessions with each kind of freeze, case-insensitive, without splitting the platforms when both kinds are reported', () => {
    expect(printedSessionStats({ anr: true, hang: true })).toContain(
      `| STATS ${anrSessions}, ${hangSessions}, n = COUNT(*)`
    );
  });

  it('counts the sessions of the platform of the only kind reported', () => {
    expect(printedSessionStats({ anr: true, hang: false })).toContain(
      `| STATS android_sessions = ${sessions} WHERE platform == "android", ${anrSessions}, n = COUNT(*)`
    );
    expect(printedSessionStats({ anr: false, hang: true })).toContain(
      `| STATS ios_sessions = ${sessions} WHERE platform == "ios", ${hangSessions}, n = COUNT(*)`
    );
  });

  it('counts nothing without reports', () => {
    expect(freezeSessionStats({ anr: false, hang: false })).toEqual([]);
  });
});

describe('reportedFreezeSessions', () => {
  const row = {
    sessions: 500,
    android_sessions: 300,
    ios_sessions: 200,
    anr_sessions: 6,
    hang_sessions: 4,
  };

  it('counts every session when both kinds are reported', () => {
    expect(reportedFreezeSessions(row, { anr: true, hang: true })).toEqual({
      sessions: 500,
      freezeSessions: 10,
    });
  });

  it("leaves out a platform whose SDK hasn't reported its freezes", () => {
    expect(reportedFreezeSessions(row, { anr: true, hang: false })).toEqual({
      sessions: 300,
      freezeSessions: 6,
    });
    expect(reportedFreezeSessions(row, { anr: false, hang: true })).toEqual({
      sessions: 200,
      freezeSessions: 4,
    });
    expect(reportedFreezeSessions(row, { anr: false, hang: false })).toEqual({
      sessions: 0,
      freezeSessions: 0,
    });
  });

  it('counts the columns ES|QL drops as none', () => {
    expect(reportedFreezeSessions({ sessions: 120 }, { anr: true, hang: true })).toEqual({
      sessions: 120,
      freezeSessions: 0,
    });
  });
});

describe('withAnrRates', () => {
  const printedAnrRates = (daily: boolean) =>
    normalized(
      withAnrRates(
        mobilePanelQuery(
          { serviceName: 'shop-mobile' },
          mobileDocuments({ indices: LOCAL_INDICES })
        ),
        daily
      ).print('basic')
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
    normalized(
      withHangRates(
        mobilePanelQuery(
          { serviceName: 'shop-mobile' },
          mobileDocuments({ indices: LOCAL_INDICES })
        )
      ).print('basic')
    );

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
    normalized(
      withHangDurations(
        mobilePanelQuery(
          { serviceName: 'shop-mobile' },
          mobileDocuments({ indices: LOCAL_INDICES })
        )
      ).print('basic')
    );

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
    normalized(
      withDeviceAnrRates(
        mobilePanelQuery(
          { serviceName: 'shop-mobile' },
          mobileDocuments({ indices: LOCAL_INDICES })
        )
      ).print('basic')
    );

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

  describe('daily', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const dailyRates = () =>
      withDeviceAnrRates(
        mobilePanelQuery(
          { serviceName: 'shop-mobile' },
          mobileDocuments({ indices: LOCAL_INDICES })
        ),
        {
          start: 40 * DAY,
          end: 47 * DAY,
        }
      );
    const printedDailyRates = () => normalized(dailyRates().print('basic'));

    it('counts per day and model, keeping the days whole in the range', () => {
      expect(printedDailyRates()).toContain(
        'anr_users = COUNT_DISTINCT(anr_user) BY bucket = BUCKET(@timestamp, 1 day), device_model = COALESCE('
      );
      expect(printedDailyRates()).toContain(
        '| WHERE device_model IS NOT NULL AND bucket >= TO_DATETIME(?range_start) AND bucket < TO_DATETIME(?range_end) |'
      );
      expect(dailyRates().toRequest().params).toEqual(
        expect.arrayContaining([
          { range_start: '1970-02-10T00:00:00.000Z' },
          { range_end: '1970-02-17T00:00:00.000Z' },
        ])
      );
    });

    it('averages the daily rates of the days with 10 users, and the daily users of those days', () => {
      expect(printedDailyRates()).toContain(
        '| EVAL rate = CASE(users >= 10, LEAST(TO_DOUBLE(anr_users) / users, 1.0), NULL) | STATS rated_users = AVG(users) WHERE rate IS NOT NULL, rated_anr_users = AVG(anr_users) WHERE rate IS NOT NULL, users = AVG(users), anr_users = AVG(anr_users), rate = AVG(rate) BY device_model | EVAL users = COALESCE(rated_users, users), anr_users = COALESCE(rated_anr_users, anr_users) | DROP rated_users, rated_anr_users | SORT users DESC, device_model ASC | LIMIT 10'
      );
    });
  });
});

describe('withFreezeReports', () => {
  it('counts the ANRs and hangs', () => {
    expect(
      normalized(
        withFreezeReports(
          mobilePanelQuery(
            { serviceName: 'shop-mobile' },
            mobileDocuments({ indices: LOCAL_INDICES })
          )
        ).print('basic')
      )
    ).toContain(
      '| STATS anrs = COUNT(*) WHERE TO_STRING(`attributes.elastic.error.kind`) == "anr", hangs = COUNT(*) WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang"'
    );
  });
});

describe('isCompleteDay', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('keeps the days whole in the range, not those either edge cuts', () => {
    const start = 40 * DAY + DAY / 2;
    const days = completeDaysOf(start, start + 3 * DAY, 'UTC');

    expect(isCompleteDay(40 * DAY, days)).toBe(false);
    expect(isCompleteDay(41 * DAY, days)).toBe(true);
    expect(isCompleteDay(42 * DAY, days)).toBe(true);
    expect(isCompleteDay(43 * DAY, days)).toBe(false);
  });

  it('keeps the last day whole when it ends at the range end', () => {
    const days = completeDaysOf(40 * DAY, 43 * DAY, 'UTC');

    expect(isCompleteDay(42 * DAY, days)).toBe(true);
    expect(isCompleteDay(43 * DAY, days)).toBe(false);
  });

  it('follows the local days, 23 or 25 hours long when the clocks change', () => {
    // New York springs forward on 2026-03-08 and falls back on 2026-11-01
    const springDay = Date.parse('2026-03-08T00:00:00-05:00');
    const springEnd = Date.parse('2026-03-09T00:00:00-04:00');
    const fallDay = Date.parse('2026-11-01T00:00:00-04:00');
    const fallEnd = Date.parse('2026-11-02T00:00:00-05:00');

    expect(isCompleteDay(springDay, completeDaysOf(springDay, springEnd, 'America/New_York'))).toBe(
      true
    );
    expect(isCompleteDay(fallDay, completeDaysOf(fallDay, fallEnd - 1, 'America/New_York'))).toBe(
      false
    );
    expect(isCompleteDay(fallDay, completeDaysOf(fallDay, fallEnd, 'America/New_York'))).toBe(true);
  });

  it('takes a UTC offset as the time zone', () => {
    const day = Date.parse('2026-03-08T00:00:00+05:30');

    expect(completeDaysOf(day, day + DAY + 1, '+05:30')).toEqual({ start: day, end: day + DAY });
  });
});
