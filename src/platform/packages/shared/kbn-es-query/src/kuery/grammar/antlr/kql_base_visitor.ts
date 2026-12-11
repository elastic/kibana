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

import {ParseTreeVisitor} from 'antlr4';


/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */


import { TopLevelQueryContext } from "./kql_base_parser";
import { BooleanQueryContext } from "./kql_base_parser";
import { DefaultQueryContext } from "./kql_base_parser";
import { SimpleQueryContext } from "./kql_base_parser";
import { NotQueryContext } from "./kql_base_parser";
import { NestedQueryContext } from "./kql_base_parser";
import { BooleanNestedQueryContext } from "./kql_base_parser";
import { DefaultNestedQueryContext } from "./kql_base_parser";
import { NestedSimpleSubQueryContext } from "./kql_base_parser";
import { NestedParenthesizedQueryContext } from "./kql_base_parser";
import { MatchAllQueryContext } from "./kql_base_parser";
import { ParenthesizedQueryContext } from "./kql_base_parser";
import { RangeQueryContext } from "./kql_base_parser";
import { RangeQueryValueContext } from "./kql_base_parser";
import { ExistsQueryContext } from "./kql_base_parser";
import { FieldQueryContext } from "./kql_base_parser";
import { FieldLessQueryContext } from "./kql_base_parser";
import { FieldQueryValueContext } from "./kql_base_parser";
import { FieldQueryValueLiteralContext } from "./kql_base_parser";
import { FieldQueryValueUnquotedLiteralContext } from "./kql_base_parser";
import { BooleanFieldQueryValueContext } from "./kql_base_parser";
import { FieldNameContext } from "./kql_base_parser";


/**
 * This interface defines a complete generic visitor for a parse tree produced
 * by `KqlBaseParser`.
 *
 * @param <Result> The return type of the visit operation. Use `void` for
 * operations with no return type.
 */
export default class KqlBaseVisitor<Result> extends ParseTreeVisitor<Result> {
	/**
	 * Visit a parse tree produced by `KqlBaseParser.topLevelQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitTopLevelQuery?: (ctx: TopLevelQueryContext) => Result;
	/**
	 * Visit a parse tree produced by the `booleanQuery`
	 * labeled alternative in `KqlBaseParser.query`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitBooleanQuery?: (ctx: BooleanQueryContext) => Result;
	/**
	 * Visit a parse tree produced by the `defaultQuery`
	 * labeled alternative in `KqlBaseParser.query`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitDefaultQuery?: (ctx: DefaultQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.simpleQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitSimpleQuery?: (ctx: SimpleQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.notQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitNotQuery?: (ctx: NotQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.nestedQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitNestedQuery?: (ctx: NestedQueryContext) => Result;
	/**
	 * Visit a parse tree produced by the `booleanNestedQuery`
	 * labeled alternative in `KqlBaseParser.nestedSubQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitBooleanNestedQuery?: (ctx: BooleanNestedQueryContext) => Result;
	/**
	 * Visit a parse tree produced by the `defaultNestedQuery`
	 * labeled alternative in `KqlBaseParser.nestedSubQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitDefaultNestedQuery?: (ctx: DefaultNestedQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.nestedSimpleSubQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitNestedSimpleSubQuery?: (ctx: NestedSimpleSubQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.nestedParenthesizedQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitNestedParenthesizedQuery?: (ctx: NestedParenthesizedQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.matchAllQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitMatchAllQuery?: (ctx: MatchAllQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.parenthesizedQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitParenthesizedQuery?: (ctx: ParenthesizedQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.rangeQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitRangeQuery?: (ctx: RangeQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.rangeQueryValue`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitRangeQueryValue?: (ctx: RangeQueryValueContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.existsQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitExistsQuery?: (ctx: ExistsQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldQuery?: (ctx: FieldQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldLessQuery`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldLessQuery?: (ctx: FieldLessQueryContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldQueryValue`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldQueryValue?: (ctx: FieldQueryValueContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldQueryValueLiteral`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldQueryValueLiteral?: (ctx: FieldQueryValueLiteralContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldQueryValueUnquotedLiteral`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldQueryValueUnquotedLiteral?: (ctx: FieldQueryValueUnquotedLiteralContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.booleanFieldQueryValue`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitBooleanFieldQueryValue?: (ctx: BooleanFieldQueryValueContext) => Result;
	/**
	 * Visit a parse tree produced by `KqlBaseParser.fieldName`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFieldName?: (ctx: FieldNameContext) => Result;
}

