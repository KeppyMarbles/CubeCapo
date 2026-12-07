import { ScrambleOptimizer } from "../shared/cube/optimizer.js";
import { ExecutionEvaluator } from "../shared/cube/evaluator.js";
import { verifyCandidate } from "../shared/cube/verifier.js";
import { defaultCostConfiguration, defaultFormatOptions, defaultFingertricks, defaultRunOptions, defaultParseOptions, defaultScrambleOptions } from "../shared/defaults.js";
import { DEFAULT_PROFILE_NAME, migrateConfig } from "../shared/profiles.js";
import { ScrambleParser } from "../shared/cube/parser.js";
import { getStorageItem } from "../shared/storage.js";
/** @import { OptimizationResult } from "../shared/cube/optimizer.js" */

// Listen for messages from content scripts or popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === "OPEN_OPTIONS_PAGE") {
        handleOpenOptionsPage(message.scrambleText).then(sendResponse);
        return true;
    }

    if (message.action === "OPTIMIZE_SCRAMBLE") {
        handleOptimizeScramble(message.scrambleText).then(sendResponse);
        return true;
    }
});

/**
 * Saves an optional pending scramble and opens the extension options page.
 * @param {string | undefined} scrambleText
 * @returns {Promise<{ success: boolean }>}
 */
async function handleOpenOptionsPage(scrambleText) {
    if (scrambleText) {
        await chrome.storage.local.set({ pendingScramble: scrambleText });
    }
    chrome.runtime.openOptionsPage();
    return { success: true };
}

/**
 * Parses, optimizes, and verifies a scramble using stored user settings.
 * @param {string | undefined} scrambleText
 * @returns {Promise<OptimizationResult>}
 */
async function handleOptimizeScramble(scrambleText) {
    try {
        const rawText = (scrambleText || "").trim();
        if (!rawText) {
            return { success: false, error: "Empty scramble text" };
        }

        const [
            storedCostConfig,
            searchOptions,
            scrambleOptions,
            formatOptions,
            parseOptions,
            storedTransitions,
            activeProfile,
        ] = await Promise.all([
            getStorageItem("costConfig", defaultCostConfiguration),
            getStorageItem("searchOptions", defaultRunOptions),
            getStorageItem("scrambleOptions", defaultScrambleOptions),
            getStorageItem("formatOptions", defaultFormatOptions),
            getStorageItem("parseOptions", defaultParseOptions),
            getStorageItem("transitionConfig", defaultFingertricks),
            getStorageItem("activeProfile", DEFAULT_PROFILE_NAME),
        ]);

        let parseResult;
        try {
            parseResult = ScrambleParser.parse(rawText, parseOptions);
            if (!parseResult || !parseResult.moves || parseResult.moves.length === 0) {
                return { success: false, isParseError: true, error: "Invalid scramble text" };
            }
        } catch (parseErr) {
            const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
            return { success: false, isParseError: true, error: msg };
        }

        const config = migrateConfig(storedCostConfig, defaultCostConfiguration);
        const transitions = storedTransitions?.right ? storedTransitions : defaultFingertricks;
        const cubeSize = scrambleOptions.cubeSize ?? null;
        const runOptions = { ...defaultRunOptions, ...searchOptions, cubeSize };

        const evaluator = new ExecutionEvaluator(config, transitions);
        const optimizer = new ScrambleOptimizer(evaluator);

        const start = performance.now();
        optimizer.optimize(parseResult, runOptions);
        const end = performance.now();

        const topCandidate = optimizer.candidates[0];
        if (topCandidate) {
            try {
                verifyCandidate(parseResult, optimizer, topCandidate, [Boolean(formatOptions.wedgeNotation)]);
            } catch (verifyErr) {
                console.error("[Cube Capo] Verification failed:", verifyErr);
                return { success: false, error: "Transposed scramble failed verification check" };
            }
        }

        const bestScrambleStr = topCandidate ? optimizer.formatCandidate(topCandidate, formatOptions) : "";
        const breakdown = topCandidate ? optimizer.analyzeCandidate(topCandidate, formatOptions) : [];
        const bestCost = topCandidate ? topCandidate.cost : Infinity;

        return {
            success: true,
            bestScrambleStr,
            breakdown,
            bestCost,
            searchTime: end - start,
            cubeSize: optimizer.options.cubeSize,
            resolvedNotation: parseResult.resolvedNotation,
            profileName: activeProfile || DEFAULT_PROFILE_NAME,
        };
    } catch (error) {
        console.error("Optimization background task error:", error);
        const msg = error instanceof Error ? error.message : String(error);
        return { success: false, error: msg };
    }
}
