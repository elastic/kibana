/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * POC: builds Kibana's KueryNode AST from Elasticsearch's KQL grammar (KqlBase.g4, generated into ./antlr).
 * Text extraction and unescaping mirror org.elasticsearch.xpack.kql.parser.ParserUtils so values come out the
 * same as in the ES `kql` query and ES|QL `KQL()`.
 */

import type { ParseTree, Token } from 'antlr4';
import { CharStreams, CommonTokenStream, ParserRuleContext, TerminalNode } from 'antlr4';
import KqlBaseLexer from './antlr/kql_base_lexer';
import type {
  BooleanFieldQueryValueContext,
  FieldNameContext,
  FieldQueryValueContext,
  NestedSubQueryContext,
  QueryContext,
} from './antlr/kql_base_parser';
import KqlBaseParser, {
  BooleanNestedQueryContext,
  BooleanQueryContext,
  DefaultNestedQueryContext,
  DefaultQueryContext,
  ExistsQueryContext,
  FieldLessQueryContext,
  FieldQueryContext,
  MatchAllQueryContext,
  NestedParenthesizedQueryContext,
  NestedQueryContext,
  NotQueryContext,
  ParenthesizedQueryContext,
  RangeQueryContext,
} from './antlr/kql_base_parser';
import { nodeTypes } from '../node_types';
import { KQL_WILDCARD_SYMBOL } from '../node_types/wildcard';
import type { KueryNode } from '../types';
import { KqlAntlrSyntaxError } from './antlr_syntax_error';
import { ThrowingErrorListener } from './antlr_error_listener';

export interface AntlrKqlParseOptions {
  allowLeadingWildcards?: boolean;
}

type FieldValueBuilder = (field: KueryNode) => KueryNode;
type BoolOperator = 'and' | 'or';

const ESCAPE_CHAR = '\\';
const UNQUOTED_ESCAPABLE_CHARS = new Set([' ', '(', ')', ':', '<', '>', '{', '}']);
const KEYWORD_PATTERN = /^(and|or|not)/i;

const decodeUnicode = (text: string, index: number): string =>
  String.fromCharCode(parseInt(text.slice(index, index + 4), 16));

const unescapeQuoted = (raw: string): string => {
  const text = raw.slice(1, -1);
  let result = '';
  for (let i = 0; i < text.length;) {
    const current = text[i++];
    if (current !== ESCAPE_CHAR || i >= text.length) {
      result += current;
      continue;
    }
    const next = text[i++];
    if (next === 't') result += '\t';
    else if (next === 'n') result += '\n';
    else if (next === 'r') result += '\r';
    else if (next === 'u') {
      result += decodeUnicode(text, i);
      i += 4;
    } else if (next === '"' || next === ESCAPE_CHAR) result += next;
    else result += ESCAPE_CHAR + next;
  }
  return result;
};

/** Unescapes an UNQUOTED_LITERAL token; unescaped `*` become KQL_WILDCARD_SYMBOL. */
const unescapeUnquoted = (text: string): string => {
  let result = '';
  for (let i = 0; i < text.length;) {
    const current = text[i++];
    if (current === '*') {
      result += KQL_WILDCARD_SYMBOL;
      continue;
    }
    if (current !== ESCAPE_CHAR || i >= text.length) {
      result += current;
      continue;
    }
    // Like ES, escaped keywords are checked before escape sequences, so `\not` is "not" and not "\n" + "ot".
    const keyword = i + 1 < text.length ? KEYWORD_PATTERN.exec(text.slice(i)) : null;
    if (keyword) {
      result += keyword[0];
      i += keyword[0].length;
      continue;
    }
    const next = text[i++];
    if (next === 't') result += '\t';
    else if (next === 'n') result += '\n';
    else if (next === 'r') result += '\r';
    else if (next === 'u') {
      result += decodeUnicode(text, i);
      i += 4;
    } else if (next === '"' || next === ESCAPE_CHAR || next === '*') result += next;
    else if (UNQUOTED_ESCAPABLE_CHARS.has(next)) result += next;
    else result += ESCAPE_CHAR + next;
  }
  return result;
};

const collectTerminals = (tree: ParseTree): TerminalNode[] => {
  if (tree instanceof TerminalNode) return [tree];
  if (tree instanceof ParserRuleContext) {
    return (tree.children ?? []).flatMap((child) => collectTerminals(child));
  }
  return [];
};

const terminalText = ({ symbol }: TerminalNode): string => {
  if (symbol.type === KqlBaseParser.QUOTED_STRING) return unescapeQuoted(symbol.text);
  if (symbol.type === KqlBaseParser.UNQUOTED_LITERAL) return unescapeUnquoted(symbol.text);
  if (symbol.type === KqlBaseParser.WILDCARD) return KQL_WILDCARD_SYMBOL;
  return symbol.text;
};

