/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  formatSecondaryUrl,
  parseSecondaryUrl,
  stripUnopenableSecondary,
  type UrlParts,
} from './secondary_url';

const isSecondaryAppId = (appId: string) => appId === 'agent_builder';

const parts = (pathname: string, search = '', hash = ''): UrlParts => ({ pathname, search, hash });

describe('parseSecondaryUrl', () => {
  it('splits a hash-routed primary app from the secondary app', () => {
    expect(
      parseSecondaryUrl(
        parts(
          '/app/dashboards/app/agent_builder/conversations/c1',
          '?_s=foo%3Dbar',
          '#/view/1?_g=(t:1)'
        ),
        isSecondaryAppId
      )
    ).toEqual({
      primary: parts('/app/dashboards', '', '#/view/1?_g=(t:1)'),
      secondary: parts('/app/agent_builder/conversations/c1', '?foo=bar'),
    });
  });

  it("keeps the primary app's path and query byte-identical", () => {
    expect(
      parseSecondaryUrl(
        parts('/app/discover/view/1/app/agent_builder', '?_a=(q:%27x%27)&_s=a%3D1%26b%3D2'),
        isSecondaryAppId
      )
    ).toEqual({
      primary: parts('/app/discover/view/1', '?_a=(q:%27x%27)'),
      secondary: parts('/app/agent_builder', '?a=1&b=2'),
    });
  });

  it('only splits at apps that can open in the secondary slot', () => {
    expect(parseSecondaryUrl(parts('/app/dashboards/app/discover/x'), isSecondaryAppId)).toEqual({
      primary: parts('/app/dashboards/app/discover/x'),
    });
  });

  it('decodes `+` as a space, and keeps a malformed `_s` as-is', () => {
    expect(
      parseSecondaryUrl(parts('/app/discover/app/agent_builder', '?_s=q%3Da+b'), isSecondaryAppId)
        .secondary
    ).toEqual(parts('/app/agent_builder', '?q=a b'));
    expect(
      parseSecondaryUrl(parts('/app/discover/app/agent_builder', '?_s=q%E0%A4%A'), isSecondaryAppId)
        .secondary
    ).toEqual(parts('/app/agent_builder', '?q%E0%A4%A'));
  });

  it("survives Kibana's query re-serializers", () => {
    // `encodeUriQuery` in `@kbn/kibana-utils-plugin`, with spaces written as `+`.
    const encodeUriQuery = (value: string) =>
      encodeURIComponent(value)
        .replace(/%40/gi, '@')
        .replace(/%3A/gi, ':')
        .replace(/%24/g, '$')
        .replace(/%2C/gi, ',')
        .replace(/%3B/gi, ';')
        .replace(/%20/g, '+');
    const secondary = parts('/app/agent_builder/c1', '?q=a b,c:d&x=%2B1');
    const { pathname, search } = formatSecondaryUrl(parts('/app/discover'), secondary);
    const value = decodeURIComponent(search.replace(/^\?_s=/, ''));
    const reserialized = parts(pathname, `?_s=${encodeUriQuery(value)}`);
    expect(parseSecondaryUrl(reserialized, isSecondaryAppId).secondary).toEqual(secondary);
  });

  it("doesn't split at the primary app's own route", () => {
    expect(
      parseSecondaryUrl(parts('/app/agent_builder/conversations/c1'), isSecondaryAppId)
    ).toEqual({ primary: parts('/app/agent_builder/conversations/c1') });
  });
});

describe('formatSecondaryUrl', () => {
  it("appends the secondary app's path and puts its query in `_s`", () => {
    expect(
      formatSecondaryUrl(
        parts('/app/discover', '?_a=(q:1)', '#/x'),
        parts('/app/agent_builder/conversations/c1', '?foo=bar')
      )
    ).toEqual(
      parts('/app/discover/app/agent_builder/conversations/c1', '?_a=(q:1)&_s=foo%3Dbar', '#/x')
    );
  });

  it('omits `_s` when the secondary app has no query', () => {
    expect(formatSecondaryUrl(parts('/app/discover'), parts('/app/agent_builder'))).toEqual(
      parts('/app/discover/app/agent_builder')
    );
  });

  it('collapses the same app in both slots to the primary', () => {
    expect(
      formatSecondaryUrl(parts('/app/agent_builder/agents'), parts('/app/agent_builder/c1'))
    ).toEqual(parts('/app/agent_builder/agents'));
  });

  it.each([
    parts('/app/dashboards', '', '#/view/1?_g=(t:1)'),
    parts('/app/discover/', '?_a=(q:1)'),
    parts('/app/discover/view/1', '?x=1'),
  ])('round-trips %o', (primary) => {
    const secondary = parts('/app/agent_builder/conversations/c1', '?a=1&b=%20');
    expect(parseSecondaryUrl(formatSecondaryUrl(primary, secondary), isSecondaryAppId)).toEqual({
      primary,
      secondary,
    });
  });
});

describe('stripUnopenableSecondary', () => {
  const isAppId = (appId: string) => ['dashboards', 'discover'].includes(appId);

  it('strips the first app segment after the primary route, with `_s`', () => {
    expect(
      stripUnopenableSecondary(
        parts('/app/dashboards/list/app/discover/view', '?a=1&_s=x%3D1', '#/h'),
        isAppId
      )
    ).toEqual(parts('/app/dashboards/list', '?a=1', '#/h'));
  });

  it('ignores the primary route and segments that are not apps', () => {
    expect(stripUnopenableSecondary(parts('/app/discover/view'), isAppId)).toBeUndefined();
    expect(stripUnopenableSecondary(parts('/app/dashboards/app/other'), isAppId)).toBeUndefined();
  });
});
