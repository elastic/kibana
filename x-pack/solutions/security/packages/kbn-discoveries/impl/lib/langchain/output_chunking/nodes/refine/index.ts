/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaseLLM } from '@langchain/core/language_models/llms';
import type { Logger } from '@kbn/core/server';
import { isModelRefusalError } from '@kbn/langchain/server';
import type { ZodType } from '@kbn/zod/v4';
import { trace } from '@opentelemetry/api';

import type { BaseGraphState, GraphInsightTypes } from '../../../../types';
import { discardPreviousRefinements } from './helpers/discard_previous_refinements';
import { extractJson } from '../helpers/extract_json';
import { getAnonymizedDocsFromState } from '../generate/helpers/get_anonymized_docs_from_state';
import { getChainWithFormatInstructions } from '../helpers/get_chain_with_format_instructions';
import {
  attackDiscoveryRefineTemplateRequest,
  type AttackDiscoveryTemplateCompletion,
} from '../../../../../attack_discovery/graphs/template_completion';
import {
  discoveriesShareHost,
  discoveriesShareLink,
  readAdTimingVariant,
} from '../../../../../attack_discovery/graphs/ad_timing_variant'; // LOCAL TIMING PATCH, never commit
import { getCombined } from '../helpers/get_combined';
import { getCombinedRefinePrompt } from './helpers/get_combined_refine_prompt';
import { generationsAreRepeating } from '../helpers/generations_are_repeating';
import { getMaxHallucinationFailuresReached } from '../../helpers/get_max_hallucination_failures_reached';
import { getMaxRetriesReached } from '../../helpers/get_max_retries_reached';
import { getUseUnrefinedResults } from './helpers/get_use_unrefined_results';
import { parseCombinedOrThrow } from '../helpers/parse_combined_or_throw';
import { handleModelRefusal, logModelRefusal } from '../helpers/handle_model_refusal';

/** Span attribute set on the active refine span when a refusal made the node return the unrefined results. */
export const REFINE_REFUSAL_FALLBACK_ATTRIBUTE = 'attack_discovery.refine_refusal_fallback';

