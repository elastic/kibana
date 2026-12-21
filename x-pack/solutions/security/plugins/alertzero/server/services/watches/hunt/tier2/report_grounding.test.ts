/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isEvidenceQuoteGrounded,
  assertEsqlGroundedInReport,
  clausesOf,
  esqlHuntsExtractedIoc,
  rewrittenColumns,
} from './report_grounding';
import { UNGROUNDED_QUERY_FIXTURES } from './ungrounded_query_fixtures';

describe('isEvidenceQuoteGrounded', () => {
  const text = 'The actor called sts.AssumeRole into escalated-role and reached corp-prod-data.';

  it('accepts a verbatim quote', () => {
    expect(isEvidenceQuoteGrounded('called sts.AssumeRole into escalated-role', text)).toBe(true);
  });

  it('ignores case and whitespace differences', () => {
    expect(isEvidenceQuoteGrounded('  CALLED   sts.assumerole\ninto escalated-role ', text)).toBe(
      true
    );
  });

  it('accepts a quote truncated with an internal ellipsis when both sides appear', () => {
    expect(isEvidenceQuoteGrounded('called sts.AssumeRole ... reached corp-prod-data', text)).toBe(
      true
    );
  });

  it('rejects a fabricated quote that is not in the text', () => {
    expect(isEvidenceQuoteGrounded('exfiltrated data to an external server', text)).toBe(false);
  });

  it('rejects a fabrication stitched from unrelated fragments across an ellipsis', () => {
    expect(isEvidenceQuoteGrounded('called sts.AssumeRole ... to an external server', text)).toBe(
      false
    );
  });

  it('rejects a quote that reverses the order the report states', () => {
    // Every segment appears in the text, so a presence-only check accepts this and Tier 2
    // publishes a finding asserting a chronology the report contradicts.
    expect(isEvidenceQuoteGrounded('reached corp-prod-data ... sts.AssumeRole', text)).toBe(false);
  });

  it('rejects a repeated segment that only one occurrence in the text can satisfy', () => {
    expect(isEvidenceQuoteGrounded('escalated-role ... escalated-role', text)).toBe(false);
  });

  it('accepts a repeated segment when the text really does repeat it', () => {
    expect(
      isEvidenceQuoteGrounded(
        'AssumeRole ... AssumeRole',
        'AssumeRole was called, then AssumeRole again.'
      )
    ).toBe(true);
  });

  it('accepts three segments given in the order the report uses', () => {
    expect(isEvidenceQuoteGrounded('called ... escalated-role ... corp-prod-data', text)).toBe(
      true
    );
  });

  it('rejects an empty or whitespace-only quote', () => {
    expect(isEvidenceQuoteGrounded('   ', text)).toBe(false);
  });

  it('ignores punctuation and typography differences', () => {
    const report =
      'The service stops accepting connections while the device keeps running normally, and the actor’s tool – a loader – retries.';
    expect(
      isEvidenceQuoteGrounded(
        'The service stops accepting connections while the device keeps running normally.',
        report
      )
    ).toBe(true);
    expect(isEvidenceQuoteGrounded("the actor's tool - a loader - retries", report)).toBe(true);
  });

  it('rejects a quote with one word changed', () => {
    expect(isEvidenceQuoteGrounded('called sts.AssumeRole into escalated-group', text)).toBe(false);
  });

  it('accepts a verbatim quote of a report that uses an ellipsis itself', () => {
    const report =
      'It adds tool definitions (apex_score, apex_code_review, …) to outgoing requests.';
    expect(
      isEvidenceQuoteGrounded(
        'tool definitions (apex_score, apex_code_review, …) to outgoing requests',
        report
      )
    ).toBe(true);
  });

  it('rejects a quote word that only matches part of a report word', () => {
    const report = 'The login was successfully blocked.';
    expect(isEvidenceQuoteGrounded('The login was successful.', report)).toBe(false);
    expect(isEvidenceQuoteGrounded('ogin was successfully', report)).toBe(false);
  });
});

