/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
// @ts-nocheck
// Generated from KqlBase.g4 by ANTLR 4.13.2
// noinspection ES6UnusedImports,JSUnusedGlobalSymbols,JSUnusedLocalSymbols

import {
	ATN,
	ATNDeserializer, DecisionState, DFA, FailedPredicateException,
	RecognitionException, NoViableAltException, BailErrorStrategy,
	Parser, ParserATNSimulator,
	RuleContext, ParserRuleContext, PredictionMode, PredictionContextCache,
	TerminalNode, RuleNode,
	Token, TokenStream,
	Interval, IntervalSet
} from 'antlr4';
import KqlBaseVisitor from "./kql_base_visitor";

// for running tests with parameters, TODO: discuss strategy for typed parameters in CI
// eslint-disable-next-line no-unused-vars
type int = number;


/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export default class KqlBaseParser extends Parser {
	public static readonly DEFAULT_SKIP = 1;
	public static readonly AND = 2;
	public static readonly OR = 3;
	public static readonly NOT = 4;
	public static readonly COLON = 5;
	public static readonly OP_LESS = 6;
	public static readonly OP_LESS_EQ = 7;
	public static readonly OP_MORE = 8;
	public static readonly OP_MORE_EQ = 9;
	public static readonly LEFT_PARENTHESIS = 10;
	public static readonly RIGHT_PARENTHESIS = 11;
	public static readonly LEFT_CURLY_BRACKET = 12;
	public static readonly RIGHT_CURLY_BRACKET = 13;
	public static readonly UNQUOTED_LITERAL = 14;
	public static readonly QUOTED_STRING = 15;
	public static readonly WILDCARD = 16;
	public static override readonly EOF = Token.EOF;
	public static readonly RULE_topLevelQuery = 0;
	public static readonly RULE_query = 1;
	public static readonly RULE_simpleQuery = 2;
	public static readonly RULE_notQuery = 3;
	public static readonly RULE_nestedQuery = 4;
	public static readonly RULE_nestedSubQuery = 5;
	public static readonly RULE_nestedSimpleSubQuery = 6;
	public static readonly RULE_nestedParenthesizedQuery = 7;
	public static readonly RULE_matchAllQuery = 8;
	public static readonly RULE_parenthesizedQuery = 9;
	public static readonly RULE_rangeQuery = 10;
	public static readonly RULE_rangeQueryValue = 11;
	public static readonly RULE_existsQuery = 12;
	public static readonly RULE_fieldQuery = 13;
	public static readonly RULE_fieldLessQuery = 14;
	public static readonly RULE_fieldQueryValue = 15;
	public static readonly RULE_fieldQueryValueLiteral = 16;
	public static readonly RULE_fieldQueryValueUnquotedLiteral = 17;
	public static readonly RULE_booleanFieldQueryValue = 18;
	public static readonly RULE_fieldName = 19;
	public static readonly literalNames: (string | null)[] = [ null, null, 
                                                            "'and'", "'or'", 
                                                            "'not'", "':'", 
                                                            "'<'", "'<='", 
                                                            "'>'", "'>='", 
                                                            "'('", "')'", 
                                                            "'{'", "'}'" ];
	public static readonly symbolicNames: (string | null)[] = [ null, "DEFAULT_SKIP", 
                                                             "AND", "OR", 
                                                             "NOT", "COLON", 
                                                             "OP_LESS", 
                                                             "OP_LESS_EQ", 
                                                             "OP_MORE", 
                                                             "OP_MORE_EQ", 
                                                             "LEFT_PARENTHESIS", 
                                                             "RIGHT_PARENTHESIS", 
                                                             "LEFT_CURLY_BRACKET", 
                                                             "RIGHT_CURLY_BRACKET", 
                                                             "UNQUOTED_LITERAL", 
                                                             "QUOTED_STRING", 
                                                             "WILDCARD" ];
	// tslint:disable:no-trailing-whitespace
	public static readonly ruleNames: string[] = [
		"topLevelQuery", "query", "simpleQuery", "notQuery", "nestedQuery", "nestedSubQuery", 
		"nestedSimpleSubQuery", "nestedParenthesizedQuery", "matchAllQuery", "parenthesizedQuery", 
		"rangeQuery", "rangeQueryValue", "existsQuery", "fieldQuery", "fieldLessQuery", 
		"fieldQueryValue", "fieldQueryValueLiteral", "fieldQueryValueUnquotedLiteral", 
		"booleanFieldQueryValue", "fieldName",
	];
	public get grammarFileName(): string { return "KqlBase.g4"; }
	public get literalNames(): (string | null)[] { return KqlBaseParser.literalNames; }
	public get symbolicNames(): (string | null)[] { return KqlBaseParser.symbolicNames; }
	public get ruleNames(): string[] { return KqlBaseParser.ruleNames; }
	public get serializedATN(): number[] { return KqlBaseParser._serializedATN; }

	protected createFailedPredicateException(predicate?: string, message?: string): FailedPredicateException {
		return new FailedPredicateException(this, predicate, message);
	}

	constructor(input: TokenStream) {
		super(input);
		this._interp = new ParserATNSimulator(this, KqlBaseParser._ATN, KqlBaseParser.DecisionsToDFA, new PredictionContextCache());
	}
	// @RuleVersion(0)
	public topLevelQuery(): TopLevelQueryContext {
		let localctx: TopLevelQueryContext = new TopLevelQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 0, KqlBaseParser.RULE_topLevelQuery);
		let _la: number;
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 41;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if ((((_la) & ~0x1F) === 0 && ((1 << _la) & 115740) !== 0)) {
				{
				this.state = 40;
				this.query(0);
				}
			}

			this.state = 43;
			this.match(KqlBaseParser.EOF);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}

	public query(): QueryContext;
	public query(_p: number): QueryContext;
	// @RuleVersion(0)
	public query(_p?: number): QueryContext {
		if (_p === undefined) {
			_p = 0;
		}

		let _parentctx: ParserRuleContext = this._ctx;
		let _parentState: number = this.state;
		let localctx: QueryContext = new QueryContext(this, this._ctx, _parentState);
		let _prevctx: QueryContext = localctx;
		let _startState: number = 2;
		this.enterRecursionRule(localctx, 2, KqlBaseParser.RULE_query, _p);
		let _la: number;
		try {
			let _alt: number;
			this.enterOuterAlt(localctx, 1);
			{
			{
			localctx = new DefaultQueryContext(this, localctx);
			this._ctx = localctx;
			_prevctx = localctx;

			this.state = 46;
			this.simpleQuery();
			}
			this._ctx.stop = this._input.LT(-1);
			this.state = 53;
			this._errHandler.sync(this);
			_alt = this._interp.adaptivePredict(this._input, 1, this._ctx);
			while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER) {
				if (_alt === 1) {
					if (this._parseListeners != null) {
						this.triggerExitRuleEvent();
					}
					_prevctx = localctx;
					{
					{
					localctx = new BooleanQueryContext(this, new QueryContext(this, _parentctx, _parentState));
					this.pushNewRecursionContext(localctx, _startState, KqlBaseParser.RULE_query);
					this.state = 48;
					if (!(this.precpred(this._ctx, 2))) {
						throw this.createFailedPredicateException("this.precpred(this._ctx, 2)");
					}
					this.state = 49;
					(localctx as BooleanQueryContext)._operator = this._input.LT(1);
					_la = this._input.LA(1);
					if(!(_la===2 || _la===3)) {
					    (localctx as BooleanQueryContext)._operator = this._errHandler.recoverInline(this);
					}
					else {
						this._errHandler.reportMatch(this);
					    this.consume();
					}
					this.state = 50;
					this.query(2);
					}
					}
				}
				this.state = 55;
				this._errHandler.sync(this);
				_alt = this._interp.adaptivePredict(this._input, 1, this._ctx);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.unrollRecursionContexts(_parentctx);
		}
		return localctx;
	}
	// @RuleVersion(0)
	public simpleQuery(): SimpleQueryContext {
		let localctx: SimpleQueryContext = new SimpleQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 4, KqlBaseParser.RULE_simpleQuery);
		try {
			this.state = 64;
			this._errHandler.sync(this);
			switch ( this._interp.adaptivePredict(this._input, 2, this._ctx) ) {
			case 1:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 56;
				this.notQuery();
				}
				break;
			case 2:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 57;
				this.nestedQuery();
				}
				break;
			case 3:
				this.enterOuterAlt(localctx, 3);
				{
				this.state = 58;
				this.parenthesizedQuery();
				}
				break;
			case 4:
				this.enterOuterAlt(localctx, 4);
				{
				this.state = 59;
				this.matchAllQuery();
				}
				break;
			case 5:
				this.enterOuterAlt(localctx, 5);
				{
				this.state = 60;
				this.existsQuery();
				}
				break;
			case 6:
				this.enterOuterAlt(localctx, 6);
				{
				this.state = 61;
				this.rangeQuery();
				}
				break;
			case 7:
				this.enterOuterAlt(localctx, 7);
				{
				this.state = 62;
				this.fieldQuery();
				}
				break;
			case 8:
				this.enterOuterAlt(localctx, 8);
				{
				this.state = 63;
				this.fieldLessQuery();
				}
				break;
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public notQuery(): NotQueryContext {
		let localctx: NotQueryContext = new NotQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 6, KqlBaseParser.RULE_notQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 66;
			this.match(KqlBaseParser.NOT);
			this.state = 67;
			localctx._subQuery = this.simpleQuery();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public nestedQuery(): NestedQueryContext {
		let localctx: NestedQueryContext = new NestedQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 8, KqlBaseParser.RULE_nestedQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 69;
			this.fieldName();
			this.state = 70;
			this.match(KqlBaseParser.COLON);
			this.state = 71;
			this.match(KqlBaseParser.LEFT_CURLY_BRACKET);
			this.state = 72;
			this.nestedSubQuery(0);
			this.state = 73;
			this.match(KqlBaseParser.RIGHT_CURLY_BRACKET);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}

	public nestedSubQuery(): NestedSubQueryContext;
	public nestedSubQuery(_p: number): NestedSubQueryContext;
	// @RuleVersion(0)
	public nestedSubQuery(_p?: number): NestedSubQueryContext {
		if (_p === undefined) {
			_p = 0;
		}

		let _parentctx: ParserRuleContext = this._ctx;
		let _parentState: number = this.state;
		let localctx: NestedSubQueryContext = new NestedSubQueryContext(this, this._ctx, _parentState);
		let _prevctx: NestedSubQueryContext = localctx;
		let _startState: number = 10;
		this.enterRecursionRule(localctx, 10, KqlBaseParser.RULE_nestedSubQuery, _p);
		let _la: number;
		try {
			let _alt: number;
			this.enterOuterAlt(localctx, 1);
			{
			{
			localctx = new DefaultNestedQueryContext(this, localctx);
			this._ctx = localctx;
			_prevctx = localctx;

			this.state = 76;
			this.nestedSimpleSubQuery();
			}
			this._ctx.stop = this._input.LT(-1);
			this.state = 83;
			this._errHandler.sync(this);
			_alt = this._interp.adaptivePredict(this._input, 3, this._ctx);
			while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER) {
				if (_alt === 1) {
					if (this._parseListeners != null) {
						this.triggerExitRuleEvent();
					}
					_prevctx = localctx;
					{
					{
					localctx = new BooleanNestedQueryContext(this, new NestedSubQueryContext(this, _parentctx, _parentState));
					this.pushNewRecursionContext(localctx, _startState, KqlBaseParser.RULE_nestedSubQuery);
					this.state = 78;
					if (!(this.precpred(this._ctx, 2))) {
						throw this.createFailedPredicateException("this.precpred(this._ctx, 2)");
					}
					this.state = 79;
					(localctx as BooleanNestedQueryContext)._operator = this._input.LT(1);
					_la = this._input.LA(1);
					if(!(_la===2 || _la===3)) {
					    (localctx as BooleanNestedQueryContext)._operator = this._errHandler.recoverInline(this);
					}
					else {
						this._errHandler.reportMatch(this);
					    this.consume();
					}
					this.state = 80;
					this.nestedSubQuery(2);
					}
					}
				}
				this.state = 85;
				this._errHandler.sync(this);
				_alt = this._interp.adaptivePredict(this._input, 3, this._ctx);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.unrollRecursionContexts(_parentctx);
		}
		return localctx;
	}
	// @RuleVersion(0)
	public nestedSimpleSubQuery(): NestedSimpleSubQueryContext {
		let localctx: NestedSimpleSubQueryContext = new NestedSimpleSubQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 12, KqlBaseParser.RULE_nestedSimpleSubQuery);
		try {
			this.state = 93;
			this._errHandler.sync(this);
			switch ( this._interp.adaptivePredict(this._input, 4, this._ctx) ) {
			case 1:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 86;
				this.notQuery();
				}
				break;
			case 2:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 87;
				this.nestedQuery();
				}
				break;
			case 3:
				this.enterOuterAlt(localctx, 3);
				{
				this.state = 88;
				this.matchAllQuery();
				}
				break;
			case 4:
				this.enterOuterAlt(localctx, 4);
				{
				this.state = 89;
				this.nestedParenthesizedQuery();
				}
				break;
			case 5:
				this.enterOuterAlt(localctx, 5);
				{
				this.state = 90;
				this.existsQuery();
				}
				break;
			case 6:
				this.enterOuterAlt(localctx, 6);
				{
				this.state = 91;
				this.rangeQuery();
				}
				break;
			case 7:
				this.enterOuterAlt(localctx, 7);
				{
				this.state = 92;
				this.fieldQuery();
				}
				break;
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public nestedParenthesizedQuery(): NestedParenthesizedQueryContext {
		let localctx: NestedParenthesizedQueryContext = new NestedParenthesizedQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 14, KqlBaseParser.RULE_nestedParenthesizedQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 95;
			this.match(KqlBaseParser.LEFT_PARENTHESIS);
			this.state = 96;
			this.nestedSubQuery(0);
			this.state = 97;
			this.match(KqlBaseParser.RIGHT_PARENTHESIS);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public matchAllQuery(): MatchAllQueryContext {
		let localctx: MatchAllQueryContext = new MatchAllQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 16, KqlBaseParser.RULE_matchAllQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 101;
			this._errHandler.sync(this);
			switch ( this._interp.adaptivePredict(this._input, 5, this._ctx) ) {
			case 1:
				{
				this.state = 99;
				this.match(KqlBaseParser.WILDCARD);
				this.state = 100;
				this.match(KqlBaseParser.COLON);
				}
				break;
			}
			this.state = 103;
			this.match(KqlBaseParser.WILDCARD);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public parenthesizedQuery(): ParenthesizedQueryContext {
		let localctx: ParenthesizedQueryContext = new ParenthesizedQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 18, KqlBaseParser.RULE_parenthesizedQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 105;
			this.match(KqlBaseParser.LEFT_PARENTHESIS);
			this.state = 106;
			this.query(0);
			this.state = 107;
			this.match(KqlBaseParser.RIGHT_PARENTHESIS);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public rangeQuery(): RangeQueryContext {
		let localctx: RangeQueryContext = new RangeQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 20, KqlBaseParser.RULE_rangeQuery);
		let _la: number;
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 109;
			this.fieldName();
			this.state = 110;
			localctx._operator = this._input.LT(1);
			_la = this._input.LA(1);
			if(!((((_la) & ~0x1F) === 0 && ((1 << _la) & 960) !== 0))) {
			    localctx._operator = this._errHandler.recoverInline(this);
			}
			else {
				this._errHandler.reportMatch(this);
			    this.consume();
			}
			this.state = 111;
			this.rangeQueryValue();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public rangeQueryValue(): RangeQueryValueContext {
		let localctx: RangeQueryValueContext = new RangeQueryValueContext(this, this._ctx, this.state);
		this.enterRule(localctx, 22, KqlBaseParser.RULE_rangeQueryValue);
		let _la: number;
		try {
			let _alt: number;
			this.state = 119;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case 14:
			case 16:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 114;
				this._errHandler.sync(this);
				_alt = 1;
				do {
					switch (_alt) {
					case 1:
						{
						{
						this.state = 113;
						_la = this._input.LA(1);
						if(!(_la===14 || _la===16)) {
						this._errHandler.recoverInline(this);
						}
						else {
							this._errHandler.reportMatch(this);
						    this.consume();
						}
						}
						}
						break;
					default:
						throw new NoViableAltException(this);
					}
					this.state = 116;
					this._errHandler.sync(this);
					_alt = this._interp.adaptivePredict(this._input, 6, this._ctx);
				} while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER);
				}
				break;
			case 15:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 118;
				this.match(KqlBaseParser.QUOTED_STRING);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public existsQuery(): ExistsQueryContext {
		let localctx: ExistsQueryContext = new ExistsQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 24, KqlBaseParser.RULE_existsQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 121;
			this.fieldName();
			this.state = 122;
			this.match(KqlBaseParser.COLON);
			this.state = 123;
			this.match(KqlBaseParser.WILDCARD);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldQuery(): FieldQueryContext {
		let localctx: FieldQueryContext = new FieldQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 26, KqlBaseParser.RULE_fieldQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 125;
			this.fieldName();
			this.state = 126;
			this.match(KqlBaseParser.COLON);
			this.state = 127;
			this.fieldQueryValue();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldLessQuery(): FieldLessQueryContext {
		let localctx: FieldLessQueryContext = new FieldLessQueryContext(this, this._ctx, this.state);
		this.enterRule(localctx, 28, KqlBaseParser.RULE_fieldLessQuery);
		try {
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 129;
			this.fieldQueryValue();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldQueryValue(): FieldQueryValueContext {
		let localctx: FieldQueryValueContext = new FieldQueryValueContext(this, this._ctx, this.state);
		this.enterRule(localctx, 30, KqlBaseParser.RULE_fieldQueryValue);
		try {
			this.state = 138;
			this._errHandler.sync(this);
			switch ( this._interp.adaptivePredict(this._input, 8, this._ctx) ) {
			case 1:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 131;
				this.fieldQueryValueLiteral();
				}
				break;
			case 2:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 132;
				localctx._operator = this.match(KqlBaseParser.NOT);
				this.state = 133;
				this.fieldQueryValue();
				}
				break;
			case 3:
				this.enterOuterAlt(localctx, 3);
				{
				this.state = 134;
				this.match(KqlBaseParser.LEFT_PARENTHESIS);
				this.state = 135;
				this.booleanFieldQueryValue(0);
				this.state = 136;
				this.match(KqlBaseParser.RIGHT_PARENTHESIS);
				}
				break;
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldQueryValueLiteral(): FieldQueryValueLiteralContext {
		let localctx: FieldQueryValueLiteralContext = new FieldQueryValueLiteralContext(this, this._ctx, this.state);
		this.enterRule(localctx, 32, KqlBaseParser.RULE_fieldQueryValueLiteral);
		try {
			this.state = 142;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case 2:
			case 3:
			case 4:
			case 14:
			case 16:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 140;
				this.fieldQueryValueUnquotedLiteral();
				}
				break;
			case 15:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 141;
				this.match(KqlBaseParser.QUOTED_STRING);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldQueryValueUnquotedLiteral(): FieldQueryValueUnquotedLiteralContext {
		let localctx: FieldQueryValueUnquotedLiteralContext = new FieldQueryValueUnquotedLiteralContext(this, this._ctx, this.state);
		this.enterRule(localctx, 34, KqlBaseParser.RULE_fieldQueryValueUnquotedLiteral);
		let _la: number;
		try {
			let _alt: number;
			this.state = 172;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case 14:
			case 16:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 145;
				this._errHandler.sync(this);
				_alt = 1;
				do {
					switch (_alt) {
					case 1:
						{
						{
						this.state = 144;
						_la = this._input.LA(1);
						if(!(_la===14 || _la===16)) {
						this._errHandler.recoverInline(this);
						}
						else {
							this._errHandler.reportMatch(this);
						    this.consume();
						}
						}
						}
						break;
					default:
						throw new NoViableAltException(this);
					}
					this.state = 147;
					this._errHandler.sync(this);
					_alt = this._interp.adaptivePredict(this._input, 10, this._ctx);
				} while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER);
				this.state = 152;
				this._errHandler.sync(this);
				_alt = this._interp.adaptivePredict(this._input, 11, this._ctx);
				while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER) {
					if (_alt === 1) {
						{
						{
						this.state = 149;
						_la = this._input.LA(1);
						if(!((((_la) & ~0x1F) === 0 && ((1 << _la) & 81936) !== 0))) {
						this._errHandler.recoverInline(this);
						}
						else {
							this._errHandler.reportMatch(this);
						    this.consume();
						}
						}
						}
					}
					this.state = 154;
					this._errHandler.sync(this);
					_alt = this._interp.adaptivePredict(this._input, 11, this._ctx);
				}
				this.state = 156;
				this._errHandler.sync(this);
				switch ( this._interp.adaptivePredict(this._input, 12, this._ctx) ) {
				case 1:
					{
					this.state = 155;
					_la = this._input.LA(1);
					if(!(_la===2 || _la===3)) {
					this._errHandler.recoverInline(this);
					}
					else {
						this._errHandler.reportMatch(this);
					    this.consume();
					}
					}
					break;
				}
				}
				break;
			case 2:
			case 3:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 158;
				_la = this._input.LA(1);
				if(!(_la===2 || _la===3)) {
				this._errHandler.recoverInline(this);
				}
				else {
					this._errHandler.reportMatch(this);
				    this.consume();
				}
				this.state = 169;
				this._errHandler.sync(this);
				switch ( this._interp.adaptivePredict(this._input, 15, this._ctx) ) {
				case 1:
					{
					{
					this.state = 160;
					this._errHandler.sync(this);
					_alt = 1;
					do {
						switch (_alt) {
						case 1:
							{
							{
							this.state = 159;
							_la = this._input.LA(1);
							if(!((((_la) & ~0x1F) === 0 && ((1 << _la) & 81936) !== 0))) {
							this._errHandler.recoverInline(this);
							}
							else {
								this._errHandler.reportMatch(this);
							    this.consume();
							}
							}
							}
							break;
						default:
							throw new NoViableAltException(this);
						}
						this.state = 162;
						this._errHandler.sync(this);
						_alt = this._interp.adaptivePredict(this._input, 13, this._ctx);
					} while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER);
					this.state = 165;
					this._errHandler.sync(this);
					switch ( this._interp.adaptivePredict(this._input, 14, this._ctx) ) {
					case 1:
						{
						this.state = 164;
						_la = this._input.LA(1);
						if(!(_la===2 || _la===3)) {
						this._errHandler.recoverInline(this);
						}
						else {
							this._errHandler.reportMatch(this);
						    this.consume();
						}
						}
						break;
					}
					}
					}
					break;
				case 2:
					{
					this.state = 167;
					this.match(KqlBaseParser.OR);
					}
					break;
				case 3:
					{
					this.state = 168;
					this.match(KqlBaseParser.AND);
					}
					break;
				}
				}
				break;
			case 4:
				this.enterOuterAlt(localctx, 3);
				{
				this.state = 171;
				this.match(KqlBaseParser.NOT);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}

	public booleanFieldQueryValue(): BooleanFieldQueryValueContext;
	public booleanFieldQueryValue(_p: number): BooleanFieldQueryValueContext;
	// @RuleVersion(0)
	public booleanFieldQueryValue(_p?: number): BooleanFieldQueryValueContext {
		if (_p === undefined) {
			_p = 0;
		}

		let _parentctx: ParserRuleContext = this._ctx;
		let _parentState: number = this.state;
		let localctx: BooleanFieldQueryValueContext = new BooleanFieldQueryValueContext(this, this._ctx, _parentState);
		let _prevctx: BooleanFieldQueryValueContext = localctx;
		let _startState: number = 36;
		this.enterRecursionRule(localctx, 36, KqlBaseParser.RULE_booleanFieldQueryValue, _p);
		let _la: number;
		try {
			let _alt: number;
			this.enterOuterAlt(localctx, 1);
			{
			this.state = 180;
			this._errHandler.sync(this);
			switch ( this._interp.adaptivePredict(this._input, 17, this._ctx) ) {
			case 1:
				{
				this.state = 175;
				this.match(KqlBaseParser.LEFT_PARENTHESIS);
				this.state = 176;
				this.booleanFieldQueryValue(0);
				this.state = 177;
				this.match(KqlBaseParser.RIGHT_PARENTHESIS);
				}
				break;
			case 2:
				{
				this.state = 179;
				this.fieldQueryValue();
				}
				break;
			}
			this._ctx.stop = this._input.LT(-1);
			this.state = 187;
			this._errHandler.sync(this);
			_alt = this._interp.adaptivePredict(this._input, 18, this._ctx);
			while (_alt !== 2 && _alt !== ATN.INVALID_ALT_NUMBER) {
				if (_alt === 1) {
					if (this._parseListeners != null) {
						this.triggerExitRuleEvent();
					}
					_prevctx = localctx;
					{
					{
					localctx = new BooleanFieldQueryValueContext(this, _parentctx, _parentState);
					this.pushNewRecursionContext(localctx, _startState, KqlBaseParser.RULE_booleanFieldQueryValue);
					this.state = 182;
					if (!(this.precpred(this._ctx, 3))) {
						throw this.createFailedPredicateException("this.precpred(this._ctx, 3)");
					}
					this.state = 183;
					localctx._operator = this._input.LT(1);
					_la = this._input.LA(1);
					if(!(_la===2 || _la===3)) {
					    localctx._operator = this._errHandler.recoverInline(this);
					}
					else {
						this._errHandler.reportMatch(this);
					    this.consume();
					}
					this.state = 184;
					this.fieldQueryValue();
					}
					}
				}
				this.state = 189;
				this._errHandler.sync(this);
				_alt = this._interp.adaptivePredict(this._input, 18, this._ctx);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.unrollRecursionContexts(_parentctx);
		}
		return localctx;
	}
	// @RuleVersion(0)
	public fieldName(): FieldNameContext {
		let localctx: FieldNameContext = new FieldNameContext(this, this._ctx, this.state);
		this.enterRule(localctx, 38, KqlBaseParser.RULE_fieldName);
		try {
			this.state = 193;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case 14:
				this.enterOuterAlt(localctx, 1);
				{
				this.state = 190;
				localctx._value = this.match(KqlBaseParser.UNQUOTED_LITERAL);
				}
				break;
			case 15:
				this.enterOuterAlt(localctx, 2);
				{
				this.state = 191;
				localctx._value = this.match(KqlBaseParser.QUOTED_STRING);
				}
				break;
			case 16:
				this.enterOuterAlt(localctx, 3);
				{
				this.state = 192;
				localctx._value = this.match(KqlBaseParser.WILDCARD);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return localctx;
	}

	public sempred(localctx: RuleContext, ruleIndex: number, predIndex: number): boolean {
		switch (ruleIndex) {
		case 1:
			return this.query_sempred(localctx as QueryContext, predIndex);
		case 5:
			return this.nestedSubQuery_sempred(localctx as NestedSubQueryContext, predIndex);
		case 18:
			return this.booleanFieldQueryValue_sempred(localctx as BooleanFieldQueryValueContext, predIndex);
		}
		return true;
	}
	private query_sempred(localctx: QueryContext, predIndex: number): boolean {
		switch (predIndex) {
		case 0:
			return this.precpred(this._ctx, 2);
		}
		return true;
	}
	private nestedSubQuery_sempred(localctx: NestedSubQueryContext, predIndex: number): boolean {
		switch (predIndex) {
		case 1:
			return this.precpred(this._ctx, 2);
		}
		return true;
	}
	private booleanFieldQueryValue_sempred(localctx: BooleanFieldQueryValueContext, predIndex: number): boolean {
		switch (predIndex) {
		case 2:
			return this.precpred(this._ctx, 3);
		}
		return true;
	}

	public static readonly _serializedATN: number[] = [4,1,16,196,2,0,7,0,2,
	1,7,1,2,2,7,2,2,3,7,3,2,4,7,4,2,5,7,5,2,6,7,6,2,7,7,7,2,8,7,8,2,9,7,9,2,
	10,7,10,2,11,7,11,2,12,7,12,2,13,7,13,2,14,7,14,2,15,7,15,2,16,7,16,2,17,
	7,17,2,18,7,18,2,19,7,19,1,0,3,0,42,8,0,1,0,1,0,1,1,1,1,1,1,1,1,1,1,1,1,
	5,1,52,8,1,10,1,12,1,55,9,1,1,2,1,2,1,2,1,2,1,2,1,2,1,2,1,2,3,2,65,8,2,
	1,3,1,3,1,3,1,4,1,4,1,4,1,4,1,4,1,4,1,5,1,5,1,5,1,5,1,5,1,5,5,5,82,8,5,
	10,5,12,5,85,9,5,1,6,1,6,1,6,1,6,1,6,1,6,1,6,3,6,94,8,6,1,7,1,7,1,7,1,7,
	1,8,1,8,3,8,102,8,8,1,8,1,8,1,9,1,9,1,9,1,9,1,10,1,10,1,10,1,10,1,11,4,
	11,115,8,11,11,11,12,11,116,1,11,3,11,120,8,11,1,12,1,12,1,12,1,12,1,13,
	1,13,1,13,1,13,1,14,1,14,1,15,1,15,1,15,1,15,1,15,1,15,1,15,3,15,139,8,
	15,1,16,1,16,3,16,143,8,16,1,17,4,17,146,8,17,11,17,12,17,147,1,17,5,17,
	151,8,17,10,17,12,17,154,9,17,1,17,3,17,157,8,17,1,17,1,17,4,17,161,8,17,
	11,17,12,17,162,1,17,3,17,166,8,17,1,17,1,17,3,17,170,8,17,1,17,3,17,173,
	8,17,1,18,1,18,1,18,1,18,1,18,1,18,3,18,181,8,18,1,18,1,18,1,18,5,18,186,
	8,18,10,18,12,18,189,9,18,1,19,1,19,1,19,3,19,194,8,19,1,19,0,3,2,10,36,
	20,0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36,38,0,4,1,0,2,3,1,
	0,6,9,2,0,14,14,16,16,3,0,4,4,14,14,16,16,211,0,41,1,0,0,0,2,45,1,0,0,0,
	4,64,1,0,0,0,6,66,1,0,0,0,8,69,1,0,0,0,10,75,1,0,0,0,12,93,1,0,0,0,14,95,
	1,0,0,0,16,101,1,0,0,0,18,105,1,0,0,0,20,109,1,0,0,0,22,119,1,0,0,0,24,
	121,1,0,0,0,26,125,1,0,0,0,28,129,1,0,0,0,30,138,1,0,0,0,32,142,1,0,0,0,
	34,172,1,0,0,0,36,180,1,0,0,0,38,193,1,0,0,0,40,42,3,2,1,0,41,40,1,0,0,
	0,41,42,1,0,0,0,42,43,1,0,0,0,43,44,5,0,0,1,44,1,1,0,0,0,45,46,6,1,-1,0,
	46,47,3,4,2,0,47,53,1,0,0,0,48,49,10,2,0,0,49,50,7,0,0,0,50,52,3,2,1,2,
	51,48,1,0,0,0,52,55,1,0,0,0,53,51,1,0,0,0,53,54,1,0,0,0,54,3,1,0,0,0,55,
	53,1,0,0,0,56,65,3,6,3,0,57,65,3,8,4,0,58,65,3,18,9,0,59,65,3,16,8,0,60,
	65,3,24,12,0,61,65,3,20,10,0,62,65,3,26,13,0,63,65,3,28,14,0,64,56,1,0,
	0,0,64,57,1,0,0,0,64,58,1,0,0,0,64,59,1,0,0,0,64,60,1,0,0,0,64,61,1,0,0,
	0,64,62,1,0,0,0,64,63,1,0,0,0,65,5,1,0,0,0,66,67,5,4,0,0,67,68,3,4,2,0,
	68,7,1,0,0,0,69,70,3,38,19,0,70,71,5,5,0,0,71,72,5,12,0,0,72,73,3,10,5,
	0,73,74,5,13,0,0,74,9,1,0,0,0,75,76,6,5,-1,0,76,77,3,12,6,0,77,83,1,0,0,
	0,78,79,10,2,0,0,79,80,7,0,0,0,80,82,3,10,5,2,81,78,1,0,0,0,82,85,1,0,0,
	0,83,81,1,0,0,0,83,84,1,0,0,0,84,11,1,0,0,0,85,83,1,0,0,0,86,94,3,6,3,0,
	87,94,3,8,4,0,88,94,3,16,8,0,89,94,3,14,7,0,90,94,3,24,12,0,91,94,3,20,
	10,0,92,94,3,26,13,0,93,86,1,0,0,0,93,87,1,0,0,0,93,88,1,0,0,0,93,89,1,
	0,0,0,93,90,1,0,0,0,93,91,1,0,0,0,93,92,1,0,0,0,94,13,1,0,0,0,95,96,5,10,
	0,0,96,97,3,10,5,0,97,98,5,11,0,0,98,15,1,0,0,0,99,100,5,16,0,0,100,102,
	5,5,0,0,101,99,1,0,0,0,101,102,1,0,0,0,102,103,1,0,0,0,103,104,5,16,0,0,
	104,17,1,0,0,0,105,106,5,10,0,0,106,107,3,2,1,0,107,108,5,11,0,0,108,19,
	1,0,0,0,109,110,3,38,19,0,110,111,7,1,0,0,111,112,3,22,11,0,112,21,1,0,
	0,0,113,115,7,2,0,0,114,113,1,0,0,0,115,116,1,0,0,0,116,114,1,0,0,0,116,
	117,1,0,0,0,117,120,1,0,0,0,118,120,5,15,0,0,119,114,1,0,0,0,119,118,1,
	0,0,0,120,23,1,0,0,0,121,122,3,38,19,0,122,123,5,5,0,0,123,124,5,16,0,0,
	124,25,1,0,0,0,125,126,3,38,19,0,126,127,5,5,0,0,127,128,3,30,15,0,128,
	27,1,0,0,0,129,130,3,30,15,0,130,29,1,0,0,0,131,139,3,32,16,0,132,133,5,
	4,0,0,133,139,3,30,15,0,134,135,5,10,0,0,135,136,3,36,18,0,136,137,5,11,
	0,0,137,139,1,0,0,0,138,131,1,0,0,0,138,132,1,0,0,0,138,134,1,0,0,0,139,
	31,1,0,0,0,140,143,3,34,17,0,141,143,5,15,0,0,142,140,1,0,0,0,142,141,1,
	0,0,0,143,33,1,0,0,0,144,146,7,2,0,0,145,144,1,0,0,0,146,147,1,0,0,0,147,
	145,1,0,0,0,147,148,1,0,0,0,148,152,1,0,0,0,149,151,7,3,0,0,150,149,1,0,
	0,0,151,154,1,0,0,0,152,150,1,0,0,0,152,153,1,0,0,0,153,156,1,0,0,0,154,
	152,1,0,0,0,155,157,7,0,0,0,156,155,1,0,0,0,156,157,1,0,0,0,157,173,1,0,
	0,0,158,169,7,0,0,0,159,161,7,3,0,0,160,159,1,0,0,0,161,162,1,0,0,0,162,
	160,1,0,0,0,162,163,1,0,0,0,163,165,1,0,0,0,164,166,7,0,0,0,165,164,1,0,
	0,0,165,166,1,0,0,0,166,170,1,0,0,0,167,170,5,3,0,0,168,170,5,2,0,0,169,
	160,1,0,0,0,169,167,1,0,0,0,169,168,1,0,0,0,169,170,1,0,0,0,170,173,1,0,
	0,0,171,173,5,4,0,0,172,145,1,0,0,0,172,158,1,0,0,0,172,171,1,0,0,0,173,
	35,1,0,0,0,174,175,6,18,-1,0,175,176,5,10,0,0,176,177,3,36,18,0,177,178,
	5,11,0,0,178,181,1,0,0,0,179,181,3,30,15,0,180,174,1,0,0,0,180,179,1,0,
	0,0,181,187,1,0,0,0,182,183,10,3,0,0,183,184,7,0,0,0,184,186,3,30,15,0,
	185,182,1,0,0,0,186,189,1,0,0,0,187,185,1,0,0,0,187,188,1,0,0,0,188,37,
	1,0,0,0,189,187,1,0,0,0,190,194,5,14,0,0,191,194,5,15,0,0,192,194,5,16,
	0,0,193,190,1,0,0,0,193,191,1,0,0,0,193,192,1,0,0,0,194,39,1,0,0,0,20,41,
	53,64,83,93,101,116,119,138,142,147,152,156,162,165,169,172,180,187,193];

	private static __ATN: ATN;
	public static get _ATN(): ATN {
		if (!KqlBaseParser.__ATN) {
			KqlBaseParser.__ATN = new ATNDeserializer().deserialize(KqlBaseParser._serializedATN);
		}

		return KqlBaseParser.__ATN;
	}


	static DecisionsToDFA = KqlBaseParser._ATN.decisionToState.map( (ds: DecisionState, index: number) => new DFA(ds, index) );

}

export class TopLevelQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public EOF(): TerminalNode {
		return this.getToken(KqlBaseParser.EOF, 0);
	}
	public query(): QueryContext {
		return this.getTypedRuleContext(QueryContext, 0) as QueryContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_topLevelQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitTopLevelQuery) {
			return visitor.visitTopLevelQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class QueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_query;
	}
	public override copyFrom(ctx: QueryContext): void {
		super.copyFrom(ctx);
	}
}
export class BooleanQueryContext extends QueryContext {
	public _operator!: Token;
	constructor(parser: KqlBaseParser, ctx: QueryContext) {
		super(parser, ctx.parentCtx, ctx.invokingState);
		super.copyFrom(ctx);
	}
	public query_list(): QueryContext[] {
		return this.getTypedRuleContexts(QueryContext) as QueryContext[];
	}
	public query(i: number): QueryContext {
		return this.getTypedRuleContext(QueryContext, i) as QueryContext;
	}
	public AND(): TerminalNode {
		return this.getToken(KqlBaseParser.AND, 0);
	}
	public OR(): TerminalNode {
		return this.getToken(KqlBaseParser.OR, 0);
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitBooleanQuery) {
			return visitor.visitBooleanQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}
export class DefaultQueryContext extends QueryContext {
	constructor(parser: KqlBaseParser, ctx: QueryContext) {
		super(parser, ctx.parentCtx, ctx.invokingState);
		super.copyFrom(ctx);
	}
	public simpleQuery(): SimpleQueryContext {
		return this.getTypedRuleContext(SimpleQueryContext, 0) as SimpleQueryContext;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitDefaultQuery) {
			return visitor.visitDefaultQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class SimpleQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public notQuery(): NotQueryContext {
		return this.getTypedRuleContext(NotQueryContext, 0) as NotQueryContext;
	}
	public nestedQuery(): NestedQueryContext {
		return this.getTypedRuleContext(NestedQueryContext, 0) as NestedQueryContext;
	}
	public parenthesizedQuery(): ParenthesizedQueryContext {
		return this.getTypedRuleContext(ParenthesizedQueryContext, 0) as ParenthesizedQueryContext;
	}
	public matchAllQuery(): MatchAllQueryContext {
		return this.getTypedRuleContext(MatchAllQueryContext, 0) as MatchAllQueryContext;
	}
	public existsQuery(): ExistsQueryContext {
		return this.getTypedRuleContext(ExistsQueryContext, 0) as ExistsQueryContext;
	}
	public rangeQuery(): RangeQueryContext {
		return this.getTypedRuleContext(RangeQueryContext, 0) as RangeQueryContext;
	}
	public fieldQuery(): FieldQueryContext {
		return this.getTypedRuleContext(FieldQueryContext, 0) as FieldQueryContext;
	}
	public fieldLessQuery(): FieldLessQueryContext {
		return this.getTypedRuleContext(FieldLessQueryContext, 0) as FieldLessQueryContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_simpleQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitSimpleQuery) {
			return visitor.visitSimpleQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class NotQueryContext extends ParserRuleContext {
	public _subQuery!: SimpleQueryContext;
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public NOT(): TerminalNode {
		return this.getToken(KqlBaseParser.NOT, 0);
	}
	public simpleQuery(): SimpleQueryContext {
		return this.getTypedRuleContext(SimpleQueryContext, 0) as SimpleQueryContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_notQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitNotQuery) {
			return visitor.visitNotQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class NestedQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldName(): FieldNameContext {
		return this.getTypedRuleContext(FieldNameContext, 0) as FieldNameContext;
	}
	public COLON(): TerminalNode {
		return this.getToken(KqlBaseParser.COLON, 0);
	}
	public LEFT_CURLY_BRACKET(): TerminalNode {
		return this.getToken(KqlBaseParser.LEFT_CURLY_BRACKET, 0);
	}
	public nestedSubQuery(): NestedSubQueryContext {
		return this.getTypedRuleContext(NestedSubQueryContext, 0) as NestedSubQueryContext;
	}
	public RIGHT_CURLY_BRACKET(): TerminalNode {
		return this.getToken(KqlBaseParser.RIGHT_CURLY_BRACKET, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_nestedQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitNestedQuery) {
			return visitor.visitNestedQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class NestedSubQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_nestedSubQuery;
	}
	public override copyFrom(ctx: NestedSubQueryContext): void {
		super.copyFrom(ctx);
	}
}
export class BooleanNestedQueryContext extends NestedSubQueryContext {
	public _operator!: Token;
	constructor(parser: KqlBaseParser, ctx: NestedSubQueryContext) {
		super(parser, ctx.parentCtx, ctx.invokingState);
		super.copyFrom(ctx);
	}
	public nestedSubQuery_list(): NestedSubQueryContext[] {
		return this.getTypedRuleContexts(NestedSubQueryContext) as NestedSubQueryContext[];
	}
	public nestedSubQuery(i: number): NestedSubQueryContext {
		return this.getTypedRuleContext(NestedSubQueryContext, i) as NestedSubQueryContext;
	}
	public AND(): TerminalNode {
		return this.getToken(KqlBaseParser.AND, 0);
	}
	public OR(): TerminalNode {
		return this.getToken(KqlBaseParser.OR, 0);
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitBooleanNestedQuery) {
			return visitor.visitBooleanNestedQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}
export class DefaultNestedQueryContext extends NestedSubQueryContext {
	constructor(parser: KqlBaseParser, ctx: NestedSubQueryContext) {
		super(parser, ctx.parentCtx, ctx.invokingState);
		super.copyFrom(ctx);
	}
	public nestedSimpleSubQuery(): NestedSimpleSubQueryContext {
		return this.getTypedRuleContext(NestedSimpleSubQueryContext, 0) as NestedSimpleSubQueryContext;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitDefaultNestedQuery) {
			return visitor.visitDefaultNestedQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class NestedSimpleSubQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public notQuery(): NotQueryContext {
		return this.getTypedRuleContext(NotQueryContext, 0) as NotQueryContext;
	}
	public nestedQuery(): NestedQueryContext {
		return this.getTypedRuleContext(NestedQueryContext, 0) as NestedQueryContext;
	}
	public matchAllQuery(): MatchAllQueryContext {
		return this.getTypedRuleContext(MatchAllQueryContext, 0) as MatchAllQueryContext;
	}
	public nestedParenthesizedQuery(): NestedParenthesizedQueryContext {
		return this.getTypedRuleContext(NestedParenthesizedQueryContext, 0) as NestedParenthesizedQueryContext;
	}
	public existsQuery(): ExistsQueryContext {
		return this.getTypedRuleContext(ExistsQueryContext, 0) as ExistsQueryContext;
	}
	public rangeQuery(): RangeQueryContext {
		return this.getTypedRuleContext(RangeQueryContext, 0) as RangeQueryContext;
	}
	public fieldQuery(): FieldQueryContext {
		return this.getTypedRuleContext(FieldQueryContext, 0) as FieldQueryContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_nestedSimpleSubQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitNestedSimpleSubQuery) {
			return visitor.visitNestedSimpleSubQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class NestedParenthesizedQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public LEFT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.LEFT_PARENTHESIS, 0);
	}
	public nestedSubQuery(): NestedSubQueryContext {
		return this.getTypedRuleContext(NestedSubQueryContext, 0) as NestedSubQueryContext;
	}
	public RIGHT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.RIGHT_PARENTHESIS, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_nestedParenthesizedQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitNestedParenthesizedQuery) {
			return visitor.visitNestedParenthesizedQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class MatchAllQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public WILDCARD_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.WILDCARD);
	}
	public WILDCARD(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.WILDCARD, i);
	}
	public COLON(): TerminalNode {
		return this.getToken(KqlBaseParser.COLON, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_matchAllQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitMatchAllQuery) {
			return visitor.visitMatchAllQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ParenthesizedQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public LEFT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.LEFT_PARENTHESIS, 0);
	}
	public query(): QueryContext {
		return this.getTypedRuleContext(QueryContext, 0) as QueryContext;
	}
	public RIGHT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.RIGHT_PARENTHESIS, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_parenthesizedQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitParenthesizedQuery) {
			return visitor.visitParenthesizedQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class RangeQueryContext extends ParserRuleContext {
	public _operator!: Token;
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldName(): FieldNameContext {
		return this.getTypedRuleContext(FieldNameContext, 0) as FieldNameContext;
	}
	public rangeQueryValue(): RangeQueryValueContext {
		return this.getTypedRuleContext(RangeQueryValueContext, 0) as RangeQueryValueContext;
	}
	public OP_LESS(): TerminalNode {
		return this.getToken(KqlBaseParser.OP_LESS, 0);
	}
	public OP_LESS_EQ(): TerminalNode {
		return this.getToken(KqlBaseParser.OP_LESS_EQ, 0);
	}
	public OP_MORE(): TerminalNode {
		return this.getToken(KqlBaseParser.OP_MORE, 0);
	}
	public OP_MORE_EQ(): TerminalNode {
		return this.getToken(KqlBaseParser.OP_MORE_EQ, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_rangeQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitRangeQuery) {
			return visitor.visitRangeQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class RangeQueryValueContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public UNQUOTED_LITERAL_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.UNQUOTED_LITERAL);
	}
	public UNQUOTED_LITERAL(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.UNQUOTED_LITERAL, i);
	}
	public WILDCARD_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.WILDCARD);
	}
	public WILDCARD(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.WILDCARD, i);
	}
	public QUOTED_STRING(): TerminalNode {
		return this.getToken(KqlBaseParser.QUOTED_STRING, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_rangeQueryValue;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitRangeQueryValue) {
			return visitor.visitRangeQueryValue(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ExistsQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldName(): FieldNameContext {
		return this.getTypedRuleContext(FieldNameContext, 0) as FieldNameContext;
	}
	public COLON(): TerminalNode {
		return this.getToken(KqlBaseParser.COLON, 0);
	}
	public WILDCARD(): TerminalNode {
		return this.getToken(KqlBaseParser.WILDCARD, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_existsQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitExistsQuery) {
			return visitor.visitExistsQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldName(): FieldNameContext {
		return this.getTypedRuleContext(FieldNameContext, 0) as FieldNameContext;
	}
	public COLON(): TerminalNode {
		return this.getToken(KqlBaseParser.COLON, 0);
	}
	public fieldQueryValue(): FieldQueryValueContext {
		return this.getTypedRuleContext(FieldQueryValueContext, 0) as FieldQueryValueContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldQuery) {
			return visitor.visitFieldQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldLessQueryContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldQueryValue(): FieldQueryValueContext {
		return this.getTypedRuleContext(FieldQueryValueContext, 0) as FieldQueryValueContext;
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldLessQuery;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldLessQuery) {
			return visitor.visitFieldLessQuery(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldQueryValueContext extends ParserRuleContext {
	public _operator!: Token;
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldQueryValueLiteral(): FieldQueryValueLiteralContext {
		return this.getTypedRuleContext(FieldQueryValueLiteralContext, 0) as FieldQueryValueLiteralContext;
	}
	public fieldQueryValue(): FieldQueryValueContext {
		return this.getTypedRuleContext(FieldQueryValueContext, 0) as FieldQueryValueContext;
	}
	public NOT(): TerminalNode {
		return this.getToken(KqlBaseParser.NOT, 0);
	}
	public LEFT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.LEFT_PARENTHESIS, 0);
	}
	public booleanFieldQueryValue(): BooleanFieldQueryValueContext {
		return this.getTypedRuleContext(BooleanFieldQueryValueContext, 0) as BooleanFieldQueryValueContext;
	}
	public RIGHT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.RIGHT_PARENTHESIS, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldQueryValue;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldQueryValue) {
			return visitor.visitFieldQueryValue(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldQueryValueLiteralContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public fieldQueryValueUnquotedLiteral(): FieldQueryValueUnquotedLiteralContext {
		return this.getTypedRuleContext(FieldQueryValueUnquotedLiteralContext, 0) as FieldQueryValueUnquotedLiteralContext;
	}
	public QUOTED_STRING(): TerminalNode {
		return this.getToken(KqlBaseParser.QUOTED_STRING, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldQueryValueLiteral;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldQueryValueLiteral) {
			return visitor.visitFieldQueryValueLiteral(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldQueryValueUnquotedLiteralContext extends ParserRuleContext {
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public UNQUOTED_LITERAL_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.UNQUOTED_LITERAL);
	}
	public UNQUOTED_LITERAL(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.UNQUOTED_LITERAL, i);
	}
	public WILDCARD_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.WILDCARD);
	}
	public WILDCARD(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.WILDCARD, i);
	}
	public NOT_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.NOT);
	}
	public NOT(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.NOT, i);
	}
	public AND_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.AND);
	}
	public AND(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.AND, i);
	}
	public OR_list(): TerminalNode[] {
	    	return this.getTokens(KqlBaseParser.OR);
	}
	public OR(i: number): TerminalNode {
		return this.getToken(KqlBaseParser.OR, i);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldQueryValueUnquotedLiteral;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldQueryValueUnquotedLiteral) {
			return visitor.visitFieldQueryValueUnquotedLiteral(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class BooleanFieldQueryValueContext extends ParserRuleContext {
	public _operator!: Token;
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public LEFT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.LEFT_PARENTHESIS, 0);
	}
	public booleanFieldQueryValue(): BooleanFieldQueryValueContext {
		return this.getTypedRuleContext(BooleanFieldQueryValueContext, 0) as BooleanFieldQueryValueContext;
	}
	public RIGHT_PARENTHESIS(): TerminalNode {
		return this.getToken(KqlBaseParser.RIGHT_PARENTHESIS, 0);
	}
	public fieldQueryValue(): FieldQueryValueContext {
		return this.getTypedRuleContext(FieldQueryValueContext, 0) as FieldQueryValueContext;
	}
	public AND(): TerminalNode {
		return this.getToken(KqlBaseParser.AND, 0);
	}
	public OR(): TerminalNode {
		return this.getToken(KqlBaseParser.OR, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_booleanFieldQueryValue;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitBooleanFieldQueryValue) {
			return visitor.visitBooleanFieldQueryValue(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FieldNameContext extends ParserRuleContext {
	public _value!: Token;
	constructor(parser?: KqlBaseParser, parent?: ParserRuleContext, invokingState?: number) {
		super(parent, invokingState);
    	this.parser = parser;
	}
	public UNQUOTED_LITERAL(): TerminalNode {
		return this.getToken(KqlBaseParser.UNQUOTED_LITERAL, 0);
	}
	public QUOTED_STRING(): TerminalNode {
		return this.getToken(KqlBaseParser.QUOTED_STRING, 0);
	}
	public WILDCARD(): TerminalNode {
		return this.getToken(KqlBaseParser.WILDCARD, 0);
	}
    public get ruleIndex(): number {
    	return KqlBaseParser.RULE_fieldName;
	}
	// @Override
	public accept<Result>(visitor: KqlBaseVisitor<Result>): Result {
		if (visitor.visitFieldName) {
			return visitor.visitFieldName(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}
