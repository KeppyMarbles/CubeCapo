import { ScrambleOptimizer } from "../shared/cube/optimizer.js";
import { ExecutionEvaluator } from "../shared/cube/evaluator.js";
import { verifyCandidate } from "../shared/cube/verifier.js";
import { defaultCostConfiguration, defaultFormatOptions, defaultFingertricks, defaultRunOptions, defaultParseOptions } from "../shared/defaults.js";
import { DEFAULT_PROFILE_NAME } from "../shared/profiles.js";
import { ScrambleParser } from "../shared/cube/parser.js";
/** @import { SendOptimizationResponse } from "../shared/cube/optimizer.js" */

const extAPI = /** @type {any} */ (globalThis).browser || chrome;

// Listen for messages from content scripts or popup
extAPI.runtime.onMessage.addListener(
    /**
     * @param {any} message
     * @param {any} sender
     * @param {SendOptimizationResponse} sendResponse
     */
    (message, sender, sendResponse) => {
    if (message.action === "OPEN_OPTIONS_PAGE") {
        (async () => {
            if (message.scrambleText) {
                await extAPI.storage.local.set({ pendingScramble: message.scrambleText });
            }
            if (extAPI.runtime.openOptionsPage) {
                extAPI.runtime.openOptionsPage();
            }
            if (message.scrambleText && extAPI.tabs) {
                extAPI.tabs.query({}, (/** @type {chrome.tabs.Tab[]} */ tabs) => {
                    tabs.forEach((/** @type {chrome.tabs.Tab} */ tab) => {
                        if (tab.id) {
                            extAPI.tabs.sendMessage(tab.id, {
                                action: "LOAD_PENDING_SCRAMBLE",
                                scrambleText: message.scrambleText
                            }, () => {
                                if (extAPI.runtime.lastError) { /* ignore */ }
                            });
                        }
                    });
                });
            }
            sendResponse({ success: true });
        })();
        return true;
    }

    if (message.action === "OPTIMIZE_SCRAMBLE") {
        (async () => {
            try {
                const rawText = (message.scrambleText || "").trim();
                if (!rawText) {
                    sendResponse({ success: false, error: "Empty scramble text" });
                    return;
                }

                const store = await extAPI.storage.local.get(["costConfig", "searchOptions", "scrambleOptions", "formatOptions", "parseOptions", "transitionConfig", "activeProfile"]);
                const parseOptions = { ...defaultParseOptions, ...store.parseOptions };

                // Validate scramble move syntax
                let parseResult;
                try {
                    parseResult = ScrambleParser.parse(rawText, parseOptions);
                    if (!parseResult || !parseResult.moves || parseResult.moves.length === 0) {
                        sendResponse({ success: false, isParseError: true, error: "Invalid scramble text" });
                        return;
                    }
                } catch (parseErr) {
                    const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
                    sendResponse({ success: false, isParseError: true, error: msg });
                    return;
                }

                const config = store.costConfig || defaultCostConfiguration;
                const transitions = store.transitionConfig || defaultFingertricks;

                const cubeSize = store.scrambleOptions?.cubeSize ? Number(store.scrambleOptions.cubeSize) : null;

                const runOptions = { ...defaultRunOptions, ...store.searchOptions, cubeSize };
                const formatOptions = { ...defaultFormatOptions, ...store.formatOptions };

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
                        sendResponse({ success: false, error: "Transposed scramble failed verification check" });
                        return;
                    }
                }
                const bestScrambleStr = topCandidate ? optimizer.formatCandidate(topCandidate, formatOptions) : "";
                const breakdown = topCandidate ? optimizer.analyzeCandidate(topCandidate, formatOptions) : [];
                const bestCost = topCandidate ? topCandidate.cost : Infinity;

                sendResponse({
                    success: true,
                    bestScrambleStr,
                    breakdown,
                    bestCost,
                    searchTime: end - start,
                    cubeSize: optimizer.options.cubeSize,
                    resolvedNotation: parseResult.resolvedNotation,
                    profileName: store.activeProfile || DEFAULT_PROFILE_NAME
                });
            } catch (error) {
                console.error("Optimization background task error:", error);
                const msg = error instanceof Error ? error.message : String(error);
                sendResponse({
                    success: false,
                    error: msg
                });
            }
        })();
        return true; // Keep connection open for asynchronous sendResponse
    }
});