describe('assertEsqlGroundedInReport', () => {
  const reportText = 'AssumeRole into escalated-role in account 123456789012 from 192.0.2.30.';
  const iocValues = ['192.0.2.30'];

  it('accepts a query filtering on a value quoted in the report', () => {
    const query = 'FROM logs-aws.* | WHERE aws.cloudtrail.event_name == "AssumeRole" | LIMIT 100';
    expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(true);
  });

  it('accepts a query filtering on an extracted IOC even when the text does not repeat it', () => {
    const query = 'FROM logs-aws.* | WHERE source.ip == "192.0.2.30" | LIMIT 25';
    expect(assertEsqlGroundedInReport(query, { reportText: 'unrelated', iocValues }).ok).toBe(true);
  });

  it('rejects an unfiltered query that just returns an arbitrary row', () => {
    const result = assertEsqlGroundedInReport('FROM logs-aws.* | LIMIT 1', {
      reportText,
      iocValues,
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a query whose only filter value is not drawn from the report', () => {
    const query = 'FROM logs-aws.* | WHERE event.outcome == "success" | LIMIT 10';
    expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
  });

  it('does not let a short numeric literal such as a LIMIT ground the query', () => {
    // "30" is a substring of the account id in the text; a short literal must not count.
    const query = 'FROM logs-aws.* | LIMIT 30';
    expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
  });

  it('rejects a query that only mentions a report value outside a filter', () => {
    // The literal is in the query text but restricts nothing: the query still returns the
    // first arbitrary row of a required index, which Tier 2 would count as corroboration.
    const query = 'FROM logs-aws.* | EVAL label = "AssumeRole" | LIMIT 1';
    const result = assertEsqlGroundedInReport(query, { reportText, iocValues: [] });
    expect(result).toEqual({
      ok: false,
      reason: expect.stringContaining('no filtering predicate'),
    });
  });

  describe('adjudicated-out IOCs narrow a query but never ground it', () => {
    const excluded = '169.254.169.254';
    const hash = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    const options = {
      reportText: `${reportText} Metadata endpoint ${excluded} appeared in the article. The dropper's SHA-256 was ${hash}.`,
      iocValues: [],
      excludedIocValues: [excluded, hash],
    };

    it('rejects a query whose only predicate is an excluded value even when it is in the report', () => {
      const query = `FROM logs-* | WHERE source.ip == "${excluded}" | LIMIT 10`;
      expect(assertEsqlGroundedInReport(query, options)).toEqual({
        ok: false,
        reason: `query filters on a value intel review rejected (${excluded})`,
      });
    });

    it.each([
      ['LIKE', `FROM logs-* | WHERE message LIKE "*${excluded}*" | LIMIT 10`],
      [
        'RLIKE',
        // Same escape shape as the existing RLIKE domain fixtures in this file.
        String.raw`FROM logs-* | WHERE message RLIKE ".*169\\.254\\.169\\.254.*" | LIMIT 10`,
      ],
      ['IN', `FROM logs-* | WHERE source.ip IN ("${excluded}") | LIMIT 10`],
      ['MATCH_PHRASE', `FROM logs-* | WHERE MATCH_PHRASE(message, "${excluded}") | LIMIT 10`],
    ])('rejects a %s query that grounds on nothing but the excluded value', (_name, query) => {
      expect(assertEsqlGroundedInReport(query, options)).toEqual({
        ok: false,
        reason: `query filters on a value intel review rejected (${excluded})`,
      });
    });

    it.each([
      [
        'a LIKE prefix of the rejected address',
        'FROM logs-* | WHERE source.ip LIKE "169.254.169*" | LIMIT 10',
        '169.254.169',
      ],
      [
        'a LIKE infix of the rejected address',
        'FROM logs-* | WHERE message LIKE "*169.254.169*" | LIMIT 10',
        '169.254.169',
      ],
      [
        'an RLIKE prefix of the rejected address',
        String.raw`FROM logs-* | WHERE source.ip RLIKE "169\\.254\\.169\\..*" | LIMIT 10`,
        '169.254.169.',
      ],
      [
        'a LIKE prefix of the rejected hash',
        'FROM logs-* | WHERE file.hash.sha256 LIKE "deadbeefdeadbeefdeadbeef*" | LIMIT 10',
        'deadbeefdeadbeefdeadbeef',
      ],
    ])(
      'rejects %s, which grounds on nothing but the rejected mention',
      (_name, query, fragment) => {
        expect(assertEsqlGroundedInReport(query, options)).toEqual({
          ok: false,
          reason: `query filters on a fragment of a value intel review rejected (${fragment})`,
        });
      }
    );

    it('rejects an excluded value as the only grounding of an OR branch', () => {
      const query = `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" OR source.ip == "${excluded}" | LIMIT 10`;
      expect(assertEsqlGroundedInReport(query, options)).toEqual({
        ok: false,
        reason: `query filters on a value intel review rejected (${excluded})`,
      });
    });

    it.each([
      [
        'an exact excluded literal',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND source.ip == "${excluded}" | LIMIT 10`,
      ],
      [
        'a negated excluded hash',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND file.hash.sha256 != "${hash}" | LIMIT 10`,
      ],
      [
        'a NOT IN carrying the excluded hash',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND file.hash.sha256 NOT IN ("${hash}") | LIMIT 10`,
      ],
      [
        'a CIDR built on the rejected address',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND CIDR_MATCH(source.ip, "${excluded}/32") | LIMIT 10`,
      ],
      [
        'a URL under the rejected address',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND url.full LIKE "*http://${excluded}/latest/meta-data/iam*" | LIMIT 10`,
      ],
      [
        'an EVAL assignment a later WHERE filters on',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" | EVAL m = source.ip == "${excluded}" | WHERE m | LIMIT 10`,
      ],
      [
        'a full-text MATCH on the rejected address',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND MATCH(message, "${excluded}") | LIMIT 10`,
      ],
      [
        'an RLIKE with grouping parens around the rejected address',
        String.raw`FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND message RLIKE "(169\\.254\\.169\\.254)" | LIMIT 10`,
      ],
      [
        'a parenthesized excluded literal',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND source.ip == ("${excluded}") | LIMIT 10`,
      ],
      [
        'a mixed IN list carrying a column and the rejected address',
        `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND source.ip IN (client.ip, "${excluded}") | LIMIT 10`,
      ],
    ])(
      'allows %s beside a grounded predicate: it narrows the rows, it does not ground them',
      (_name, query) => {
        expect(assertEsqlGroundedInReport(query, options).ok).toBe(true);
      }
    );

    it('lets iocValues win when the same value is also listed as excluded', () => {
      const query = `FROM logs-* | WHERE source.ip == "${excluded}" | LIMIT 10`;
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'unrelated',
          iocValues: [excluded],
          excludedIocValues: [excluded],
        }).ok
      ).toBe(true);
    });

    it('is unaffected when excludedIocValues is absent or empty', () => {
      const query = 'FROM logs-aws.* | WHERE aws.cloudtrail.event_name == "AssumeRole" | LIMIT 100';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(true);
      expect(
        assertEsqlGroundedInReport(query, { reportText, iocValues, excludedIocValues: [] }).ok
      ).toBe(true);
    });

    it('does not treat an excluded field-name string as rejecting use of that field', () => {
      const text = 'whoami ran on web-01 during the intrusion.';
      const query =
        'FROM logs-* | WHERE process.name == "whoami" AND host.name == "web-01" | LIMIT 10';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: text,
          iocValues: [],
          excludedIocValues: ['process.name', 'host.name'],
        }).ok
      ).toBe(true);
    });

    it('keeps a fragment grounded when the report also uses it outside the rejected mention', () => {
      const text = 'Kubernetes clusters were targeted; the actor read kubernetes.io docs first.';
      const query = 'FROM logs-* | WHERE message LIKE "*kubernetes*" | LIMIT 10';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: text,
          iocValues: [],
          excludedIocValues: ['kubernetes.io'],
        }).ok
      ).toBe(true);
    });

    describe('an eligible IOC under a rejected shared-platform root', () => {
      const repo = 'https://github.com/attacker/stage2';
      const eligibleWins = {
        reportText: `The dropper was fetched from ${repo} by the loader.`,
        iocValues: [repo],
        excludedIocValues: ['github.com'],
      };

      it.each([
        ['an exact match', `FROM logs-* | WHERE url.full == "${repo}" | LIMIT 10`],
        [
          'a LIKE on its path',
          'FROM logs-* | WHERE url.full LIKE "*github.com/attacker/stage2*" | LIMIT 10',
        ],
        [
          'an RLIKE on its path',
          String.raw`FROM logs-* | WHERE url.full RLIKE ".*github\\.com/attacker/stage2.*" | LIMIT 10`,
        ],
        [
          'a MATCH_PHRASE, whose terms are all required in order',
          `FROM logs-* | WHERE MATCH_PHRASE(message, "${repo}") | LIMIT 10`,
        ],
      ])('grounds through %s', (_name, query) => {
        expect(assertEsqlGroundedInReport(query, eligibleWins).ok).toBe(true);
      });

      it.each([
        [
          '*https://github.com/*',
          'FROM logs-* | WHERE url.full LIKE "*https://github.com/*" | LIMIT 10',
        ],
        ['*github.com/*', 'FROM logs-* | WHERE url.full LIKE "*github.com/*" | LIMIT 10'],
        [
          'MATCH_PHRASE on the root',
          'FROM logs-* | WHERE MATCH_PHRASE(message, "github.com") | LIMIT 10',
        ],
      ])('rejects the bare root as %s, which still hunts all of GitHub', (_name, query) => {
        expect(assertEsqlGroundedInReport(query, eligibleWins)).toEqual({
          ok: false,
          reason: 'query filters on a value intel review rejected (github.com)',
        });
      });

      it.each([
        ['github.co', 'FROM logs-* | WHERE dns.question.name LIKE "*github.co*" | LIMIT 10'],
        ['github', 'FROM logs-* | WHERE process.name == "github" | LIMIT 10'],
      ])(
        'rejects the sub-term %s, which borrows grounding only from the rejected host',
        (fragment, query) => {
          expect(assertEsqlGroundedInReport(query, eligibleWins)).toEqual({
            ok: false,
            reason: `query filters on a fragment of a value intel review rejected (${fragment})`,
          });
        }
      );
    });

    describe('an excluded value that is a prefix of a longer eligible token', () => {
      const longer = '192.0.2.30';
      const prefix = '192.0.2.3';
      const prefixOptions = {
        reportText: `${reportText} The beacon called ${longer} every hour.`,
        iocValues: [longer],
        excludedIocValues: [prefix],
      };

      it('does not let the excluded value ground a wildcard through the longer token', () => {
        expect(
          assertEsqlGroundedInReport(
            `FROM logs-* | WHERE message LIKE "*${prefix}*" | LIMIT 10`,
            prefixOptions
          )
        ).toEqual({
          ok: false,
          reason: `query filters on a value intel review rejected (${prefix})`,
        });
      });

      it('still grounds the longer eligible value and still lets the excluded value narrow', () => {
        expect(
          assertEsqlGroundedInReport(
            `FROM logs-* | WHERE message LIKE "*${longer}*" | LIMIT 10`,
            prefixOptions
          ).ok
        ).toBe(true);
        expect(
          assertEsqlGroundedInReport(
            `FROM logs-* | WHERE aws.cloudtrail.event_name == "AssumeRole" AND message LIKE "*${prefix}*" | LIMIT 10`,
            prefixOptions
          ).ok
        ).toBe(true);
      });
    });

    it('keeps an exact eligible URL whose query string carries ? grounded under a rejected host', () => {
      const download = 'https://drive.google.com/uc?export=download&id=payload';
      const eligibleWins = {
        reportText: `The second stage was pulled from ${download} on first run.`,
        iocValues: [download],
        excludedIocValues: ['drive.google.com'],
      };
      expect(
        assertEsqlGroundedInReport(
          `FROM logs-* | WHERE url.full == "${download}" | LIMIT 10`,
          eligibleWins
        ).ok
      ).toBe(true);
      expect(
        assertEsqlGroundedInReport(
          `FROM logs-* | WHERE url.full IN ("${download}") | LIMIT 10`,
          eligibleWins
        ).ok
      ).toBe(true);
      // The bare host is not a term of the report on its own, so nothing grounds it.
      expect(
        assertEsqlGroundedInReport(
          'FROM logs-* | WHERE url.full == "https://drive.google.com/" | LIMIT 10',
          eligibleWins
        ).ok
      ).toBe(false);
    });
  });

  it.each([
    [
      'an EVAL assignment',
      'FROM logs-aws.* | EVAL label = "AssumeRole" | WHERE event.outcome == "success"',
    ],
    [
      'a GROK pattern',
      'FROM logs-aws.* | GROK message "%{WORD:verb} AssumeRole" | WHERE event.outcome == "success"',
    ],
  ])('does not let a report value in %s ground the query', (_label, query) => {
    // Each query does filter, but on a value that is not from the report, so the mention of
    // `AssumeRole` elsewhere in the pipeline is the only thing that could pass it.
    const result = assertEsqlGroundedInReport(query, { reportText, iocValues: [] });
    expect(result).toEqual({
      ok: false,
      reason: expect.stringContaining('no value drawn from the report'),
    });
  });

  it.each([
    [
      'grouped by a field',
      'FROM logs-aws.* | STATS count = COUNT(*) WHERE source.ip == "192.0.2.30" BY host.name',
    ],
    [
      'grouped by the index',
      'FROM logs-aws.* | STATS count = COUNT(*) WHERE source.ip == "192.0.2.30" BY _index',
    ],
  ])('does not let an aggregation filter %s ground the query', (_label, query) => {
    // `STATS ... WHERE` filters the aggregate, not the rows handed back: there is a row per group
    // whether or not anything matched, holding `count = 0`, and Tier 2 would read those groups as
    // corroboration. The extraction contract asks for row-level events and no aggregation, so
    // declining this costs nothing it asks for.
    expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(false);
  });

  it('does not let a literal in the aggregation itself ground the query', () => {
    const query =
      'FROM logs-aws.* | STATS count = COUNT(*) WHERE event.outcome == "success" BY host.name';
    expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
  });

  it('accepts a grounded WHERE command in front of an aggregation', () => {
    // The shape an aggregating query has to take to ground: the rows are selected before they are
    // counted, so the groups are built from rows the report chose.
    const query =
      'FROM logs-aws.* | WHERE source.ip == "192.0.2.30" | STATS count = COUNT(*) BY host.name';
    expect(assertEsqlGroundedInReport(query, { reportText: 'unrelated', iocValues }).ok).toBe(true);
  });

  describe('a FORK unions the rows of its branches', () => {
    it('rejects a fork with an ungrounded branch even though another branch is grounded', () => {
      // The second branch returns every successful event, and Tier 2 cannot tell which branch a
      // row came from: unrelated rows would set the confirmed-hit bar alongside the grounded ones.
      const query =
        'FROM logs-aws.* | FORK (WHERE source.ip == "192.0.2.30") (WHERE event.outcome == "success")';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(false);
    });

    it('accepts a fork whose every branch is grounded', () => {
      const query =
        'FROM logs-aws.* | FORK (WHERE source.ip == "192.0.2.30" | LIMIT 5) (WHERE event.action == "AssumeRole")';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(true);
    });

    it('accepts a grounded filter applied after the fork, which constrains the union', () => {
      const query =
        'FROM logs-aws.* | FORK (WHERE event.outcome == "success") (WHERE event.outcome == "failure") | WHERE source.ip == "192.0.2.30"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(true);
    });

    it('rejects a fork whose branches filter on nothing from the report', () => {
      const query =
        'FROM logs-aws.* | FORK (WHERE event.outcome == "success") (WHERE event.outcome == "failure")';
      const result = assertEsqlGroundedInReport(query, { reportText, iocValues: [] });
      expect(result).toEqual({
        ok: false,
        reason: expect.stringContaining('no value drawn from the report'),
      });
    });
  });

  it('accepts a report value passed to a full-text function in the filter', () => {
    const query = 'FROM logs-aws.* | WHERE MATCH(message, "AssumeRole") | LIMIT 10';
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: 'the actor reached escalated-role via AssumeRole',
        iocValues: [],
      }).ok
    ).toBe(true);
  });

  it('refuses a hyphenated full-text term even when the report contains it verbatim', () => {
    // `escalated-role` is not unambiguously one token under the standard tokenizer. Whether a
    // field's mapping would split it on the hyphen is not something this gate can see, and the
    // executed MATCH query would OR whatever the analyzer produces -- so a document holding only
    // `role` would come back as a hit this gate had approved as `escalated-role`. MATCH_PHRASE is
    // the escape hatch for exactly this shape; see that test below.
    const query = 'FROM logs-aws.* | WHERE MATCH(message, "escalated-role") | LIMIT 10';
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: 'the actor reached escalated-role',
        iocValues: [],
      }).ok
    ).toBe(false);
  });

  it('still grounds a hyphenated value under MATCH_PHRASE, the escape hatch', () => {
    // MATCH_PHRASE's terms are conjunctive and ordered, not independent OR alternatives, so a
    // hyphenated or multi-word phrase still has to appear together, in order -- safe regardless
    // of how the field's analyzer would tokenize it.
    const query = 'FROM logs-aws.* | WHERE MATCH_PHRASE(message, "escalated-role") | LIMIT 10';
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: 'the actor reached escalated-role',
        iocValues: [],
      }).ok
    ).toBe(true);
  });

  it('refuses a CJK full-text term even though every character is a Unicode letter', () => {
    // Every character in `权限提升` ("privilege escalation") matches `\p{L}`, but the standard
    // tokenizer has no space-delimited word boundary for Han text, so it emits one token per
    // ideograph. A document containing only `升` would come back as a hit this gate would have
    // approved as the whole four-character value, the same gap as the hyphenated-term case above,
    // just via a script this gate's letters-only check could not tell from one safe word.
    const query = 'FROM logs-aws.* | WHERE MATCH(message, "权限提升") | LIMIT 10';
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: 'the actor reached 权限提升',
        iocValues: [],
      }).ok
    ).toBe(false);
  });

  it("still grounds an ASCII full-text term at exactly the tokenizer's length limit", () => {
    // 255 is the tokenizer's own default max_token_length, not past it -- the boundary case the
    // refusal test below needs to be more than a one-sided assertion.
    const atLimit = 'r'.repeat(251) + 'role';
    expect(atLimit).toHaveLength(255);
    const query = `FROM logs-aws.* | WHERE MATCH(message, "${atLimit}") | LIMIT 10`;
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: `the actor reached ${atLimit}`,
        iocValues: [],
      }).ok
    ).toBe(true);
  });

  it("refuses an ASCII full-text term past the tokenizer's own length limit", () => {
    // Elasticsearch's standard tokenizer splits a token once it passes its default
    // `max_token_length` (255), into a 255-character chunk plus whatever is left over -- so a
    // 259-character literal ending in `role` grounds here as one term but analyzes into a separate
    // `role` token Elasticsearch ORs in, same gap as the hyphenated and CJK cases above, just via
    // length rather than character class.
    const longRun = 'a'.repeat(255) + 'role';
    expect(longRun).toHaveLength(259);
    const query = `FROM logs-aws.* | WHERE MATCH(message, "${longRun}") | LIMIT 10`;
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: `the actor reached ${longRun}`,
        iocValues: [],
      }).ok
    ).toBe(false);
  });

  it('says an unfiltered query has no predicate, not that the report is missing from it', () => {
    const result = assertEsqlGroundedInReport('FROM logs-aws.* | LIMIT 1', {
      reportText,
      iocValues,
    });
    expect(result).toEqual({
      ok: false,
      reason: expect.stringContaining('no filtering predicate'),
    });
  });

  it('does not let a filter on _index ground the query', () => {
    // Restating the scope narrows nothing about the report.
    const query = 'FROM logs-aws.* | WHERE _index == "logs-aws.cloudtrail-default"';
    expect(
      assertEsqlGroundedInReport(query, {
        reportText: 'activity in logs-aws.cloudtrail-default',
        iocValues: [],
      }).ok
    ).toBe(false);
  });

  describe('a predicate has to constrain rows to the report value, not away from it', () => {
    it.each([
      ['!=', 'FROM logs-aws.* | WHERE event.action != "AssumeRole"'],
      ['NOT', 'FROM logs-aws.* | WHERE NOT event.action == "AssumeRole"'],
      ['NOT LIKE', 'FROM logs-aws.* | WHERE event.action NOT LIKE "*AssumeRole*"'],
      [
        'NOT IN',
        'FROM logs-aws.* | WHERE event.action NOT IN ("AssumeRole", "AssumeRoleWithSAML")',
      ],
    ])('rejects a report value carried by %s', (_label, query) => {
      // The report's artifact selects everything that is *not* the evidence, and Tier 2 would
      // count any row that comes back as corroboration of it.
      const result = assertEsqlGroundedInReport(query, { reportText, iocValues: [] });
      expect(result).toEqual({
        ok: false,
        reason: expect.stringContaining('no predicate searches the document for it'),
      });
    });

    it('accepts a grounded comparison ANDed with a negation', () => {
      // AND narrows, so one grounded branch is enough.
      const query =
        'FROM logs-aws.* | WHERE event.action == "AssumeRole" AND event.outcome != "failure"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(true);
    });

    it('rejects a grounded comparison ORed with an ungrounded one', () => {
      // OR widens: the ungrounded branch brings back rows the report says nothing about, and
      // any of them would set has_confirmed_hit.
      const query =
        'FROM logs-aws.* | WHERE event.action == "AssumeRole" OR event.outcome == "success"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it('accepts an OR where every branch is grounded', () => {
      const query =
        'FROM logs-aws.* | WHERE event.action == "AssumeRole" OR source.ip == "192.0.2.30"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues }).ok).toBe(true);
    });

    it('accepts IN when every value is grounded and rejects it when one is not', () => {
      // `IN` is a set of alternatives, so it widens exactly as OR does.
      const grounded = 'FROM logs-aws.* | WHERE source.ip IN ("192.0.2.30", "AssumeRole")';
      const widened = 'FROM logs-aws.* | WHERE source.ip IN ("192.0.2.30", "203.0.113.7")';
      expect(assertEsqlGroundedInReport(grounded, { reportText, iocValues }).ok).toBe(true);
      expect(assertEsqlGroundedInReport(widened, { reportText, iocValues }).ok).toBe(false);
    });

    it('does not let a report value in a range comparison ground the query', () => {
      // A report value under `>` is a threshold, not a search for the artifact.
      const query = 'FROM logs-aws.* | WHERE aws.cloudtrail.count > 123456789012';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });
  });

  describe('a predicate has to compare something read from the document', () => {
    it.each([
      [
        'a constant alias',
        'FROM logs-aws.* | EVAL label = "AssumeRole" | WHERE label == "AssumeRole" | LIMIT 1',
      ],
      [
        'a constant alias defined from another',
        'FROM logs-aws.* | EVAL label = "AssumeRole", copy = label | WHERE copy == "AssumeRole"',
      ],
      [
        'a renamed constant alias',
        'FROM logs-aws.* | EVAL label = "AssumeRole" | RENAME label AS tag | WHERE tag == "AssumeRole"',
      ],
      [
        'a constant alias renamed with the assignment form',
        'FROM logs-aws.* | EVAL label = "AssumeRole" | RENAME tag = label | WHERE tag == "AssumeRole"',
      ],
      [
        'a constant alias wrapped in a function',
        'FROM logs-aws.* | EVAL label = "AssumeRole" | WHERE TO_UPPER(label) == "ASSUMEROLE"',
      ],
      ['no column at all', 'FROM logs-aws.* | WHERE "AssumeRole" == "AssumeRole" | LIMIT 1'],
      [
        'two metadata fields',
        'FROM logs-aws.* | WHERE _index == "logs-aws.cloudtrail-default" AND _id == "AssumeRole"',
      ],
    ])('rejects a filter comparing %s to the report value', (_label, query) => {
      // Every row satisfies the predicate whatever its telemetry says, so the query returns an
      // arbitrary row of a required index while reading as a hunt for the report's artifact.
      const result = assertEsqlGroundedInReport(query, { reportText, iocValues: [] });
      expect(result).toEqual({
        ok: false,
        reason: expect.stringContaining('a value the query supplied itself'),
      });
    });

    it.each([
      [
        'an EVAL over a document field',
        'FROM logs-aws.* | EVAL action = TO_LOWER(event.action) | WHERE action == "assumerole"',
      ],
      [
        'a GROK capture',
        'FROM logs-aws.* | GROK message "%{WORD:verb}" | WHERE verb == "AssumeRole"',
      ],
    ])('accepts a filter on %s, which does narrow the rows', (_label, query) => {
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(true);
    });
  });

  describe('a value compared whole has to stand on its own in the report', () => {
    it('rejects a value that only appears inside the opposite word', () => {
      // A report about an `unsuccessful login` contains the characters of `success`, but the rows
      // this returns are the opposite of what it describes.
      const query = 'FROM logs-aws.* | WHERE event.outcome == "success"';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'an unsuccessful login from 192.0.2.30',
          iocValues: [],
        }).ok
      ).toBe(false);
    });

    it('accepts the same value when the report states it as a term', () => {
      const query = 'FROM logs-aws.* | WHERE event.outcome == "success"';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'the attempt ended in success.',
          iocValues: [],
        }).ok
      ).toBe(true);
    });

    it('still lets a pattern ground on a fragment that sits inside a word', () => {
      // A fragment of an artifact is part of a word by construction, so the standalone rule would
      // reject the tight pattern the generation contract asks for.
      const query = 'FROM logs-aws.* | WHERE event.action RLIKE "AssumeRol.*"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(true);
    });
  });

  describe('a pattern built from a report artifact', () => {
    it.each([
      [
        'LIKE with surrounding wildcards',
        'FROM logs-aws.* | WHERE event.action LIKE "*AssumeRole*"',
      ],
      ['LIKE with a trailing wildcard', 'FROM logs-aws.* | WHERE event.action LIKE "AssumeRole*"'],
      ['RLIKE', 'FROM logs-aws.* | WHERE event.action RLIKE ".*AssumeRole.*"'],
    ])('grounds a query using %s', (_label, query) => {
      // The generation contract asks for a tight pattern derived from a concrete artifact, and
      // the report contains no wildcards, so comparing the whole pattern rejects a valid rule.
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(true);
    });

    it('still rejects a pattern whose fragments are not from the report', () => {
      const query = 'FROM logs-aws.* | WHERE event.action LIKE "*ConsoleLogin*"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it('does not let wildcards alone ground a query', () => {
      // Splitting must not turn a pattern of pure metacharacters into a match.
      const query = 'FROM logs-aws.* | WHERE event.action LIKE "*"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it('rejects an RLIKE alternation where one branch is not from the report', () => {
      // Alternation makes a pattern fragment optional rather than required, so it widens like OR:
      // `.*(AssumeRole|.*).*` would match everything while carrying a report value.
      const query = 'FROM logs-aws.* | WHERE event.action RLIKE ".*AssumeRole.*|.*ConsoleLogin.*"';
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it('accepts an RLIKE alternation where every branch is from the report', () => {
      const query =
        'FROM logs-aws.* | WHERE event.action RLIKE ".*AssumeRole.*|.*escalated-role.*"';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: `${reportText} and escalated-role`,
          iocValues: [],
        }).ok
      ).toBe(true);
    });

    it.each([
      ['an optional group', 'FROM logs-aws.* | WHERE event.action RLIKE ".*(AssumeRole)?.*"'],
      ['a starred group', 'FROM logs-aws.* | WHERE event.action RLIKE ".*(AssumeRole)*.*"'],
      [
        'a zero-bounded repeat',
        'FROM logs-aws.* | WHERE event.action RLIKE ".*(AssumeRole){0,2}.*"',
      ],
      ['a character class', 'FROM logs-aws.* | WHERE event.action RLIKE "[AssumeRole]+"'],
      ['a quantified character', 'FROM logs-aws.* | WHERE event.action RLIKE "AssumeRolez?"'],
      ['an internal wildcard', 'FROM logs-aws.* | WHERE event.action RLIKE ".*Assume.*Role.*"'],
      [
        'a character class shorthand',
        String.raw`FROM logs-aws.* | WHERE event.action RLIKE ".*AssumeRole\\w*"`,
      ],
    ])('rejects an RLIKE pattern whose syntax decides what matches — %s', (_label, query) => {
      // Only one shape grounds: a literal core wrapped in anchors and wildcards. Every pattern here
      // names the artifact while letting the regex admit rows without it — `[AssumeRole]+` matches an
      // action of `a` — and enumerating which constructs do that is the mistake this replaced.
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it.each([
      ['anchors', 'FROM logs-aws.* | WHERE event.action RLIKE "^AssumeRole$"'],
      ['a leading wildcard only', 'FROM logs-aws.* | WHERE event.action RLIKE ".*AssumeRole"'],
      ['a plus wildcard', 'FROM logs-aws.* | WHERE event.action RLIKE ".+AssumeRole.+"'],
    ])('grounds an RLIKE pattern that is a literal core wrapped in %s', (_label, query) => {
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(true);
    });

    it('grounds a pattern whose core escapes the punctuation in an IOC', () => {
      // A domain has to have its dots escaped to be a literal in a regex, so treating `\.` as
      // pattern syntax would reject the one shape an IOC of this kind can take. ES|QL needs the
      // backslash escaped in turn, which is why the gate has to read the unescaped value.
      const query = String.raw`FROM logs-aws.* | WHERE dns.question.name RLIKE ".*evil\\.example\\.com.*"`;
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'unrelated',
          iocValues: ['evil.example.com'],
        }).ok
      ).toBe(true);
    });

    it.each([
      ['QSTR', 'FROM logs-aws.* | WHERE QSTR("event.action: AssumeRole")'],
      [
        'QSTR with an ungrounded OR branch',
        'FROM logs-aws.* | WHERE QSTR("event.action: AssumeRole OR event.outcome: success")',
      ],
      ['KQL', 'FROM logs-aws.* | WHERE KQL("event.action: AssumeRole")'],
    ])('does not let %s ground the query, even carrying a report value', (_label, query) => {
      // The syntax can widen the result in ways reading the string as text cannot see: the
      // `success` branch returns unrelated events that would be counted as corroboration. The
      // generation contract asks for comparisons on ECS fields and never for these.
      expect(assertEsqlGroundedInReport(query, { reportText, iocValues: [] }).ok).toBe(false);
    });

    it('requires every term of a full-text match to be grounded', () => {
      // A match query ORs its terms by default, so an ungrounded term widens the result exactly
      // as an ungrounded OR branch does.
      const grounded = 'FROM logs-aws.* | WHERE MATCH(message, "AssumeRole")';
      const widened = 'FROM logs-aws.* | WHERE MATCH(message, "AssumeRole irrelevant")';
      const text = 'the actor called AssumeRole';
      expect(assertEsqlGroundedInReport(grounded, { reportText: text, iocValues: [] }).ok).toBe(
        true
      );
      expect(assertEsqlGroundedInReport(widened, { reportText: text, iocValues: [] }).ok).toBe(
        false
      );
    });

    it('refuses a match whose term is too short for the gate to judge', () => {
      // A short term is not a term Elasticsearch ignores: `MATCH(message, "AssumeRole up")`
      // returns documents holding only `up`, so excusing it from the requirement — which an
      // earlier version of this test asserted as intent — counted those rows as the report's.
      // A single-token first term keeps this isolated to the short-term rule, not the hyphenated
      // -term rule the tests above cover.
      const query = 'FROM logs-aws.* | WHERE MATCH(message, "AssumeRole up")';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'the actor called AssumeRole',
          iocValues: [],
        }).ok
      ).toBe(false);
    });

    it('refuses a match made only of terms too short to verify', () => {
      // The cost of the rule above, stated: a command built from short tokens keeps the
      // placeholder even where the report contains it verbatim, because nothing here can tell
      // `net use` in the report from `net` or `use` in an unrelated document.
      const query = 'FROM logs-aws.* | WHERE MATCH(process.command_line, "net use")';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'the actor ran net use against the share',
          iocValues: [],
        }).ok
      ).toBe(false);
    });

    it('refuses a match on an empty literal instead of passing it vacuously', () => {
      // No term means no requirement, and a requirement list with nothing in it is met by every
      // row, so this has to fail rather than come out grounded by default.
      const query = 'FROM logs-aws.* | WHERE MATCH(message, "")';
      expect(
        assertEsqlGroundedInReport(query, {
          reportText: 'the actor reached escalated-role',
          iocValues: [],
        }).ok
      ).toBe(false);
    });
  });

  it('does not count the FROM source as a report filter', () => {
    // Even if the report names the index, reading it is not filtering on report data.
    const query = 'FROM logs-aws.* | LIMIT 1';
    expect(
      assertEsqlGroundedInReport(query, { reportText: 'we searched logs-aws.*', iocValues: [] }).ok
    ).toBe(false);
  });
});

