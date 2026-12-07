import { setupForm, drawSearchTime, collectFormatOptionsValues } from "./shared/ui/form.js";
import { getElement } from "./shared/ui/dom.js";
import { ScrambleOptimizer } from "./shared/cube/optimizer.js";
import { ExecutionEvaluator } from "./shared/cube/evaluator.js";
import { verifyCandidate } from "./shared/cube/verifier.js";
import { drawOptimizerStats } from "./shared/ui/stats.js";
import { defaultFingertricks } from "./shared/defaults.js";
/** @import { CostConfig, TransitionConfig } from "./shared/cube/evaluator.js" */
/** @import { RunOptions } from "./shared/cube/optimizer.js" */
/** @import { ParseResult } from "./shared/cube/parser.js" */

/** @type {ScrambleOptimizer | null} */
let currentOptimizer = null;
let currentCandidateIndex = 0;
/** @type {ParseResult | null} */
let currentParseResult = null;

/**
 * Called when submit scramble button is pressed
 * @param {CostConfig} config
 * @param {ParseResult} scramble
 * @param {RunOptions} options 
 * @param {TransitionConfig} [transitions]
 */
function onSubmit(config, scramble, options, transitions) {
    currentCandidateIndex = 0;
    currentParseResult = scramble;
    drawOptimizerStats(null);

    const evaluator = new ExecutionEvaluator(config, transitions || defaultFingertricks);
    currentOptimizer = new ScrambleOptimizer(evaluator);

    const start = performance.now();
    currentOptimizer.optimize(scramble, options);
    const end = performance.now();

    const formatOptions = collectFormatOptionsValues();
    const topCandidate = currentOptimizer.candidates[0];
    if (topCandidate) {
        try {
            verifyCandidate(scramble, currentOptimizer, topCandidate, [Boolean(formatOptions.wedgeNotation)]);
        } catch (err) {
            console.error("[Cube Capo] Verification failed:", err);
            currentOptimizer = null;
            throw new Error("Transposed scramble failed verification check");
        }
    }

    drawOptimizerStats(currentOptimizer, formatOptions, currentCandidateIndex, currentParseResult);
    drawSearchTime(end - start);
}

(async () => {
    const updateFormatLive = () => {
        if (currentOptimizer) {
            drawOptimizerStats(currentOptimizer, collectFormatOptionsValues(), currentCandidateIndex, currentParseResult);
        }
    };

    const setupPaginationControls = () => {
        const prevBtn = getElement("prevScrambleBtn", HTMLButtonElement);
        const nextBtn = getElement("nextScrambleBtn", HTMLButtonElement);

        prevBtn.addEventListener("click", () => {
            if (currentOptimizer && currentCandidateIndex > 0) {
                currentCandidateIndex--;
                drawOptimizerStats(currentOptimizer, collectFormatOptionsValues(), currentCandidateIndex, currentParseResult);
            }
        });

        nextBtn.addEventListener("click", () => {
            if (currentOptimizer && currentOptimizer.candidates && currentCandidateIndex < currentOptimizer.candidates.length - 1) {
                currentCandidateIndex++;
                drawOptimizerStats(currentOptimizer, collectFormatOptionsValues(), currentCandidateIndex, currentParseResult);
            }
        });
    };

    setupPaginationControls();
    await setupForm(onSubmit, updateFormatLive);
})();
