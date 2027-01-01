/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { textToTimeRange } from '../parse';
import {
  timeRangeToDisplayText,
  timeRangeToFullFormattedText,
  applyTimePrecision,
} from './format_time_range';

describe('applyTimePrecision', () => {
  it('keeps everything for ms', () => {
    expect(applyTimePrecision('MMM D, YYYY, HH:mm:ss.SSS', 'ms')).toBe('MMM D, YYYY, HH:mm:ss.SSS');
  });

  it('strips milliseconds for s', () => {
    expect(applyTimePrecision('MMM D, YYYY, HH:mm:ss.SSS', 's')).toBe('MMM D, YYYY, HH:mm:ss');
    expect(applyTimePrecision('HH:mm:ss.SSS', 's')).toBe('HH:mm:ss');
  });

  it('strips seconds and milliseconds for m', () => {
    expect(applyTimePrecision('MMM D, YYYY, HH:mm:ss.SSS', 'm')).toBe('MMM D, YYYY, HH:mm');
    expect(applyTimePrecision('HH:mm:ss.SSS', 'm')).toBe('HH:mm');
    expect(applyTimePrecision('HH:mm:ss', 'm')).toBe('HH:mm');
  });

  it('defaults to s when no precision is given', () => {
    expect(applyTimePrecision('HH:mm:ss.SSS')).toBe('HH:mm:ss');
  });
});