describe('esqlHuntsExtractedIoc', () => {
  const iocValues = [
    'C:\\Users\\Public\\svchost.exe',
    'https://cdn.evil-example.net/update/setup.exe',
    'evil-example.org',
    'admin@evil-corp.example',
  ];
  const hunts = (query: string) => esqlHuntsExtractedIoc(query, { iocValues });
  const FROM = 'FROM logs-* | WHERE';

  describe.each(
    Object.entries({
      'a piece of an indicator': [
        `${FROM} process.name LIKE "*svchost*"`,
        `${FROM} process.command_line LIKE "*update*"`,
        `${FROM} url.full LIKE "*https*"`,
        `${FROM} url.full LIKE "*cdn.evil-example.net*"`,
        `${FROM} process.name == "schtasks.exe" AND user.name LIKE "*admin*"`,
      ],
      'an indicator inside a longer word': [
        `${FROM} dns.question.name == "notevil-example.org"`,
        `${FROM} dns.question.name LIKE "*evil-example.organic*"`,
      ],
      'an indicator that a hostname character continues': [
        `${FROM} url.full LIKE "*://evil-example.org.attacker.test/*"`,
        `${FROM} url.full LIKE "*://evil-example.org-attacker.test/*"`,
        `${FROM} url.full LIKE "*://attacker-evil-example.org/*"`,
        `${FROM} url.full LIKE "*://evil-example.org.attacker.test"`,
        `${FROM} url.full RLIKE ".*://evil-example\\\\.org\\\\.attacker\\\\.test/.*"`,
        `${FROM} url.full RLIKE "^https://evil-example\\\\.org\\\\.attacker\\\\.test$"`,
        `${FROM} dns.question.name == "evil-example.org.attacker.test"`,
        `${FROM} process.command_line == "ping -c 1 evil-example.org.attacker.test"`,
        `${FROM} user.email LIKE "*.admin@evil-corp.example"`,
        `${FROM} url.full LIKE "*.https://cdn.evil-example.net/update/setup.exe"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org@"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org<1-5>"`,
        `${FROM} dns.question.name == COALESCE(dns.question.name, "evil-example.org")`,
        `${FROM} COALESCE(dns.question.name, "evil-example.org") == "evil-example.org"`,
        `${FROM} CASE(dns.question.name IS NULL, "evil-example.org", "x") == "evil-example.org"`,
      ],
      'a pattern that lets the indicator grow': [
        `${FROM} url.full LIKE "*evil-example.org*"`,
        `${FROM} url.full LIKE "evil-example.org*"`,
        `${FROM} url.full LIKE "*evil-example.org"`,
        `${FROM} url.full LIKE "evil-example.or?"`,
        `${FROM} url.full LIKE "*curl evil-example.org*"`,
        `${FROM} url.full LIKE "evil-example.org" OR url.full LIKE "*evil-example.org*"`,
        `${FROM} url.full RLIKE ".*evil-example\\\\.org.*"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org.*"`,
        `${FROM} url.full RLIKE ".*evil-example\\\\.org"`,
        `${FROM} url.full RLIKE "^evil-example\\\\.org.*"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org|.*evil-example\\\\.org.*"`,
      ],
      'a phrase or an any-word match without a whole indicator': [
        `${FROM} MATCH_PHRASE(process.command_line, "curl update")`,
        `${FROM} MATCH_PHRASE(process.command_line, "curl cdn.evil-example.net")`,
        `${FROM} MATCH(process.command_line, "curl evil-example.org")`,
      ],
    })
  )('does not take %s for the indicator', (_label, queries) => {
    it.each(queries)('%s', (query) => {
      expect(hunts(query)).toBe(false);
    });
  });

  describe.each(
    Object.entries({
      'a filter on a whole indicator': [
        `${FROM} dns.question.name == "evil-example.org"`,
        `${FROM} url.full LIKE "evil-example.org"`,
        `${FROM} url.full LIKE "*.evil-example.org"`,
        `${FROM} url.full == "https://cdn.evil-example.net/update/setup.exe"`,
        `${FROM} process.name == "schtasks.exe" AND user.email == "admin@evil-corp.example"`,
      ],
      'a whole indicator with fixed text around it': [
        `${FROM} process.command_line LIKE "*curl https://cdn.evil-example.net/update/setup.exe"`,
        `${FROM} process.command_line LIKE "*nslookup evil-example.org *"`,
        `${FROM} process.command_line == "ping -c 1 evil-example.org"`,
      ],
      'a pattern that holds the indicator fenced in': [
        `${FROM} url.full LIKE "evil-example.org"`,
        `${FROM} url.full LIKE "*.evil-example.org"`,
        `${FROM} url.full LIKE "*://evil-example.org/*"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org"`,
        `${FROM} url.full RLIKE "^evil-example\\\\.org$"`,
        `${FROM} url.full RLIKE ".*://evil-example\\\\.org/.*"`,
        `${FROM} url.full RLIKE "evil-example\\\\.org|^evil-example\\\\.org$"`,
        `${FROM} url.full LIKE "*://evil-example.org"`,
        `${FROM} url.full LIKE "*\\"evil-example.org\\" *"`,
        `${FROM} url.full LIKE "*://evil-example.org:8080/*"`,
        `${FROM} url.full RLIKE ".*\\"evil-example\\\\.org\\".*"`,
      ],
      'a phrase that carries a whole indicator': [
        `${FROM} MATCH_PHRASE(process.command_line, "curl https://cdn.evil-example.net/update/setup.exe")`,
        `${FROM} MATCH_PHRASE(process.command_line, "nslookup evil-example.org")`,
        `${FROM} MATCH_PHRASE(dns.question.name, "evil-example.org")`,
      ],
    })
  )('accepts %s', (_label, queries) => {
    it.each(queries)('%s', (query) => {
      expect(hunts(query)).toBe(true);
    });
  });

  it.each([
    ['a wildcard after an address', 'source.ip LIKE "10.1.1.1*"', false],
    ['a wildcard before an address', 'source.ip LIKE "*10.1.1.1"', false],
    ['the whole address', 'source.ip LIKE "10.1.1.1"', true],
  ])('on %s, says %p for the address', (_name, filter, expected) => {
    expect(esqlHuntsExtractedIoc(`${FROM} ${filter}`, { iocValues: ['10.1.1.1'] })).toBe(expected);
  });

  it.each([
    [
      'AS form',
      'FROM logs-* | EVAL label = "evil-example.org" | RENAME label AS dns.question.name | WHERE dns.question.name == "evil-example.org"',
    ],
    [
      'assignment form',
      'FROM logs-* | EVAL label = "evil-example.org" | RENAME dns.question.name = label | WHERE dns.question.name == "evil-example.org"',
    ],
  ])(
    'does not take a constant renamed onto a document column (%s) for the indicator',
    (_form, query) => {
      // Every row satisfies the WHERE; accepting it would confirm a hit with no document filter.
      expect(hunts(query)).toBe(false);
    }
  );
});

