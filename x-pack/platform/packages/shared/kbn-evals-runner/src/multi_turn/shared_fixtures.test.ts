/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EvaluatorScope,
  EvaluatorScopeConfig,
  MultiTurnExampleInput,
  MultiTurnExampleOutput,
  Transcript,
} from '@kbn/evals-common';
import examplesFixture from '../../fixtures/multi_turn/examples.json';
import expectedSelectionFixture from '../../fixtures/multi_turn/expected_selection.json';
import turnSelectionFixture from '../../fixtures/multi_turn/turn_selection.json';
import scoreNamingFixture from '../../fixtures/multi_turn/score_naming.json';
import combineFixture from '../../fixtures/multi_turn/combine.json';
import { combineTurnValues, type TurnValueCombine } from './combine';
import { composeScopedScoreName, deriveScoreName } from './naming';
import { resolveExpected, resolveScopeConfig, selectTurns } from './scope';
import { getExampleConversations, isTranscript } from './transcript';

type ExampleName = keyof typeof examplesFixture.examples;
type TranscriptName = keyof typeof examplesFixture.transcripts;

const getTranscript = (name: string): Transcript =>
  Transcript.parse(examplesFixture.transcripts[name as TranscriptName]);

describe('shared multi-turn fixtures', () => {
  describe('examples', () => {
    it.each(Object.entries(examplesFixture.examples))(
      '%s matches the dataset schemas',
      (_name, { input, output }) => {
        const parsedInput = MultiTurnExampleInput.parse(input);
        MultiTurnExampleOutput.parse(output);
        expect(getExampleConversations(parsedInput).length).toBeGreaterThan(0);
      }
    );

    it.each(Object.keys(examplesFixture.transcripts))('%s is a valid transcript', (name) => {
      expect(isTranscript(getTranscript(name))).toBe(true);
    });
  });

  describe('expected answer selection', () => {
    it.each(expectedSelectionFixture.cases.map((testCase) => [testCase.description, testCase]))(
      '%s',
      (_description, { example, scope, turn_id: turnId, expected }) => {
        const { output } = examplesFixture.examples[example as ExampleName];
        expect(resolveExpected({ output, scope: EvaluatorScope.parse(scope), turnId })).toEqual(
          expected
        );
      }
    );
  });

  describe('turn selection', () => {
    it.each(turnSelectionFixture.cases.map((testCase) => [testCase.description, testCase]))(
      '%s',
      (_description, testCase) => {
        const config = resolveScopeConfig({
          defaultScope:
            'default_scope' in testCase ? EvaluatorScope.parse(testCase.default_scope) : undefined,
          override: 'scope' in testCase ? EvaluatorScopeConfig.parse(testCase.scope) : undefined,
        });
        const transcript = getTranscript(testCase.transcript);

        if ('expected_error' in testCase) {
          expect(() => selectTurns(transcript, config)).toThrow(testCase.expected_error);
          return;
        }
        expect(selectTurns(transcript, config).map(({ id }) => id)).toEqual(
          testCase.expected_turn_ids
        );
      }
    );
  });

  describe('score naming', () => {
    it.each(scoreNamingFixture.cases.map((testCase) => [testCase.description, testCase]))(
      '%s',
      (_description, testCase) => {
        const defaultScope =
          'default_scope' in testCase ? EvaluatorScope.parse(testCase.default_scope) : undefined;
        const config = resolveScopeConfig({
          defaultScope,
          override: 'scope' in testCase ? EvaluatorScopeConfig.parse(testCase.scope) : undefined,
        });
        const derivedName = deriveScoreName({
          evaluatorName: testCase.evaluator_name,
          defaultScope,
          config,
        });
        const compose = () =>
          composeScopedScoreName({
            evaluatorName: testCase.evaluator_name,
            derivedName,
            scoreName: ('sub_score' in testCase && testCase.sub_score) || testCase.evaluator_name,
          });
        if ('expected_error' in testCase) {
          expect(compose).toThrow(testCase.expected_error);
          return;
        }
        expect(compose()).toBe(testCase.expected_name);
      }
    );
  });

  describe('combining turn values', () => {
    it.each(combineFixture.cases.map((testCase) => [testCase.description, testCase]))(
      '%s',
      (_description, { method, values, expected }) => {
        expect(combineTurnValues(values, method as TurnValueCombine)).toBe(expected);
      }
    );
  });
});