const buildValueNode = (
  tree: ParseTree,
  {
    checkLeadingWildcard,
    allowLeadingWildcards,
  }: { checkLeadingWildcard: boolean; allowLeadingWildcards: boolean }
): KueryNode => {
  const terminals = collectTerminals(tree);
  const [first] = terminals;
  if (terminals.length === 1 && first.symbol.type === KqlBaseParser.QUOTED_STRING) {
    return nodeTypes.literal.buildNode(unescapeQuoted(first.symbol.text), true);
  }

  // Like ES, the tokens of a multi-word value are joined with a single space.
  const sequence = terminals.map(terminalText).join(' ');
  if (sequence.includes(KQL_WILDCARD_SYMBOL)) {
    const wildcard = nodeTypes.wildcard.buildNode(sequence);
    if (
      checkLeadingWildcard &&
      !allowLeadingWildcards &&
      nodeTypes.wildcard.hasLeadingWildcard(wildcard)
    ) {
      throw new KqlAntlrSyntaxError(
        'Leading wildcards are disabled. See query:allowLeadingWildcards in Advanced Settings.',
        '',
        {
          start: {
            offset: first.symbol.start,
            line: first.symbol.line,
            column: first.symbol.column + 1,
          },
        }
      );
    }
    return wildcard;
  }
  if (sequence === 'null') return nodeTypes.literal.buildNode(null);
  if (sequence === 'true') return nodeTypes.literal.buildNode(true);
  if (sequence === 'false') return nodeTypes.literal.buildNode(false);
  return nodeTypes.literal.buildNode(sequence);
};

const buildBoolNode = (operator: BoolOperator, nodes: KueryNode[]): KueryNode =>
  nodeTypes.function.buildNodeWithArgumentNodes(operator, nodes);

const operatorOf = (token: Token): BoolOperator =>
  token.type === KqlBaseParser.AND ? 'and' : 'or';

class KueryAstBuilder {
  constructor(private readonly allowLeadingWildcards: boolean) {}

  public query(ctx: QueryContext): KueryNode {
    if (ctx instanceof BooleanQueryContext) {
      const operator = operatorOf(ctx._operator);
      // Flatten right-associative chains of the same operator, like ES's KqlAstBuilder does.
      const clauses = ctx
        .query_list()
        .flatMap((clause) =>
          clause instanceof BooleanQueryContext && operatorOf(clause._operator) === operator
            ? this.flattenedArguments(this.query(clause))
            : [this.query(clause)]
        );
      return buildBoolNode(operator, clauses);
    }
    if (ctx instanceof DefaultQueryContext) {
      return this.simpleQuery(ctx.simpleQuery().getChild(0));
    }
    throw new Error(`Unexpected KQL query context: ${ctx.constructor.name}`);
  }

  private nestedSubQuery(ctx: NestedSubQueryContext): KueryNode {
    if (ctx instanceof BooleanNestedQueryContext) {
      const operator = operatorOf(ctx._operator);
      const clauses = ctx
        .nestedSubQuery_list()
        .flatMap((clause) =>
          clause instanceof BooleanNestedQueryContext && operatorOf(clause._operator) === operator
            ? this.flattenedArguments(this.nestedSubQuery(clause))
            : [this.nestedSubQuery(clause)]
        );
      return buildBoolNode(operator, clauses);
    }
    if (ctx instanceof DefaultNestedQueryContext) {
      return this.simpleQuery(ctx.nestedSimpleSubQuery().getChild(0));
    }
    throw new Error(`Unexpected KQL nested query context: ${ctx.constructor.name}`);
  }

  private flattenedArguments(node: KueryNode): KueryNode[] {
    return node.arguments as KueryNode[];
  }