describe('UNGROUNDED_QUERY_FIXTURES', () => {
  it.each(UNGROUNDED_QUERY_FIXTURES)(
    '$name: rejects the ungrounded query and accepts the rewrite',
    ({ reportText, iocValues, query, expectedReasonIncludes, rewrittenQuery }) => {
      const rejected = assertEsqlGroundedInReport(query, { reportText, iocValues });
      expect(rejected.ok).toBe(false);
      expect(rejected.ok === false && rejected.reason).toContain(expectedReasonIncludes);

      expect(assertEsqlGroundedInReport(rewrittenQuery, { reportText, iocValues })).toEqual({
        ok: true,
      });
    }
  );
});

describe('clausesOf', () => {
  it('extracts ==, IN and LIKE clauses with their literals', () => {
    expect(
      clausesOf(
        'FROM logs-* | WHERE event.action == "AssumeRole" AND user.name IN ("alice", "bob") AND process.name LIKE "cmd*"'
      )
    ).toEqual([
      { column: 'event.action', operator: '==', literals: ['AssumeRole'] },
      { column: 'user.name', operator: 'in', literals: ['alice', 'bob'] },
      { column: 'process.name', operator: 'like', literals: ['cmd*'] },
    ]);
  });

  it('flattens nested OR and AND into one clause per leaf comparison', () => {
    expect(
      clausesOf(
        'FROM logs-* | WHERE (event.action == "AssumeRole" OR event.action == "GetCallerIdentity") AND host.name == "WIN-1"'
      )
    ).toEqual([
      { column: 'event.action', operator: '==', literals: ['AssumeRole'] },
      { column: 'event.action', operator: '==', literals: ['GetCallerIdentity'] },
      { column: 'host.name', operator: '==', literals: ['WIN-1'] },
    ]);
  });

  it('yields no literals for rlike, match, or colon operators', () => {
    expect(clausesOf('FROM logs-* | WHERE message RLIKE "Assume.*"')).toEqual([]);
    expect(clausesOf('FROM logs-* | WHERE MATCH(message, "AssumeRole")')).toEqual([]);
    expect(clausesOf('FROM logs-* | WHERE message:"AssumeRole"')).toEqual([]);
  });

  it('returns an empty list when the query does not parse', () => {
    expect(clausesOf('FROM logs-* | WHERE !!!')).toEqual([]);
  });
});

