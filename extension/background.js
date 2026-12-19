import { ScrambleOptimizer } from "../shared/cube/optimizer.js";
import { ExecutionEvaluator } from "../shared/cube/evaluator.js";
import { verifyCandidate } from "../shared/cube/verifier.js";
import { defaultCostConfiguration, defaultFormatOptions, defaultFingertricks, defaultRunOptions, defaultParseOptions, defaultScrambleOptions } from "../shared/defaults.js";
import { DEFAULT_PROFILE_NAME, migrateConfig } from "../shared/profiles.js";
import { ScrambleParser } from "../shared/cube/parser.js";
import { getStorageItem } from "../shared/storage.js";
/** @import { OptimizationResult } from "../shared/cube/optimizer.js" */

const CONTENT_SCRIPT_JS = "extension/contentLauncher.js";
const CONTENT_SCRIPT_CSS = "extension/content.css";
const PENDING_PICKER_TTL_MS = 2 * 60 * 1000;
const SELECTOR_PREFIX = "selector_";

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

    if (message.action === "START_PICKER_FOR_SITE") {
        chrome.storage.session.remove(["pendingPicker"]);
        activateSitePicker(message.tabId).then(sendResponse);
        return true;
    }

    if (message.action === "REMOVE_SITE_INTEGRATION") {
        removeSiteIntegration(message.hostname).then(sendResponse);
        return true;
    }
});

chrome.runtime.onInstalled.addListener(() => syncRegisteredScripts());
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some((k) => k.startsWith(SELECTOR_PREFIX))) {
        syncRegisteredScripts();
    }
});

// Resume element picker after granting an optional host permission (the prompt closes the popup).
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
    if (origins.length === 0) return;

    const { pendingPicker } = await chrome.storage.session.get(["pendingPicker"]);
    if (!isPendingPicker(pendingPicker)) return;

    await chrome.storage.session.remove(["pendingPicker"]);
    if (Date.now() - pendingPicker.createdAt > PENDING_PICKER_TTL_MS) return;
    if (!origins.includes(pendingPicker.originPattern)) return;

    await activateSitePicker(pendingPicker.tabId);
});

/** @param {number} tabId */
async function activateSitePicker(tabId) {
    try {
        if (!(await trySendStartPicker(tabId))) {
            await chrome.scripting.insertCSS({ target: { tabId }, files: [CONTENT_SCRIPT_CSS] });
            await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_JS] });
            for (let i = 0; i < 20; i++) {
                await new Promise((r) => setTimeout(r, 50));
                if (await trySendStartPicker(tabId)) return { success: true };
            }
            return { success: false };
        }
        return { success: true };
    } catch (err) {
        console.error("[Cube Capo] Failed to start picker:", err);
        return { success: false };
    }
}

/** @param {string} hostname */
async function removeSiteIntegration(hostname) {
    try {
        const [registered, { origins = [] }] = await Promise.all([
            chrome.scripting.getRegisteredContentScripts(),
            chrome.permissions.getAll(),
        ]);
        const ids = registered
            .filter((s) => s.matches?.some((m) => hostnameFromOrigin(m) === hostname))
            .map((s) => s.id);
        if (ids.length > 0) await chrome.scripting.unregisterContentScripts({ ids });

        const matchingOrigins = origins.filter((o) => hostnameFromOrigin(o) === hostname);
        if (matchingOrigins.length > 0) await chrome.permissions.remove({ origins: matchingOrigins });
    } catch (err) {
        console.warn("[Cube Capo] Failed to remove site integration:", err);
    }
    return { success: true };
}

async function syncRegisteredScripts() {
    try {
        const [{ origins = [] }, store, registered] = await Promise.all([
            chrome.permissions.getAll(),
            chrome.storage.local.get(null),
            chrome.scripting.getRegisteredContentScripts(),
        ]);
        const registeredIds = new Set(registered.map((s) => s.id));
        /** @type {chrome.scripting.RegisteredContentScript[]} */
        const toRegister = [];

        for (const originPattern of origins) {
            const hostname = hostnameFromOrigin(originPattern);
            const selector = hostname ? store[`${SELECTOR_PREFIX}${hostname}`] : null;
            const id = `cubecapo-${originPattern}`;
            if (typeof selector === "string" && selector && !registeredIds.has(id)) {
                toRegister.push({
                    id,
                    matches: [originPattern],
                    js: [CONTENT_SCRIPT_JS],
                    css: [CONTENT_SCRIPT_CSS],
                    runAt: "document_end",
                    persistAcrossSessions: true,
                });
            }
        }

        if (toRegister.length > 0) {
            await chrome.scripting.registerContentScripts(toRegister);
        }
    } catch (err) {
        console.error("[Cube Capo] Failed to sync registered content scripts:", err);
    }
}

/** @param {number} tabId */
const trySendStartPicker = (tabId) => new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { action: "START_PICKER" }, () => resolve(!chrome.runtime.lastError));
});

/** @param {string} originPattern */
function hostnameFromOrigin(originPattern) {
    try {
        return new URL(originPattern.replace(/\/\*$/, "/")).hostname;
    } catch {
        return null;
    }
}

/**
 * @param {unknown} value
 * @returns {value is { tabId: number, originPattern: string, createdAt: number }}
 */
function isPendingPicker(value) {
    return (
        typeof value === "object" && value !== null &&
        "tabId" in value && typeof value.tabId === "number" &&
        "originPattern" in value && typeof value.originPattern === "string" &&
        "createdAt" in value && typeof value.createdAt === "number"
    );
}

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