describe('timeRangeToDisplayText', () => {
  const toDisplay = (text: string, options?: Parameters<typeof timeRangeToDisplayText>[1]) =>
    timeRangeToDisplayText(textToTimeRange(text), options);

  it('handles relative to relative', () => {
    expect(toDisplay('-15m to -5m')).toBe('15 minutes ago → 5 minutes ago');
  });

  it('keeps chained date math as-is instead of resolving to absolute dates', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-04T12:00:00.000Z'));
    expect(toDisplay('now/y+3M')).toBe('now/y+3M → now');
    expect(toDisplay('now-3M/y+3M')).toBe('now-3M/y+3M → now');
    expect(toDisplay('-1y/y+3M to now/y+3M')).toBe('now-1y/y+3M → now/y+3M');
    jest.useRealTimers();
  });

  it('handles relative to now', () => {
    expect(toDisplay('-1w')).toBe('Last 1 week');
  });

  it('handles millisecond offsets as named ranges', () => {
    expect(toDisplay('500ms')).toBe('Last 500 milliseconds');
    expect(toDisplay('now to +500ms')).toBe('Next 500 milliseconds');
    expect(toDisplay('-500ms to -250ms')).toBe('500 milliseconds ago → 250 milliseconds ago');
  });

  it('handles now to relative', () => {
    expect(toDisplay('now to +15m')).toBe('Next 15 minutes');
  });

  it('handles absolute to absolute', () => {
    expect(toDisplay('Feb 3 2016, 19:00 to Feb 3 2026, 19:00')).toBe(
      'Feb 3, 2016, 19:00:00 → Feb 3, 2026, 19:00:00'
    );
  });

  it('handles absolute to now', () => {
    expect(toDisplay('Feb 3 2016 to now')).toBe('Feb 3, 2016, 00:00:00 → now');
  });

  it('handles now to absolute', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-04T12:00:00.000Z'));
    expect(toDisplay('now to Feb 3 2027')).toBe('now → Feb 3, 2027, 00:00:00');
    jest.useRealTimers();
  });

  it('handles relative to absolute', () => {
    jest.useFakeTimers().setSystemTime(new Date('2016-02-03T19:00:00.000Z'));
    expect(toDisplay('-15m to feb 3 2026, 19:00')).toBe('15 minutes ago → Feb 3, 2026, 19:00:00');
    jest.useRealTimers();
  });

  it('handles absolute to relative', () => {
    jest.useFakeTimers().setSystemTime(new Date('2016-02-03T19:00:00.000Z'));
    expect(toDisplay('feb 3 2016, 19:00 to +10y')).toBe(
      'Feb 3, 2016, 19:00:00 → 10 years from now'
    );
    jest.useRealTimers();
  });

  it('keeps natural language, capitalized', () => {
    expect(timeRangeToDisplayText(textToTimeRange('last 7 minutes'))).toBe('Last 7 minutes');
  });

  it('resolves named range aliases to their canonical name', () => {
    expect(timeRangeToDisplayText(textToTimeRange('td'))).toBe('Today');
    expect(timeRangeToDisplayText(textToTimeRange('yd'))).toBe('Yesterday');
    expect(timeRangeToDisplayText(textToTimeRange('tmr'))).toBe('Tomorrow');
  });

  it.todo('uses abbreviations for absolute dates, with default format');

  it('supports a custom delimiter', () => {
    expect(toDisplay('-15m to -5m', { delimiter: 'until' })).toBe(
      '15 minutes ago until 5 minutes ago'
    );
  });

  it('shows the label as configured when the text matches a preset label', () => {
    const presets = [{ start: 'now-3M/y+3M', end: 'now', label: 'Financial Year to Date' }];

    expect(
      timeRangeToDisplayText(textToTimeRange('financial year to date', { presets }), { presets })
    ).toBe('Financial Year to Date');
  });

  it('returns raw text for invalid ranges', () => {
    const invalidRange = textToTimeRange('not a range');

    expect(timeRangeToDisplayText(invalidRange)).toBe('not a range');
  });

  describe('timePrecision', () => {
    it('shows milliseconds with ms', () => {
      expect(toDisplay('Feb 3 2016 to now', { timePrecision: 'ms' })).toBe(
        'Feb 3, 2016, 00:00:00.000 → now'
      );
    });

    it('shows seconds with s (default)', () => {
      expect(toDisplay('Feb 3 2016 to now')).toBe('Feb 3, 2016, 00:00:00 → now');
    });

    it('shows only minutes with m', () => {
      expect(toDisplay('Feb 3 2016 to now', { timePrecision: 'm' })).toBe(
        'Feb 3, 2016, 00:00 → now'
      );
    });
  });

  describe('locale generation', () => {
    // Proves the core round-trip design: display text is generated FROM the
    // active grammar's own templates (not hand-built English), so whatever
    // is shown here is also what the corpus proves the parser re-accepts.
    it('generates a German compact relative label (past)', () => {
      expect(toDisplay('-1w', { locale: 'de-DE' })).toBe('Letzte 1 Woche');
    });

    it('generates a German compact relative label (future)', () => {
      expect(toDisplay('now to +15m', { locale: 'de-DE' })).toBe('Nächste 15 Minuten');
    });

    it('generates gender-agreeing German singular duration labels', () => {
      // der Tag / der Monat (masculine) vs das Jahr (neuter)
      expect(toDisplay('-1d', { locale: 'de-DE' })).toBe('Letzter 1 Tag');
      expect(toDisplay('-1M', { locale: 'de-DE' })).toBe('Letzter 1 Monat');
      expect(toDisplay('-1y', { locale: 'de-DE' })).toBe('Letztes 1 Jahr');
      expect(toDisplay('now to +1y', { locale: 'de-DE' })).toBe('Nächstes 1 Jahr');
    });

    it('generates German relative-to-relative instant phrasing', () => {
      expect(toDisplay('-15m to -5m', { locale: 'de-DE' })).toBe('vor 15 Minuten → vor 5 Minuten');
    });

    it('generates the German dative plural after "vor"/"in" (Tagen, not Tage)', () => {
      expect(toDisplay('-15d to -5d', { locale: 'de-DE' })).toBe('vor 15 Tagen → vor 5 Tagen');
      expect(toDisplay('-15M to -5M', { locale: 'de-DE' })).toBe('vor 15 Monaten → vor 5 Monaten');
      expect(toDisplay('-15y to -5y', { locale: 'de-DE' })).toBe('vor 15 Jahren → vor 5 Jahren');
    });

    it('generates gender-agreeing French duration labels', () => {
      // la semaine / la minute (feminine) vs le jour (masculine)
      expect(toDisplay('-1w', { locale: 'fr-FR' })).toBe('Dernière 1 semaine');
      expect(toDisplay('-15m', { locale: 'fr-FR' })).toBe('Dernières 15 minutes');
      expect(toDisplay('-15d', { locale: 'fr-FR' })).toBe('Derniers 15 jours');
      expect(toDisplay('now to +15m', { locale: 'fr-FR' })).toBe('Prochaines 15 minutes');
    });

    it('generates French relative-to-relative instant phrasing', () => {
      expect(toDisplay('-15m to -5m', { locale: 'fr-FR' })).toBe(
        'il y a 15 minutes → il y a 5 minutes'
      );
    });

    it('generates gender-agreeing Portuguese duration labels', () => {
      // a hora / a semana (feminine) vs o minuto / o dia (masculine)
      expect(toDisplay('-1w', { locale: 'pt-BR' })).toBe('Última 1 semana');
      expect(toDisplay('-1h', { locale: 'pt-BR' })).toBe('Última 1 hora');
      expect(toDisplay('-15m', { locale: 'pt-BR' })).toBe('Últimos 15 minutos');
      expect(toDisplay('-7d', { locale: 'pt-BR' })).toBe('Últimos 7 dias');
      expect(toDisplay('-1M', { locale: 'pt-BR' })).toBe('Último 1 mês');
      expect(toDisplay('now to +24h', { locale: 'pt-BR' })).toBe('Próximas 24 horas');
    });

    it('generates Portuguese relative-to-relative instant phrasing', () => {
      expect(toDisplay('-15m to -5m', { locale: 'pt-BR' })).toBe('há 15 minutos → há 5 minutos');
    });

    it('generates "agora" for bare now in Portuguese', () => {
      expect(toDisplay('Feb 3 2016 to now', { locale: 'pt-BR' })).toBe(
        'Feb 3, 2016, 00:00:00 → agora'
      );
    });

    it('generates "jetzt" for bare now in German', () => {
      expect(toDisplay('Feb 3 2016 to now', { locale: 'de-DE' })).toBe(
        'Feb 3, 2016, 00:00:00 → jetzt'
      );
    });

    // CJK has no plural inflection, so singular/plural counts produce the
    // same word — proven here with count=1 (unlike German/French, where the
    // count=1 forms above look visibly different from plural forms). Chinese
    // generates SPACED (moment zh-CN's own "%d 天" convention), Japanese
    // generates GLUED (moment ja's "%d日") — both accept either form as input.
    it('generates a Chinese compact relative label (past), spaced', () => {
      expect(toDisplay('-1w', { locale: 'zh-CN' })).toBe('最近 1 周');
    });

    it('generates a Chinese compact relative label (future), spaced', () => {
      expect(toDisplay('now to +15m', { locale: 'zh-CN' })).toBe('未来 15 分钟');
    });

    it('generates Chinese relative-to-relative instant phrasing', () => {
      expect(toDisplay('-15m to -5m', { locale: 'zh-CN' })).toBe('15 分钟前 → 5 分钟前');
    });

    it('generates "现在" for bare now in Chinese', () => {
      expect(toDisplay('Feb 3 2016 to now', { locale: 'zh-CN' })).toBe(
        'Feb 3, 2016, 00:00:00 → 现在'
      );
    });

    it('generates a Japanese compact relative label (past), glued', () => {
      expect(toDisplay('-1w', { locale: 'ja-JP' })).toBe('過去1週間');
    });

    it('generates a Japanese compact relative label (future), glued', () => {
      expect(toDisplay('now to +15m', { locale: 'ja-JP' })).toBe('今後15分間');
    });

    it('generates the Japanese 〜間 counter forms for duration labels (native preference)', () => {
      expect(toDisplay('-15m', { locale: 'ja-JP' })).toBe('過去15分間');
      expect(toDisplay('-7d', { locale: 'ja-JP' })).toBe('過去7日間');
      expect(toDisplay('-3y', { locale: 'ja-JP' })).toBe('過去3年間');
    });

    it('generates Japanese relative-to-relative instant phrasing', () => {
      expect(toDisplay('-15m to -5m', { locale: 'ja-JP' })).toBe('15分前 → 5分前');
    });

    it('generates the bare unit (not 〜間) inside Japanese instants', () => {
      expect(toDisplay('-7d to -3d', { locale: 'ja-JP' })).toBe('7日前 → 3日前');
      expect(toDisplay('-3y to -1y', { locale: 'ja-JP' })).toBe('3年前 → 1年前');
    });

    it('generates "今" for bare now in Japanese', () => {
      expect(toDisplay('Feb 3 2016 to now', { locale: 'ja-JP' })).toBe(
        'Feb 3, 2016, 00:00:00 → 今'
      );
    });
  });
});

