/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ESQLAstNode,
  ESQLAstQueryExpression,
  ESQLFunction,
  ESQLList,
  ESQLLiteral,
} from '@elastic/esql';
import { Parser, Walker } from '@elastic/esql';

/**
 * Grounding checks for Tier 2 output.
 *
 * Extraction and generation are asked — in prose, in the extraction/generation
 * contract — to quote the report verbatim and to filter on a concrete value from
 * it. Nothing verifies either claim of the model's output, so the shape and the
 * scope are checked but the grounding is not: a fabricated `evidence_quote`
 * becomes a proposed behavior and an indexed finding attributed to the report,
 * and an unfiltered `FROM logs-aws.* | LIMIT 1` clears the source gate, executes,
 * returns an arbitrary row, and sets `has_confirmed_hit` — a corroboration that
 * is evidence of nothing. These two functions verify the output against the
 * report the claims are attributed to.
 */

/** Fold case and whitespace so a claim that differs only in formatting still matches. */
const normalize = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** Strip surrounding quote characters and leading/trailing ellipsis the model may add. */
const stripFraming = (value: string): string =>
  value
    .replace(/^[\s"'`“”‘’]+|[\s"'`“”‘’]+$/g, '')
    .replace(/^(?:\.\.\.|…)\s*|\s*(?:\.\.\.|…)$/g, '')
    .trim();

/** Keep only letters and digits, so a quote that differs from the report only in punctuation or typography still matches. */
const toWords = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/**
 * True when the words of `quote` appear in `text`, ignoring punctuation. An ellipsis is
 * treated as a gap in a sequence: every segment must appear, in order, so a genuinely
 * truncated verbatim quote still verifies while a fabrication stitched from unrelated
 * fragments does not.
 */
export const isEvidenceQuoteGrounded = (quote: string, text: string): boolean => {
  // Padding every side with a space makes matches whole words: `successful` must not
  // match inside `successfully`.
  const haystack = ` ${toWords(text)} `;
  const segments = quote
    .split(/\.\.\.|…/)
    .map(toWords)
    .filter((segment) => segment.length > 0)
    .map((segment) => ` ${segment} `);
  if (segments.length === 0) {
    return false;
  }
  // Each segment is searched from the end of the previous match, so the order of the
  // segments is part of the claim being verified. Testing them independently accepts a
  // quote that rearranges the report: for `AssumeRole was followed by data access`,
  // `data access ... AssumeRole` reverses the chronology the report states, and Tier 2
  // would publish a behavior and an indexed finding asserting it. Advancing past each
  // match also stops one occurrence satisfying two segments, so `foo ... foo` no longer
  // verifies against a text containing a single `foo`.
  let searchFrom = 0;
  for (const segment of segments) {
    const at = haystack.indexOf(segment, searchFrom);
    if (at === -1) {
      return false;
    }
    // Resume on the closing space so the next segment can share it.
    searchFrom = at + segment.length - 1;
  }
  return true;
};

export type EsqlGroundedResult = { ok: true } | { ok: false; reason: string };

/**
 * Literals shorter than this are never treated as report signals. A `LIMIT`, a
 * small numeric threshold, or a one-letter alias is not evidence, and a substring
 * test on such a value false-positives against any digit run or word in the text.
 */
const MIN_GROUNDING_LENGTH = 4;

/**
 * Fields that describe where a document sits rather than what it records. A filter on one
 * of them narrows the scope, which the hunt has already fixed, so it is not report evidence.
 */
const METADATA_COLUMNS: ReadonlySet<string> = new Set([
  '_index',
  '_id',
  '_version',
  '_score',
  '_source',
  '_ignored',
]);

/** A pipeline's own row filters, and the branches of each `FORK` whose rows it unions. */
interface PipelineFilters {
  predicates: ESQLAstNode[];
  forks: ESQLAstQueryExpression[][];
}

/**
 * Collects the predicates one pipeline uses to restrict which rows it reads, keeping the
 * branches of a `FORK` separate because they combine differently.
 *
 * Only the `WHERE` command qualifies. Everything else in a pipeline describes the shape of the
 * output rather than which rows reach it: an `EVAL` assignment, a `SORT` key, a `LIMIT`, a `GROK`
 * pattern, an index name — and the aggregation filter in `STATS c = COUNT(*) WHERE ... BY ...`,
 * which is worth spelling out because it reads like a filter and is not one. It filters the
 * aggregate, not the rows: `STATS c = COUNT(*) WHERE source.ip == "10.0.0.1" BY host.name` returns
 * a row for every host, holding `c = 0` where nothing matched. Counting it grounded let a query
 * pass while handing back groups the report never selected. Declining it costs nothing the
 * pipeline asks for, because the extraction contract tells the model to return row-level events
 * and not to aggregate.
 */
const collectPipelineFilters = (query: ESQLAstQueryExpression): PipelineFilters => {
  const predicates: ESQLAstNode[] = [];
  const forks: ESQLAstQueryExpression[][] = [];
  for (const command of query.commands) {
    if (command.name === 'fork') {
      forks.push(
        // Each branch is a pipeline of its own, wrapped in parentheses.
        command.args.flatMap((arg) =>
          !Array.isArray(arg) && arg.type === 'parens' && 'commands' in arg.child ? [arg.child] : []
        )
      );
      continue;
    }
    if (command.name === 'where') predicates.push(...command.args);
  }
  return { predicates, forks };
};

/** Every predicate in a query, `FORK` branches included. */
const allFilterPredicates = (query: ESQLAstQueryExpression): ESQLAstNode[] => {
  const { predicates, forks } = collectPipelineFilters(query);
  return [...predicates, ...forks.flat().flatMap(allFilterPredicates)];
};

/** Operators and functions that constrain matching rows to the value they carry. */
const POSITIVE_MATCH_OPERATORS: ReadonlySet<string> = new Set(['==', 'in', 'like', 'rlike', ':']);
const FULL_TEXT_FUNCTIONS: ReadonlySet<string> = new Set(['match', 'match_phrase', ':']);

/**
 * Functions whose argument is a query in another language. Their syntax can express alternation
 * — `QSTR("event.action: AssumeRole OR event.outcome: success")` returns the report's evidence
 * *and* every successful event — so grounding one term of the string says nothing about the rows
 * that come back, and reading the string as text cannot tell the two apart. Parsing Lucene and
 * KQL to find the alternatives is more than this gate should carry, so a query written in one of
 * them grounds nothing and keeps the non-executable placeholder. The generation contract asks
 * for comparisons on ECS fields and never for these, so this costs no query it asked for.
 */
const QUERY_STRING_FUNCTIONS: ReadonlySet<string> = new Set(['qstr', 'kql']);

/**
 * Operators that exclude the value they carry. A report artifact under one of these is the
 * inverse of a hunt for it: `WHERE event.action != "AssumeRole"` returns every event that is
 * *not* the report's evidence, and Tier 2 would count any row it returns as corroboration.
 */
const NEGATING_OPERATORS: ReadonlySet<string> = new Set([
  '!=',
  'not',
  'not in',
  'not like',
  'not rlike',
]);

/** Operators reading their literal as a pattern rather than as the value itself. */
const PATTERN_OPERATORS: ReadonlySet<string> = new Set(['like', 'rlike']);

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

/**
 * Elasticsearch's `standard` tokenizer's own default `max_token_length`: a token longer than this
 * is split into chunks of this size rather than kept whole, regardless of what characters it's
 * made of. A 259-character ASCII run ending in `role` grounds as one term here but analyzes into
 * a 255-character chunk plus a separate `role` token, so `MATCH` ORs them and a document holding
 * only `role` comes back as a hit this gate had approved as the full literal. This is the
 * tokenizer's own default, not a limit this gate derives from anything else -- a deployment that
 * raises it on a specific field's mapping would make this gate stricter than it needs to be for
 * that field, which is the safe direction; one that lowers it is the one way this gate could still
 * be wrong, and nothing short of reading the field's own mapping would catch that.
 */
const MAX_SINGLE_TOKEN_LENGTH = 255;

/**
 * Unambiguously one token under the standard tokenizer: ASCII letters, digits and underscore
 * throughout, no longer than `MAX_SINGLE_TOKEN_LENGTH`. Deliberately narrower than
 * `WORD_CHARACTER` above (which has a different job -- finding term boundaries inside report text
 * that may itself be in any script): the standard tokenizer's word-break algorithm (UAX #29) only
 * behaves like "one token per space-delimited word" for scripts that use spaces. CJK text has no
 * such boundary, so the standard tokenizer emits one token per ideograph -- `MATCH(message,
 * "权限提升")` is four independent OR alternatives, not one, even though every character is a
 * `\p{L}` letter. Accepting all of `\p{L}` here would ground the whole value as a single verified
 * term while the analyzed query matches on any one character of it. ASCII is the one range this
 * gate can be sure of; anything else -- including an ASCII run past the length bound -- keeps the
 * placeholder and has `MATCH_PHRASE` as its escape hatch, same as punctuation.
 */
const SINGLE_TOKEN = new RegExp(`^[A-Za-z0-9_]{1,${MAX_SINGLE_TOKEN_LENGTH}}$`);

/**
 * True when `value` appears in `text` as a term of its own rather than buried inside a longer
 * word. A report describing an `unsuccessful login` contains the characters of `success`, but the
 * rows `WHERE event.outcome == "success"` brings back are the opposite of what it describes, and
 * counting them as corroboration inverts the report.
 *
 * Only an operator reading its literal as the whole value asks for this. A pattern's fragment is
 * part of a word by construction — `RLIKE "assumerol.*"` is the shape the generation contract
 * asks for — so requiring it to stand alone would reject the queries this gate exists to admit.
 */
const appearsAsTerm = (text: string, value: string): boolean => {
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) {
    const before = text[at - 1] ?? ' ';
    const after = text[at + value.length] ?? ' ';
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true;
  }
  return false;
};

const asFunction = (node: ESQLAstNode): ESQLFunction | undefined =>
  !Array.isArray(node) && 'type' in node && node.type === 'function' ? node : undefined;

const columnNameOf = (node: ESQLAstNode): string | undefined =>
  !Array.isArray(node) && 'type' in node && node.type === 'column'
    ? node.name.toLowerCase()
    : undefined;

/**
 * Columns the query fills with a value of its own rather than reading from the document. An `EVAL`
 * whose definition mentions no column is a constant for every row, so a predicate comparing one
 * to the report's artifact is satisfied by every row in scope while reading as a hunt for it:
 *
 *     FROM logs-aws.* | EVAL label = "AssumeRole" | WHERE label == "AssumeRole" | LIMIT 1
 *
 * A column derived *from* a field is not in this set, because a predicate on one does narrow which
 * documents match — `EVAL lowered = TO_LOWER(user.name)` and a `GROK` capture both do — and the
 * generation contract invites that shape. Definitions are read in pipeline order so an alias
 * defined from another constant is itself constant, and a `RENAME` carries the property across.
 */
const collectConstantColumns = (
  query: ESQLAstQueryExpression,
  inherited: ReadonlySet<string>
): ReadonlySet<string> => {
  const constants = new Set(inherited);
  for (const command of query.commands) {
    if (command.name === 'rename') {
      for (const arg of command.args) {
        // `RENAME old AS new` parses as `as` (source first); `RENAME new = old` parses as `=`
        // (target first). Both must carry a constant source onto the new name, or a WHERE on
        // the renamed column reads as a document filter while every row satisfies it.
        const assignment = asFunction(arg);
        if (!assignment || assignment.args.length < 2) continue;
        const source = columnNameOf(
          assignment.name === '=' ? assignment.args[1] : assignment.args[0]
        );
        const target = columnNameOf(
          assignment.name === '=' ? assignment.args[0] : assignment.args[assignment.args.length - 1]
        );
        if (source && target && constants.has(source)) constants.add(target);
      }
      continue;
    }
    if (command.name !== 'eval') continue;
    for (const arg of command.args) {
      const assignment = asFunction(arg);
      if (!assignment || assignment.name !== '=' || assignment.args.length < 2) continue;
      const name = columnNameOf(assignment.args[0]);
      if (!name) continue;
      let readsDocument = false;
      Walker.walk(assignment.args[1], {
        visitColumn: (column) => {
          if (!constants.has(column.name.toLowerCase())) readsDocument = true;
        },
      });
      if (!readsDocument) constants.add(name);
    }
  }
  return constants;
};

/**
 * Whether a comparison reads a value out of the document it is deciding on.
 *
 * Stated this way round on purpose. Asking instead which columns disqualify a comparison leaves
 * every shape nobody thought of grounded, and each round of review has found one more: a metadata
 * column restating the scope the hunt already fixed, a column the query filled with a constant,
 * and `WHERE "AssumeRole" == "AssumeRole"`, which names no column at all and so passes any
 * rejection list while matching every row. A comparison that reads nothing from the document
 * cannot distinguish documents, whatever value it carries.
 *
 * The whole comparison is searched, so a field wrapped in a function still counts and an alias
 * wrapped in one is still refused. A function that picks between values (`COALESCE`, `CASE`) is
 * the exception: it can hand the literal to every row whose column is null.
 */
const VALUE_PICKING_FUNCTIONS: ReadonlySet<string> = new Set(['coalesce', 'case']);

const readsTheDocument = (
  comparison: ESQLFunction,
  constantColumns: ReadonlySet<string>
): boolean => {
  let found = false;
  let picksValue = false;
  Walker.walk(comparison, {
    visitColumn: (column) => {
      const name = column.name.toLowerCase();
      if (!METADATA_COLUMNS.has(name) && !constantColumns.has(name)) found = true;
    },
    visitFunction: (fn) => {
      if (VALUE_PICKING_FUNCTIONS.has(fn.name.toLowerCase())) picksValue = true;
    },
  });
  return found && !picksValue;
};

const LIKE_WILDCARDS = /[*?]+/;
/** Wildcards and anchors a pattern may wrap its core in: they widen where it matches, not what. */
const REGEXP_SURROUND = /^[\^]?(?:\.[*+?])*|(?:\.[*+?])*\$?$/g;
/** Anything left in the core that gives regex syntax a say in what the core matches. */
/** Lucene's optional operators too (`@` any string, `&` intersection, `~` complement, `<1-5>` interval, `#`). */
const REGEXP_METACHARACTER = /[.*+?()[\]{}^$|@&~<>#]/;

/**
 * The core of one regular-expression alternative: the text every row it matches has to contain,
 * or nothing when this cannot tell.
 *
 * Deliberately a whitelist. The question "which metacharacters can make a fragment optional?" has
 * been answered wrongly three times — alternation, then quantifiers, then a character class, each
 * found one review round after the last — because splitting a pattern on its metacharacters reads
 * whatever sits between them as required, and regex syntax has many ways to say it is not:
 * `(AssumeRole)?`, `AssumeRole{0,2}` and `[AssumeRole]+` all name the artifact and match rows
 * without it. So rather than enumerate those, this accepts one shape and refuses the rest: a
 * literal core, optionally wrapped in anchors and `.*`-style wildcards, which is what the
 * generation contract asks for when it asks for a tight pattern derived from a concrete artifact.
 * A pattern doing anything else grounds nothing and keeps the non-executable placeholder.
 */
const requiredRegexpCore = (alternative: string): string[] => {
  const pattern = alternative.replace(REGEXP_SURROUND, '');
  let core = '';
  for (let at = 0; at < pattern.length; at += 1) {
    const character = pattern[at];
    if (character === '\\') {
      // An escaped punctuation character is that character: `evil\.example\.com` is a domain from
      // the report, not a pattern over it. Escaping a letter or digit makes a character class or a
      // backreference instead, which is regex syntax deciding what matches.
      const escaped = pattern[at + 1];
      if (!escaped || /[A-Za-z0-9]/.test(escaped)) return [];
      core += escaped;
      at += 1;
      continue;
    }
    if (REGEXP_METACHARACTER.test(character)) return [];
    core += character;
  }
  return core.length > 0 ? [core] : [];
};

/**
 * What a literal has to match for the operator reading it to be grounded, expressed as a list
 * of alternatives each of which needs one grounded candidate.
 *
 * A `LIKE`/`RLIKE` pattern is a report artifact plus metacharacters the report does not contain,
 * so comparing the pattern whole rejects a query that does search for the artifact — and a tight
 * pattern derived from an artifact is a shape the generation contract explicitly asks for.
 * Recognising the artifact inside the pattern is what lets such a query through.
 *
 * Two places a candidate is *optional* rather than required, and each gets the `OR` rule because
 * each is the `OR` problem written inside a string:
 *
 * - a regular expression's alternation, so `|` splits the pattern into alternatives that must
 *   each be grounded;
 * - a full-text match's terms, which are ORed by default, so each term has to be grounded. A term
 *   too short for this gate to judge is not excused from that: it is still a term Elasticsearch
 *   matches on, so `MATCH(message, "AssumeRole up")` returns documents holding only `up`, and
 *   judging the predicate on the one term that can be read counted those as the report's evidence.
 *   Every term is required and `MIN_GROUNDING_LENGTH` decides whether it can be met, which costs
 *   a match on short tokens alone — `MATCH(process.command_line, "net use")` keeps the
 *   placeholder — and costs nothing that can be verified.
 *
 * `match` and `:` split their literal on whitespace here and compare each piece whole, but
 * Elasticsearch's own analyzer also splits on punctuation, and `MATCH` ORs whatever it produces.
 * `MATCH(message, "escalated-role")` is one term above and verified as a report artifact once —
 * but the query that actually runs matches any document holding the analyzed `escalated` **or**
 * `role`, so a document containing only `role` comes back as a hit this gate had already approved
 * as `escalated-role`. Whether a given field's mapping would really split it is not something this
 * gate can see, so there is no correct simulation of the analyzer to fall back on — only a choice
 * about which direction to be wrong in. The choice here: a term has to be ASCII letters, digits
 * and underscore throughout, no longer than `MAX_SINGLE_TOKEN_LENGTH` (unambiguously one token
 * under the standard tokenizer) to ground at all; anything else — hyphenated, dotted,
 * multi-word-as-one-literal, a non-ASCII script the tokenizer would segment differently (CJK text
 * has no space-delimited words, so the standard tokenizer emits one token per ideograph), or an
 * ASCII run long enough that the tokenizer's own length limit would split it anyway — keeps the
 * placeholder regardless of whether the report contains it. `MATCH_PHRASE` is exempt, because its
 * terms are conjunctive
 * and ordered rather than independent OR alternatives: a hyphenated or multi-word phrase still has
 * to appear together, in order, so it stays grounded by the whitespace-split rule above with no
 * extra check, and is the shape to steer generation at when a value cannot stand as one token.
 *
 * `LIKE` needs neither the alternation rule nor `RLIKE`'s whitelist: its only wildcards are `*`
 * for any sequence and `?` for exactly one character, so every fragment between them is text the
 * matching rows contain.
 */
const groundingRequirements = (operator: string, literal: string): string[][] => {
  if (operator === 'like') {
    return [[literal, ...literal.split(LIKE_WILDCARDS)]];
  }
  if (operator === 'rlike') {
    return literal.split('|').map(requiredRegexpCore);
  }
  if (FULL_TEXT_FUNCTIONS.has(operator)) {
    const terms = literal.split(/\s+/).filter((term) => term.length > 0);
    // A literal with no term asks for nothing, and an empty requirement list is satisfied by
    // everything, so it has to fail here rather than pass vacuously.
    if (terms.length === 0) {
      return [[]];
    }
    if (operator === 'match_phrase') {
      return terms.map((term) => [term]);
    }
    // `match` and `:` OR their terms — see the comment above this function for why a term this
    // gate cannot confirm is a single token refuses rather than grounds as one.
    return terms.map((term) => (SINGLE_TOKEN.test(term) ? [term] : []));
  }
  return [[literal]];
};

const LIKE_WILDCARD_CHARACTER = /[*?]/;
const REGEXP_LEADING_WILDCARD = /^\^?(?:\.[*+?])+/;
const REGEXP_TRAILING_WILDCARD = /(?:\.[*+?])+\$?$/;

/** A character that can continue a hostname or address, so it never ends an indicator. */
const INDICATOR_CHARACTER = /[\p{L}\p{N}_.-]/u;
/** A bare hostname with a letter in it: emails, URLs, paths and hashes are not domains and have no subdomains. */
const HOSTNAME_INDICATOR = /^(?=.*\p{L})[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;

/**
 * Whether `text` holds `ioc` fenced in by characters that cannot continue it, or by its own edges.
 * A `.` or `-` beside it is no fence (`evil-example.org.attacker.test` is another host), except a
 * leading `.` before a domain, which is a subdomain of the indicator. With `patternText`, a
 * wildcard beside it is no fence either (`1.2.3.4*` also matches `1.2.3.40`).
 */
const holdsFencedIoc = (
  text: string,
  ioc: string,
  open: { leading: boolean; trailing: boolean },
  patternText = true
): boolean => {
  const isDomain = HOSTNAME_INDICATOR.test(ioc);
  const fences = (char: string, leadingSide: boolean): boolean =>
    !(patternText && LIKE_WILDCARD_CHARACTER.test(char)) &&
    (!INDICATOR_CHARACTER.test(char) || (leadingSide && isDomain && char === '.'));
  for (let at = text.indexOf(ioc); at !== -1; at = text.indexOf(ioc, at + 1)) {
    const end = at + ioc.length;
    const before = at === 0 ? undefined : text[at - 1];
    const after = end === text.length ? undefined : text[end];
    const fencedBefore = before === undefined ? !open.leading : fences(before, true);
    const fencedAfter = after === undefined ? !open.trailing : fences(after, false);
    if (fencedBefore && fencedAfter) return true;
  }
  return false;
};

/** Whether a `LIKE` / `RLIKE` literal hunts a whole indicator; every regex alternative has to, since any one returns rows. */
const patternHoldsWholeIoc = (
  operator: string,
  literal: string,
  iocs: ReadonlySet<string>,
  excluded: ReadonlySet<string>
): boolean => {
  const eligible = [...iocs].filter(
    (ioc) => ioc.length >= MIN_GROUNDING_LENGTH && !excluded.has(ioc)
  );
  if (operator === 'like') {
    return eligible.some((ioc) =>
      holdsFencedIoc(literal, ioc, { leading: false, trailing: false })
    );
  }
  return literal.split('|').every((alternative) => {
    const [core] = requiredRegexpCore(alternative);
    if (core === undefined) return false;
    const open = {
      leading: REGEXP_LEADING_WILDCARD.test(alternative),
      trailing: REGEXP_TRAILING_WILDCARD.test(alternative),
    };
    return eligible.some((ioc) => holdsFencedIoc(core, ioc, open));
  });
};

/**
 * A literal as Elasticsearch will receive it. A string literal carries both its source text and
 * its unescaped value, and only the second is what gets matched: the escapes an ES|QL string needs
 * to express `\.` are not part of the value, and reading the source text makes a literal dot in a
 * domain look like a wildcard.
 */
const valueOf = (literal: ESQLLiteral): string =>
  stripFraming(String('valueUnquoted' in literal ? literal.valueUnquoted : literal.value));

const literalsOf = (args: ESQLAstNode[]): string[] =>
  args.flatMap((arg) =>
    !Array.isArray(arg) && 'type' in arg && arg.type === 'literal' ? [valueOf(arg)] : []
  );

const listValuesOf = (args: ESQLAstNode[]): string[] | undefined => {
  const list = args.find((arg) => !Array.isArray(arg) && 'type' in arg && arg.type === 'list') as
    | ESQLList
    | undefined;
  if (!list) return undefined;
  const literals = literalsOf(list.values);
  // A list holding anything other than literals — a column, a function — has a member this
  // cannot ground, which under `IN`'s alternative semantics is enough to widen the result.
  return literals.length === list.values.length ? literals : [];
};

/**
 * `text` with every term occurrence of a rejected value blanked, so no fragment of one can ground
 * a pattern. Longer values are blanked first so a shorter rejected term inside a longer one
 * cannot split it before it is matched. Blanks keep the length so offsets stay aligned.
 */
const withoutRejectedMentions = (text: string, rejected: ReadonlySet<string>): string => {
  let scrubbed = text;
  const ordered = [...rejected].sort((a, b) => b.length - a.length);
  for (const value of ordered) {
    for (let at = scrubbed.indexOf(value); at !== -1; at = scrubbed.indexOf(value, at + 1)) {
      const end = at + value.length;
      const before = scrubbed[at - 1] ?? ' ';
      const after = scrubbed[end] ?? ' ';
      if (WORD_CHARACTER.test(before) || WORD_CHARACTER.test(after)) continue;
      scrubbed = `${scrubbed.slice(0, at)}${' '.repeat(value.length)}${scrubbed.slice(end)}`;
    }
  }
  return scrubbed;
};

/**
 * Whether `value` is a substring of an eligible IOC that carries at least
 * `MIN_GROUNDING_LENGTH` characters from the non-rejected part of that IOC.
 *
 * When a shared-platform root (`github.com`) is rejected while a specific URL under it
 * (`https://github.com/attacker/stage2`) is eligible, a pattern like
 * `LIKE "*github.com/attacker/stage2*"` hunts the eligible URL, whereas
 * `LIKE "*https://github.com/*"` or `LIKE "*github.co*"` hunts only the rejected root.
 * Blanking rejected terms out of both the eligible IOC and the candidate requires the
 * candidate to include a distinguishing segment of the eligible IOC outside the rejected root.
 *
 * `eligible` maps each eligible IOC to its already-scrubbed form, computed once per gate call
 * rather than per candidate.
 */
type ScrubbedEligibleIocs = ReadonlyMap<string, string>;

const scrubEligibleIocs = (
  eligible: Iterable<string>,
  rejected: ReadonlySet<string>
): ScrubbedEligibleIocs =>
  new Map(
    Array.from(eligible, (ioc) => [
      ioc,
      rejected.size > 0 ? withoutRejectedMentions(ioc, rejected) : ioc,
    ])
  );

const isSpecificToEligibleIoc = (
  value: string,
  rejected: ReadonlySet<string>,
  eligible: ScrubbedEligibleIocs
): boolean => {
  const scrubbedValue = withoutRejectedMentions(value, rejected);
  const hasMeaningfulPart = scrubbedValue
    .replace(/^\s*https?:\/\//, '')
    .split(/\s+/)
    .some(
      (part) =>
        part.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, '').length >= MIN_GROUNDING_LENGTH
    );
  if (!hasMeaningfulPart) return false;
  for (const [ioc, scrubbedIoc] of eligible) {
    if (ioc.includes(value) && scrubbedIoc.includes(scrubbedValue)) {
      return true;
    }
  }
  return false;
};

interface GroundingRules {
  /** Whether a literal read by this operator is a value drawn from the report. */
  grounds: (operator: string, literal: string) => boolean;
  /** Columns the query populated itself, so far in this pipeline. */
  constantColumns: ReadonlySet<string>;
}

/**
 * Whether a predicate constrains the rows it returns to a value drawn from the report.
 *
 * Presence of a report value is not enough, because a predicate decides which rows come
 * back: under `!=` or `NOT` the report's artifact selects everything except the evidence,
 * and in one branch of an `OR` it selects the evidence *plus* whatever the other branches
 * admit. So `AND` needs one grounded branch, `OR` needs all of them, and a negation grounds
 * nothing regardless of what it carries.
 */
const isPositivelyGrounded = (
  node: ESQLAstNode | ESQLAstNode[],
  rules: GroundingRules
): boolean => {
  if (Array.isArray(node)) {
    return node.some((child) => isPositivelyGrounded(child, rules));
  }
  const fn = asFunction(node);
  // A bare column, literal or list constrains nothing by itself.
  if (!fn) return false;

  const operator = fn.name.toLowerCase();
  if (operator === 'and') return fn.args.some((arg) => isPositivelyGrounded(arg, rules));
  if (operator === 'or') return fn.args.every((arg) => isPositivelyGrounded(arg, rules));
  if (NEGATING_OPERATORS.has(operator) || QUERY_STRING_FUNCTIONS.has(operator)) return false;
  if (!POSITIVE_MATCH_OPERATORS.has(operator) && !FULL_TEXT_FUNCTIONS.has(operator)) {
    // Range comparisons and everything else: a report value under `>` is a threshold, not a
    // search for the artifact.
    return false;
  }
  if (!readsTheDocument(fn, rules.constantColumns)) return false;

  const { grounds } = rules;
  const listValues = listValuesOf(fn.args);
  if (listValues) {
    // `IN (…)` is a set of alternatives, so it widens exactly as `OR` does: one ungrounded
    // value brings back rows the report never mentioned.
    return listValues.length > 0 && listValues.every((value) => grounds(operator, value));
  }
  return literalsOf(fn.args).some((literal) => grounds(operator, literal));
};

/**
 * Whether the rows a pipeline hands back are constrained by the report.
 *
 * The `WHERE`s of a linear pipeline compose with `AND`, so one grounded predicate anywhere in it
 * constrains every row that reaches the end. `FORK` is the exception: it unions the rows of its
 * branches, so a branch that filters on nothing of the report's contributes rows no report value
 * selected, and Tier 2 reads them as corroboration alongside the grounded ones. A fork grounds
 * the query only when every branch grounds itself — the rule the alternatives of an `OR` already
 * follow, applied to alternatives written as branches.
 */
const isPipelineGrounded = (
  query: ESQLAstQueryExpression,
  grounds: GroundingRules['grounds'],
  inheritedConstants: ReadonlySet<string> = new Set()
): boolean => {
  const { predicates, forks } = collectPipelineFilters(query);
  const constantColumns = collectConstantColumns(query, inheritedConstants);
  // A predicate outside the fork applies to the union, so it grounds the branches too.
  if (predicates.some((predicate) => isPositivelyGrounded(predicate, { grounds, constantColumns })))
    return true;
  return forks.some(
    (branches) =>
      branches.length > 0 &&
      branches.every((branch) => isPipelineGrounded(branch, grounds, constantColumns))
  );
};

/**
 * A generated query must search for at least one value drawn from the report, so a hit means
 * the environment matched *the report* rather than merely that a required index has rows.
 *
 * Two things have to hold, and each of them was a way through this gate on its own. The value
 * has to sit in a predicate that filters rows, because a value the query merely mentions is
 * not a value it searched for: `FROM logs-aws.* | EVAL label = "AssumeRole" | LIMIT 1` puts the
 * report's artifact in the query text while restricting nothing, and returns the first
 * arbitrary row of a required index. And the predicate has to constrain rows *to* that value
 * rather than away from it: `WHERE event.action != "AssumeRole"` filters on the report's
 * artifact to return everything that is not the report's evidence.
 *
 * A literal grounds the query when it equals an extracted IOC or stands as a term of its own in
 * the report text — or, for a pattern operator, when a required fragment of it does, since the
 * wildcards in `LIKE "*AssumeRole*"` are not in the report and the generation contract asks for
 * exactly that shape. A query written in another language (`QSTR`, `KQL`) grounds nothing at all:
 * its own syntax can widen the result in ways reading it as text cannot see.
 *
 * Where the predicate sits decides how much it has to carry. One grounded `WHERE` grounds a linear
 * pipeline, because its filters compose with `AND`; a `FORK` unions rows instead, so every branch
 * of one has to ground itself. And the comparison has to read the document it decides on: a column
 * the query filled with a constant, or no column at all, matches every row while reading as a hunt
 * for the value it carries.
 *
 * Values intel review adjudicated out (`excludedIocValues`) may narrow a query but never ground
 * it. Their mentions are blanked out of the report text before the check, so a predicate on one
 * is ungrounded on its own (and so is a wildcard fragment of one), while beside a predicate the
 * report does support it only narrows the rows: a `reference` IMDS address can scope a hunt for a
 * grounded cloud-metadata request without being the thing hunted. A value still in `iocValues`
 * wins, and an eligible IOC that embeds a rejected value (an approved URL under a rejected
 * shared-platform root) still grounds on its distinguishing part.
 *
 * It remains a value test rather than a semantic one: it establishes that the report constrains
 * the rows, not that the constraint is tight. A tautology disjoined onto a grounded comparison is
 * caught as an ungrounded `OR` branch, but a predicate that is grounded and still matches most of
 * the index is not something this can see.
 */
export const assertEsqlGroundedInReport = (
  query: string,
  {
    reportText,
    iocValues,
    excludedIocValues,
  }: { reportText: string; iocValues: string[]; excludedIocValues?: string[] },
  { wholeIocsOnly = false }: { wholeIocsOnly?: boolean } = {}
): EsqlGroundedResult => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) {
    return { ok: false, reason: 'query failed to parse' };
  }

  const predicates = allFilterPredicates(root);
  if (predicates.length === 0) {
    return {
      ok: false,
      reason: 'query has no filtering predicate, so any row in scope would answer it',
    };
  }

  // Index patterns surface as `source` nodes, so a literal equal to one of them is the query
  // naming its own scope rather than the report.
  const sources = new Set<string>();
  Walker.walk(root, { visitSource: ({ name }) => sources.add(normalize(name)) });

  const groundingIocs = new Set(iocValues.map(normalize).filter((value) => value.length > 0));
  // Adjudicated-out values must not ground a query even when they appear in report text. A value
  // still listed in `iocValues` wins (eligible to hunt), so it is removed from the denylist.
  const excludedSet = new Set(
    (excludedIocValues ?? [])
      .map(normalize)
      .filter((value) => value.length >= MIN_GROUNDING_LENGTH && !groundingIocs.has(value))
  );
  const scrubbedEligible = scrubEligibleIocs(groundingIocs, excludedSet);

  // A rejected value may narrow a query but never ground it. Its mentions are blanked out of the
  // text literals are checked against, so `WHERE source.ip == "169.254.169.254"` on its own, or
  // `LIKE "169.254.169*"` on nothing but that mention, is ungrounded, while the same predicate
  // beside one the report does support only narrows the rows. A fragment the report also uses on
  // its own (`kubernetes` as a word, not only inside a rejected `kubernetes.io`) still grounds.
  const rawHaystack = normalize(reportText);
  const haystack =
    excludedSet.size > 0 ? withoutRejectedMentions(rawHaystack, excludedSet) : rawHaystack;

  const qualifiesIn =
    (text: string, scrubbed: boolean) =>
    (candidate: string, standalone: boolean): boolean => {
      const value = normalize(candidate);
      if (value.length < MIN_GROUNDING_LENGTH || sources.has(value)) {
        return false;
      }
      if (groundingIocs.has(value)) {
        return true;
      }
      if (wholeIocsOnly) {
        return [...groundingIocs].some((ioc) =>
          holdsFencedIoc(value, ioc, { leading: false, trailing: false }, false)
        );
      }
      // Blanking only term occurrences leaves a rejected value readable inside a longer token
      // (`192.0.2.3` inside an eligible `192.0.2.30`), so the exact value is refused outright
      // here rather than looked up: it may narrow a query, never ground one.
      if (scrubbed && excludedSet.has(value)) {
        return false;
      }
      if (!standalone && isSpecificToEligibleIoc(value, excludedSet, scrubbedEligible)) {
        return true;
      }
      return standalone
        ? appearsAsTerm(text, value)
        : text.includes(value) ||
            (!scrubbed && [...groundingIocs].some((ioc) => ioc.includes(value)));
    };

  const groundsIn =
    (text: string, scrubbed: boolean) =>
    (operator: string, literal: string): boolean => {
      const standalone = !PATTERN_OPERATORS.has(operator);
      const qualifies = qualifiesIn(text, scrubbed);
      if (wholeIocsOnly && PATTERN_OPERATORS.has(operator)) {
        return patternHoldsWholeIoc(operator, normalize(literal), groundingIocs, excludedSet);
      }
      // Read word by word, `curl <url>` would fail on `curl`.
      const requirements =
        wholeIocsOnly && operator === 'match_phrase'
          ? [[literal]]
          : groundingRequirements(operator, literal);
      return requirements.every((alternatives) =>
        alternatives.some((candidate) => qualifies(candidate, standalone))
      );
    };

  const grounds = groundsIn(haystack, true);

  if (isPipelineGrounded(root, grounds)) {
    return { ok: true };
  }

  // Grounded only while the rejected mentions were still in the text: the query hunts a rejected
  // value, or a fragment of one. Name it so the retry instruction can say which.
  if (excludedSet.size > 0 && isPipelineGrounded(root, groundsIn(rawHaystack, false))) {
    const qualifiesRaw = qualifiesIn(rawHaystack, false);
    const qualifiesScrubbed = qualifiesIn(haystack, true);
    let fragment: string | undefined;
    Walker.walk(root, {
      visitLiteral: (literal) => {
        if (fragment !== undefined) return;
        const text = valueOf(literal);
        const found = [
          ...groundingRequirements('like', text).flat(),
          ...groundingRequirements('rlike', text).flat(),
        ].find(
          (candidate) => qualifiesRaw(candidate, false) && !qualifiesScrubbed(candidate, false)
        );
        if (found !== undefined) fragment = normalize(found);
      },
    });
    const carried =
      fragment === undefined
        ? undefined
        : [...excludedSet].find(
            (rejected) => rejected === fragment || appearsAsTerm(fragment as string, rejected)
          );
    return {
      ok: false,
      reason:
        carried !== undefined
          ? `query filters on a value intel review rejected (${carried})`
          : `query filters on a fragment of a value intel review rejected${
              fragment !== undefined ? ` (${fragment})` : ''
            }`,
    };
  }

  // Deliberately permissive — it only chooses the wording of a rejection, never accepts one — so
  // every literal is read under the loosest rule there is, `LIKE`, which keeps each fragment a
  // wildcard leaves behind and asks no more of it than that the report contain it.
  const mentioned = predicates.some((predicate) => {
    let carries = false;
    Walker.walk(predicate, {
      visitLiteral: (literal) => {
        if (grounds('like', valueOf(literal))) carries = true;
      },
    });
    return carries;
  });

  return {
    ok: false,
    reason: mentioned
      ? 'query carries a report value but no predicate searches the document for it (negated, compared against a value the query supplied itself, or one alternative among ungrounded branches)'
      : 'query filters on no value drawn from the report (no matching IOC or report literal in a filtering predicate)',
  };
};

/** Whether a query's row filters hold it to an extracted IOC. Stricter than grounding: a piece of one (`*update*`) is not enough. */
export const esqlHuntsExtractedIoc = (
  query: string,
  iocs: { iocValues: string[]; excludedIocValues?: string[] }
): boolean =>
  assertEsqlGroundedInReport(query, { reportText: '', ...iocs }, { wholeIocsOnly: true }).ok;

/** A filter clause the mapper can match retained row values against (read-side only). */
export interface HuntFilterClause {
  column: string;
  operator: '==' | 'in' | 'like';
  literals: string[];
}

const columnArgOf = (fn: ESQLFunction): string | undefined => {
  for (const arg of fn.args) {
    if (Array.isArray(arg)) {
      for (const nested of arg) {
        const name = columnNameOf(nested);
        if (name) return name;
      }
      continue;
    }
    const name = columnNameOf(arg);
    if (name) return name;
  }
  return undefined;
};

const collectFilterClauses = (node: ESQLAstNode | ESQLAstNode[], out: HuntFilterClause[]): void => {
  if (Array.isArray(node)) {
    for (const child of node) collectFilterClauses(child, out);
    return;
  }
  const fn = asFunction(node);
  if (!fn) return;
  const operator = fn.name.toLowerCase();
  if (operator === 'and' || operator === 'or') {
    for (const arg of fn.args) collectFilterClauses(arg, out);
    return;
  }
  // rlike / match / : intentionally yield no literals; attribution cannot compare them to a value.
  if (operator === '==' || operator === 'like') {
    const column = columnArgOf(fn);
    const literals = literalsOf(fn.args);
    if (column && literals.length > 0) {
      out.push({ column, operator, literals });
    }
    return;
  }
  if (operator === 'in') {
    const column = columnArgOf(fn);
    const literals = listValuesOf(fn.args);
    if (column && literals && literals.length > 0) {
      out.push({ column, operator: 'in', literals });
    }
  }
};

/**
 * Flatten filter predicates into comparable clauses for hit attribution. Does not rewrite the
 * query. Nested AND/OR are expanded; each `==` / `IN` / `LIKE` leaf becomes one clause.
 */
export const clausesOf = (query: string): HuntFilterClause[] => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) return [];
  const out: HuntFilterClause[] = [];
  for (const predicate of allFilterPredicates(root)) {
    collectFilterClauses(predicate, out);
  }
  return out;
};