export const getRefineNode = <T extends GraphInsightTypes>({
  llm,
  logger,
  onRefusal = 'throw',
  responseIsHallucinated,
  generationSchema,
  completeWithTemplate,
}: {
  llm: BaseLLM;
  logger?: Logger;
  /**
   * What to do when the model refuses (for example a `content_filter` finish) in the refine call:
   * `throw` (default) ends the run with an error, `useUnrefined` returns the unrefined results of
   * the generate call instead, when there are any, discarding any partial refinements. Other errors
   * keep their own retry handling.
   */
  onRefusal?: 'throw' | 'useUnrefined';
  responseIsHallucinated: (response: string) => boolean;
  generationSchema: ZodType<{ insights: T[] }>;
  completeWithTemplate?: AttackDiscoveryTemplateCompletion;
}): ((state: BaseGraphState<T>) => Promise<BaseGraphState<T>>) => {
  const refine = async (state: BaseGraphState<T>): Promise<BaseGraphState<T>> => {
    logger?.debug(() => '---REFINE---');

    const {
      prompt,
      combinedRefinements,
      continuePrompt,
      generationAttempts,
      hallucinationFailures,
      maxGenerationAttempts,
      maxHallucinationFailures,
      maxRepeatedGenerations,
      refinements,
      refinePrompt,
      unrefinedResults,
    } = state;

    // LOCAL TIMING PATCH (never commit): skip the refine model call and keep the unrefined results
    const timingVariant = readAdTimingVariant();
    const unrefinedIds = unrefinedResults as unknown as Array<{ alertIds?: string[] }> | null;
    const skipByRule =
      unrefinedIds != null &&
      ((timingVariant.refineIfFragmented === true &&
        !discoveriesShareHost(unrefinedIds, state.anonymizedDocuments)) ||
        (timingVariant.refineIfLinked === true &&
          !discoveriesShareLink(unrefinedIds, state.anonymizedDocuments)));
    if ((timingVariant.skipRefine === true || skipByRule) && unrefinedResults != null) {
      logger?.debug(
        () =>
          `[ad-timing] refine skipped (${
            skipByRule ? 'no fragmented discoveries' : 'skipRefine'
          }): using the unrefined results`
      );
      return { ...state, insights: unrefinedResults, generationAttempts: generationAttempts + 1 };
    }

    let combinedResponse = ''; // mutable, because it must be accessed in the catch block
    let partialResponse = ''; // mutable, because it must be accessed in the catch block
    let rawResponse = ''; // mutable, because it must be accessed in the catch block

    try {
      const query = getCombinedRefinePrompt<T>({
        prompt,
        combinedRefinements,
        continuePrompt,
        refinePrompt,
        unrefinedResults,
      });

      const { chain, formatInstructions, llmType } = getChainWithFormatInstructions({
        llm,
        generationSchema,
      });

      logger?.debug(
        () => `refine node is invoking the chain (${llmType}), attempt ${generationAttempts}`
      );

      // LOCAL MUTATION:
      rawResponse = completeWithTemplate
        ? await completeWithTemplate(
            attackDiscoveryRefineTemplateRequest({
              alerts: getAnonymizedDocsFromState(state),
              combinedRefinements,
              unrefinedResults,
            })
          )
        : ((await chain.invoke({
            format_instructions: formatInstructions,
            query,
          })) as unknown as string);

      // LOCAL MUTATION:
      partialResponse = extractJson(rawResponse); // remove the surrounding ```json```

      // if the response is hallucinated, discard it:
      if (responseIsHallucinated(partialResponse)) {
        logger?.debug(
          () =>
            `refine node detected a hallucination (${llmType}), on attempt ${generationAttempts}; discarding the accumulated refinements and starting over`
        );

        return discardPreviousRefinements({
          generationAttempts,
          hallucinationFailures,
          isHallucinationDetected: true,
          state,
        });
      }

      // if the refinements are repeating, discard previous refinements and start over:
      if (
        generationsAreRepeating({
          currentGeneration: partialResponse,
          previousGenerations: refinements,
          sampleLastNGenerations: maxRepeatedGenerations - 1,
        })
      ) {
        logger?.debug(
          () =>
            `refine node detected (${llmType}), detected ${maxRepeatedGenerations} repeated generations on attempt ${generationAttempts}; discarding the accumulated results and starting over`
        );

        // discard the accumulated results and start over:
        return discardPreviousRefinements({
          generationAttempts,
          hallucinationFailures,
          isHallucinationDetected: false,
          state,
        });
      }

      // LOCAL MUTATION:
      combinedResponse = getCombined({ combinedGenerations: combinedRefinements, partialResponse }); // combine the new response with the previous ones

      const insights = parseCombinedOrThrow({
        combinedResponse,
        generationAttempts,
        llmType,
        logger,
        nodeName: 'refine',
        generationSchema,
      });

      return {
        ...state,
        insights, // the final, refined answer
        generationAttempts: generationAttempts + 1,
        combinedRefinements: combinedResponse,
        refinements: [...refinements, partialResponse],
      };
    } catch (error) {
      if (onRefusal === 'useUnrefined' && isModelRefusalError(error) && unrefinedResults != null) {
        const fallbackMessage = logModelRefusal({
          error,
          generationAttempts,
          logger,
          message: 'using the unrefined results from the generate call',
          nodeName: 'refine',
        });
        trace.getActiveSpan()?.setAttribute(REFINE_REFUSAL_FALLBACK_ATTRIBUTE, true);

        return {
          ...state,
          insights: unrefinedResults,
          errors: [...state.errors, fallbackMessage],
          // generationAttempts is left as is: the run has its results, so this call must not count towards the
          // retry limit. The invoke wrappers run `throwIfErrorCountsExceeded` after the graph finishes, and it throws
          // once the attempts reach the limit even when there are discoveries, which would discard these results.
        };
      }

      handleModelRefusal({ error, logger, nodeName: 'refine', state });

      const parsingError = `refine node is unable to parse (${llm._llmType()}) response from attempt ${generationAttempts}; (this may be an incomplete response from the model): ${error}`;
      logger?.debug(() => parsingError); // logged at debug level because the error is expected when the model returns an incomplete response
      logger?.debug(
        () =>
          `refine node raw response that failed to parse (${llm._llmType()}) from attempt ${generationAttempts}:\n${rawResponse}`
      );

      const maxRetriesReached = getMaxRetriesReached({
        generationAttempts: generationAttempts + 1,
        maxGenerationAttempts,
      });

      const maxHallucinationFailuresReached = getMaxHallucinationFailuresReached({
        hallucinationFailures,
        maxHallucinationFailures,
      });

      // we will use the unrefined results if we have reached the maximum number of retries or hallucination failures:
      const useUnrefinedResults = getUseUnrefinedResults({
        maxHallucinationFailuresReached,
        maxRetriesReached,
      });

      if (useUnrefinedResults) {
        logger?.debug(
          () =>
            `refine node is using unrefined results response (${llm._llmType()}) from attempt ${generationAttempts}, because all attempts have been used`
        );
      }

      return {
        ...state,
        insights: useUnrefinedResults ? unrefinedResults : null,
        combinedRefinements: combinedResponse,
        errors: [...state.errors, parsingError],
        generationAttempts: generationAttempts + 1,
        refinements: [...refinements, partialResponse],
      };
    }
  };

  return refine;
};