  private simpleQuery(ctx: ParseTree): KueryNode {
    if (ctx instanceof NotQueryContext) {
      return nodeTypes.function.buildNodeWithArgumentNodes('not', [
        this.simpleQuery(ctx.simpleQuery().getChild(0)),
      ]);
    }
    if (ctx instanceof ParenthesizedQueryContext) {
      return this.query(ctx.query());
    }
    if (ctx instanceof NestedParenthesizedQueryContext) {
      return this.nestedSubQuery(ctx.nestedSubQuery());
    }
    if (ctx instanceof NestedQueryContext) {
      return nodeTypes.function.buildNodeWithArgumentNodes('nested', [
        this.fieldName(ctx.fieldName()),
        this.nestedSubQuery(ctx.nestedSubQuery()),
      ]);
    }
    if (ctx instanceof MatchAllQueryContext) {
      const field = ctx.COLON()
        ? nodeTypes.wildcard.buildNode(KQL_WILDCARD_SYMBOL)
        : nodeTypes.literal.buildNode(null);
      return nodeTypes.function.buildNodeWithArgumentNodes('is', [
        field,
        nodeTypes.wildcard.buildNode(KQL_WILDCARD_SYMBOL),
      ]);
    }
    if (ctx instanceof ExistsQueryContext) {
      return nodeTypes.function.buildNodeWithArgumentNodes('is', [
        this.fieldName(ctx.fieldName()),
        nodeTypes.wildcard.buildNode(KQL_WILDCARD_SYMBOL),
      ]);
    }
    if (ctx instanceof RangeQueryContext) {
      const operators: Record<number, string> = {
        [KqlBaseParser.OP_LESS]: 'lt',
        [KqlBaseParser.OP_LESS_EQ]: 'lte',
        [KqlBaseParser.OP_MORE]: 'gt',
        [KqlBaseParser.OP_MORE_EQ]: 'gte',
      };
      return nodeTypes.function.buildNodeWithArgumentNodes('range', [
        this.fieldName(ctx.fieldName()),
        operators[ctx._operator.type],
        buildValueNode(ctx.rangeQueryValue(), {
          checkLeadingWildcard: false,
          allowLeadingWildcards: this.allowLeadingWildcards,
        }),
      ]);
    }
    if (ctx instanceof FieldQueryContext) {
      return this.fieldQueryValue(ctx.fieldQueryValue())(this.fieldName(ctx.fieldName()));
    }
    if (ctx instanceof FieldLessQueryContext) {
      return this.fieldQueryValue(ctx.fieldQueryValue())(nodeTypes.literal.buildNode(null));
    }
    throw new Error(`Unexpected KQL clause context: ${ctx.constructor.name}`);
  }

  private fieldName(ctx: FieldNameContext): KueryNode {
    return buildValueNode(ctx, {
      checkLeadingWildcard: false,
      allowLeadingWildcards: this.allowLeadingWildcards,
    });
  }

  private fieldQueryValue(ctx: FieldQueryValueContext): FieldValueBuilder {
    if (ctx._operator) {
      const negated = this.fieldQueryValue(ctx.fieldQueryValue());
      return (field) => nodeTypes.function.buildNodeWithArgumentNodes('not', [negated(field)]);
    }
    const booleanValue = ctx.booleanFieldQueryValue();
    if (booleanValue) {
      return this.booleanFieldQueryValue(booleanValue);
    }
    const value = buildValueNode(ctx.fieldQueryValueLiteral(), {
      checkLeadingWildcard: true,
      allowLeadingWildcards: this.allowLeadingWildcards,
    });
    return (field) => nodeTypes.function.buildNodeWithArgumentNodes('is', [field, value]);
  }

  private booleanFieldQueryValue(ctx: BooleanFieldQueryValueContext): FieldValueBuilder {
    if (ctx._operator) {
      const operator = operatorOf(ctx._operator);
      const builders = this.flattenedFieldValueBuilders(ctx, operator);
      return (field) =>
        buildBoolNode(
          operator,
          builders.map((build) => build(field))
        );
    }
    const nested = ctx.booleanFieldQueryValue();
    if (nested) {
      return this.booleanFieldQueryValue(nested);
    }
    return this.fieldQueryValue(ctx.fieldQueryValue());
  }

  private flattenedFieldValueBuilders(
    ctx: BooleanFieldQueryValueContext,
    operator: BoolOperator
  ): FieldValueBuilder[] {
    const left = ctx.booleanFieldQueryValue();
    const leftBuilders =
      left._operator && operatorOf(left._operator) === operator
        ? this.flattenedFieldValueBuilders(left, operator)
        : [this.booleanFieldQueryValue(left)];
    return [...leftBuilders, this.fieldQueryValue(ctx.fieldQueryValue())];
  }
}

/**
 * Parses a KQL expression with Elasticsearch's KQL grammar and returns Kibana's KQL AST.
 */
export const parseWithAntlr = (
  expression: string,
  { allowLeadingWildcards = true }: AntlrKqlParseOptions = {}
): KueryNode => {
  const lexer = new KqlBaseLexer(CharStreams.fromString(expression));
  lexer.removeErrorListeners();
  lexer.addErrorListener(new ThrowingErrorListener<number>(expression));

  const parser = new KqlBaseParser(new CommonTokenStream(lexer));
  parser.removeErrorListeners();
  parser.addErrorListener(new ThrowingErrorListener<Token>(expression));

  const tree = parser.topLevelQuery();
  const query = tree.query();
  if (!query) {
    return nodeTypes.function.buildNode('is', '*', '*');
  }
  return new KueryAstBuilder(allowLeadingWildcards).query(query);
};