/** Commands that add columns this does not read the names of, so any column may be theirs. */
const OPAQUE_COLUMN_COMMANDS: ReadonlySet<string> = new Set([
  'grok',
  'dissect',
  'enrich',
  'join',
  'lookup join',
  'completion',
  'fork',
  'change_point',
  'rerank',
  'mmr',
  'fuse',
]);

/**
 * The columns a query assigns (`EVAL`, `STATS`, `RENAME` target) instead of reading from the
 * document. `undefined` when the query cannot be read, meaning any column may be rewritten.
 */
export const rewrittenColumns = (query: string): ReadonlySet<string> | undefined => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) return undefined;
  const rewritten = new Set<string>();
  let opaque = false;
  Walker.walk(root, {
    visitCommand: (command) => {
      const name = command.name.toLowerCase();
      if (OPAQUE_COLUMN_COMMANDS.has(name)) {
        opaque = true;
        return;
      }
      if (name === 'rename') {
        for (const arg of command.args) {
          const assignment = asFunction(arg);
          if (!assignment || assignment.args.length < 2) continue;
          // `RENAME old AS new` names the new column last, `RENAME new = old` names it first.
          const target = columnNameOf(
            assignment.name === '='
              ? assignment.args[0]
              : assignment.args[assignment.args.length - 1]
          );
          if (target) rewritten.add(target);
        }
        return;
      }
      if (
        name === 'eval' ||
        name === 'stats' ||
        name === 'inline stats' ||
        name === 'inlinestats'
      ) {
        Walker.walk(command, {
          visitFunction: (fn) => {
            if (fn.name !== '=' || fn.args.length < 2) return;
            const target = columnNameOf(fn.args[0]);
            if (target) rewritten.add(target);
          },
        });
      }
    },
  });
  return opaque ? undefined : rewritten;
};