describe('rewrittenColumns', () => {
  it.each([
    ['an EVAL assignment', 'FROM logs-* | EVAL host.name = "web-host" | LIMIT 5', ['host.name']],
    ['a RENAME target', 'FROM logs-* | RENAME agent.name AS host.name | LIMIT 5', ['host.name']],
    [
      'a RENAME target in the assignment form',
      'FROM logs-* | RENAME host.name = agent.name | LIMIT 5',
      ['host.name'],
    ],
    [
      'a STATS aggregation',
      'FROM logs-* | STATS host.name = MAX(host.name) BY user.name',
      ['host.name'],
    ],
    [
      'a STATS grouping alias',
      'FROM logs-* | STATS c = COUNT(*) BY user.name = TO_LOWER(user.name)',
      ['c', 'user.name'],
    ],
    [
      'nothing, for a query that only reads and filters',
      'FROM logs-* METADATA _id, _index | WHERE host.name == "web-host" | KEEP host.name, _id | LIMIT 5',
      [],
    ],
  ])('lists the columns written by %s', (_name, query, expected) => {
    expect([...(rewrittenColumns(query) ?? [])].sort()).toEqual(expected);
  });

  it.each([
    'FROM logs-* | GROK message "%{IP:host.name}" | LIMIT 5',
    'FROM logs-* | DISSECT message "%{host.name}" | LIMIT 5',
    'FROM logs-* | CHANGE_POINT count ON @timestamp AS type, pvalue',
    'FROM logs-* | RERANK "x" ON message WITH { "inference_id": "a" }',
    'FROM logs-* | MMR [1.0, 2.0] ON message LIMIT 5 WITH { "lambda": 0.5 }',
    'FROM logs-* | FUSE',
    'this is not esql',
  ])('says every column may be rewritten when it cannot tell: %s', (query) => {
    expect(rewrittenColumns(query)).toBeUndefined();
  });
});