describe('timeRangeToFullFormattedText', () => {
  const toFullFormatted = (
    text: string,
    options?: Parameters<typeof timeRangeToFullFormattedText>[1]
  ) => timeRangeToFullFormattedText(textToTimeRange(text), options);

  it('formats absolute to absolute with full date format (defaults to ms precision)', () => {
    expect(toFullFormatted('Feb 3 2016, 19:00 to Feb 3 2026, 19:00')).toBe(
      'Feb 3, 2016, 19:00:00.000 → Feb 3, 2026, 19:00:00.000'
    );
  });

  it('resolves relative dates to absolute formatted dates', () => {
    // Use local-time constructor to avoid timezone offset in assertions
    jest.useFakeTimers().setSystemTime(new Date(2026, 1, 11, 12, 0, 0));
    expect(toFullFormatted('-7d to now')).toBe(
      'Feb 4, 2026, 12:00:00.000 → Feb 11, 2026, 12:00:00.000'
    );
    jest.useRealTimers();
  });

  it('resolves both relative dates to absolute formatted dates', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 1, 11, 12, 0, 0));
    expect(toFullFormatted('-1h to +1h')).toBe(
      'Feb 11, 2026, 11:00:00.000 → Feb 11, 2026, 13:00:00.000'
    );
    jest.useRealTimers();
  });

  it('returns raw text for invalid ranges', () => {
    expect(toFullFormatted('not a range')).toBe('not a range');
  });

  it('supports a custom delimiter', () => {
    expect(toFullFormatted('Feb 3 2016 to Feb 3 2026', { delimiter: '—' })).toBe(
      'Feb 3, 2016, 00:00:00.000 — Feb 3, 2026, 00:00:00.000'
    );
  });
});

