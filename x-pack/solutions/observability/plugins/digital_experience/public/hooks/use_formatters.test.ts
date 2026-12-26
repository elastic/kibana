/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { renderHook } from '@testing-library/react';
import { createUiSettingsMock } from '../test_utils/ui_settings_mock';
import { useFormatters } from './use_formatters';
import { useKibanaServices } from './use_kibana_services';

jest.mock('./use_kibana_services');

const renderFormatters = (settings: Record<string, string> = {}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(settings),
  } as unknown as ReturnType<typeof useKibanaServices>);
  return renderHook(() => useFormatters()).result.current;
};

describe('useFormatters', () => {
  it('formats numbers and percents with the default patterns', () => {
    const { formatNumber, formatPercent } = renderFormatters();

    expect(formatNumber(1533)).toBe('1,533');
    expect(formatPercent(0.125)).toBe('12.5%');
  });

  it('follows the patterns configured in Advanced Settings', () => {
    const { formatNumber, formatPercent } = renderFormatters({
      'format:number:defaultPattern': '0.0',
      'format:percent:defaultPattern': '0%',
    });

    expect(formatNumber(1533)).toBe('1533.0');
    expect(formatPercent(0.125)).toBe('13%');
  });

  it('signs a change to one decimal at most, unless it rounds to 0, whatever the patterns', () => {
    const { formatSignedNumber, formatSignedPercent } = renderFormatters({
      'format:number:defaultPattern': '0,0.[000]',
      'format:percent:defaultPattern': '0,0.[000]%',
    });

    expect(formatSignedNumber(1.5)).toBe('+1.5');
    expect(formatSignedNumber(-0.538)).toBe('-0.5');
    expect(formatSignedNumber(-0.04)).toBe('0');
    expect(formatSignedPercent(0.2)).toBe('+20%');
    expect(formatSignedPercent(-0.04949)).toBe('-4.9%');
    expect(formatSignedPercent(0.0004)).toBe('0%');
    expect(formatSignedPercent(-0.0004)).toBe('0%');
  });

  it('shows a KPI share to one decimal at most', () => {
    const { formatKpiPercent } = renderFormatters({
      'format:percent:defaultPattern': '0,0.[000]%',
    });

    expect(formatKpiPercent(0.42414)).toBe('42.4%');
    expect(formatKpiPercent(0.5)).toBe('50%');
  });

  it("shows a crash or crash-free share with two decimals, in the user's number locale", () => {
    expect(renderFormatters().formatPrecisePercent(0.995)).toBe('99.50%');
    expect(renderFormatters().formatPrecisePercent(0.005)).toBe('0.50%');
    expect(
      renderFormatters({ 'format:number:defaultLocale': 'de' }).formatPrecisePercent(0.995)
    ).toBe('99,50%');
  });

  it("shows an error rate with two decimals, in the user's number locale", () => {
    expect(renderFormatters().formatErrorRate(0.1)).toBe('0.10');
    expect(renderFormatters({ 'format:number:defaultLocale': 'de' }).formatErrorRate(0.1)).toBe(
      '0,10'
    );
  });

  it("shows a number with the decimals asked for, in the user's number locale", () => {
    expect(renderFormatters().formatDecimal(2.5, 2)).toBe('2.50');
    expect(renderFormatters({ 'format:number:defaultLocale': 'de' }).formatDecimal(0.1234, 3)).toBe(
      '0,123'
    );
  });

  it('formats dates with the date format in the configured time zone', () => {
    const { formatDate, timeZone } = renderFormatters({ 'dateFormat:tz': 'America/New_York' });

    expect(formatDate('2021-01-18T12:25:00.000Z')).toBe('Jan 18, 2021 @ 07:25:00.000');
    expect(timeZone).toBe('America/New_York');
  });

  it('names the zones Elasticsearch rejects by the zones they link to', () => {
    expect(renderFormatters({ 'dateFormat:tz': 'EST' }).timeZone).toBe('America/Panama');
    expect(renderFormatters({ 'dateFormat:tz': 'ROC' }).timeZone).toBe('Asia/Taipei');
  });

  it('names a time zone, never a UTC offset, which moment-timezone and the charts read as UTC', () => {
    expect(renderFormatters({ 'dateFormat:tz': '+05:30' }).timeZone).toBe(moment.tz.guess(true));
  });

  it("uses the browser's time zone, by its IANA name, when Kibana follows the browser", () => {
    const { formatDate, timeZone } = renderFormatters({ 'dateFormat:tz': 'Browser' });

    expect(timeZone).toBe(moment.tz.guess());
    expect(formatDate('2021-01-18T12:25:00.000Z')).toBe(
      moment('2021-01-18T12:25:00.000Z').format('MMM D, YYYY @ HH:mm:ss.SSS')
    );
  });
});