describe('custom dateFormat', () => {
  const dateFormat = 'DD.MM.YYYY HH:mm';
  const sameDayRange = textToTimeRange('2020-10-19T14:30:15.123 to 2020-10-19T16:05:07.456');

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows absolute dates as written, without abbreviating or trimming them', () => {
    jest.useFakeTimers().setSystemTime(new Date(2020, 11, 1));

    expect(timeRangeToDisplayText(sameDayRange, { dateFormat, timePrecision: 'ms' })).toBe(
      '19.10.2020 14:30 → 19.10.2020 16:05'
    );
  });

  it('shows the time of a range within a day when the format has none', () => {
    expect(timeRangeToDisplayText(sameDayRange, { dateFormat: 'DD.MM.YYYY' })).toBe(
      '19.10.2020 14:30 → 19.10.2020 16:05'
    );
  });

  it('leaves relative ranges alone', () => {
    expect(timeRangeToDisplayText(textToTimeRange('-15m'), { dateFormat })).toBe('Last 15 minutes');
  });

  it('shows full precision in the fully formatted text', () => {
    expect(timeRangeToFullFormattedText(sameDayRange, { dateFormat })).toBe(
      '19.10.2020 14:30:15.123 → 19.10.2020 16:05:07.456'
    );
  });

  it('keeps the picker format when the custom one cannot carry a date exactly', () => {
    expect(timeRangeToDisplayText(sameDayRange, { dateFormat: 'MMM D HH:mm' })).toBe(
      'Oct 19, 2020, 14:30:15 → 16:05:07'
    );
  });
});
