import { getOptionalElement, queryElementOptional } from "../shared/ui/dom.js";
import { costToColor, renderBreakdownTable } from "../shared/ui/stats.js";
import { startPicker } from "./picker.js";
/** @import { OptimizationResult } from "../shared/cube/optimizer.js" */

const SELECTOR_KEY = `selector_${location.hostname}`;
const WATCHED_STORAGE_KEYS = new Set([
    "enabled",
    SELECTOR_KEY,
    "costConfig",
    "transitionConfig",
    "searchOptions",
    "scrambleOptions",
    "formatOptions",
    "parseOptions",
    "activeProfile",
]);

/** @type {MutationObserver | null} */
let pageObserver = null;
/** @type {MutationObserver | null} */
let scrambleObserver = null;
/** @type {Element | null} */
let targetElement = null;
/** @type {string | null} */
let activeSelector = null;
let lastOriginalText = "";
let activeRequestId = 0;
let isShowingOptimized = true;
/** @type {(() => void) | null} */
let removeDetailsClickOutside = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let restartTimer;

// React to setting/state/selector changes across all tabs via storage events
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (Object.keys(changes).some((key) => WATCHED_STORAGE_KEYS.has(key))) {
        scheduleRestartMonitoring();
    }
});

// Handle picker trigger from popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === "START_PICKER") {
        startPicker((selector) => {
            chrome.storage.local.set({ [SELECTOR_KEY]: selector }, () => {
                console.log(`Saved selector for ${location.hostname}: ${selector}`);
            });
        });
        sendResponse({ success: true });
    }
});

// Run at startup
(async () => {
    const store = await chrome.storage.local.get(["enabled"]);
    if (store.enabled === undefined) {
        await chrome.storage.local.set({ enabled: true });
    }
    await startMonitoring();
})();

/**
 * Debounces monitoring restarts so multi-key storage writes (e.g. profile switches) coalesce into one run.
 */
function scheduleRestartMonitoring() {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
        startMonitoring();
    }, 50);
}

/**
 * Initializes scramble monitoring on the saved element and attaches observers only when enabled and configured.
 * @returns {Promise<void>}
 */
async function startMonitoring() {
    const store = await chrome.storage.local.get(["enabled", SELECTOR_KEY]);
    const savedSelector = store[SELECTOR_KEY];
    if (store.enabled === false || typeof savedSelector !== "string" || !savedSelector) {
        activeSelector = null;
        hideIndicator();
        stopMonitoring();
        stopPageObserver();
        return;
    }

    activeSelector = savedSelector;
    hideIndicator();
    stopMonitoring();

    if (!connectTarget(savedSelector)) {
        console.warn(`[Cube Capo] Saved selector '${savedSelector}' yielded no element in DOM.`);
    }
    initPageObserver();
}

/**
 * Handles page-wide observer to reconnect target element when DOM elements are added or replaced.
 */
function initPageObserver() {
    if (pageObserver || !activeSelector) return;

    pageObserver = new MutationObserver(() => {
        if (!activeSelector) {
            stopPageObserver();
            return;
        }
        if (!targetElement || !document.body.contains(targetElement)) {
            if (targetElement) {
                console.log("[Cube Capo] Target element was detached from DOM. Re-querying selector...");
                stopMonitoring();
            }
            connectTarget(activeSelector);
        }
    });

    pageObserver.observe(document.body, {
        childList: true,
        subtree: true,
    });
}

/**
 * Queries the saved selector and attaches the scramble MutationObserver if found.
 * @param {string} selector - Saved CSS selector for the current hostname.
 * @returns {boolean} Whether the target element was found and connected.
 */
function connectTarget(selector) {
    /** @type {HTMLElement | null} */
    let el = null;
    try {
        el = queryElementOptional(document, selector, HTMLElement);
    } catch (err) {
        console.error(`[Cube Capo] Invalid saved selector '${selector}':`, err);
        activeSelector = null;
        stopPageObserver();
        return false;
    }

    if (!el) return false;

    targetElement = el;
    console.log("[Cube Capo] Target scramble element found/connected:", targetElement);

    const elem = targetElement;
    scrambleObserver = new MutationObserver(() => {
        processScramble(elem);
    });
    scrambleObserver.observe(targetElement, {
        characterData: true,
        childList: true,
        subtree: true,
    });

    processScramble(targetElement);
    return true;
}

/**
 * Stops monitoring and resets observer and state tracking variables.
 */
function stopMonitoring() {
    if (scrambleObserver) {
        scrambleObserver.disconnect();
        scrambleObserver = null;
    }
    lastOriginalText = "";
    activeRequestId++;
    targetElement = null;
}

/**
 * Disconnects the page-wide observer.
 */
function stopPageObserver() {
    if (pageObserver) {
        pageObserver.disconnect();
        pageObserver = null;
    }
}

/**
 * Triggers background optimization for a scramble element and manages UI state.
 * @param {Element} element - Target scramble DOM element.
 */
function processScramble(element) {
    const text = extractRawText(element);
    if (!text || text === lastOriginalText) return;

    lastOriginalText = text;
    const requestId = ++activeRequestId;
    isShowingOptimized = true;

    showOptimizingState(element);

    try {
        chrome.runtime.sendMessage(
            {
                action: "OPTIMIZE_SCRAMBLE",
                scrambleText: text,
            },
            /** @param {OptimizationResult} response */
            (response) => {
                // Ignore stale responses from earlier scramble text (e.g. "Scrambling..." placeholders)
                if (requestId !== activeRequestId) return;

                try {
                    if (chrome.runtime.lastError) {
                        throw new Error(chrome.runtime.lastError.message);
                    }
                    if (response && response.success) {
                        console.log("[Cube Capo] Optimization success:", response.bestScrambleStr);
                        showOptimizedState(element, response);
                    } else if (response && response.isParseError) {
                        console.log("[Cube Capo] Scramble ignored or not supported:", response.error);
                        showBanner(element, "Cube Capo: unknown scramble type", false);
                    } else {
                        const reason = response ? response.error : "No response";
                        showErrorState(element, reason || "Unknown error");
                    }
                } catch (err) {
                    showErrorState(element, err);
                }
            }
        );
    } catch (err) {
        // sendMessage throws synchronously when the extension context was invalidated (e.g. extension reloaded)
        if (requestId === activeRequestId) {
            showErrorState(element, err);
        }
    }
}

/**
 * Extracts text from a scramble element while ignoring our injected visual overlay.
 * @param {Element} element
 * @returns {string}
 */
function extractRawText(element) {
    let rawText = "";
    for (const node of Array.from(element.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
            rawText += node.textContent || "";
        } else if (node instanceof HTMLElement && !node.classList.contains("cubecapo-visual-overlay")) {
            rawText += node.textContent || "";
        }
    }
    return rawText.trim();
}

/**
 * Sets up optimizing state UI displaying 'Transposing...' inside the scramble text area.
 * @param {Element} scrambleElement - Target scramble DOM element.
 */
function showOptimizingState(scrambleElement) {
    hideIndicator();
    hideOriginalText(scrambleElement);

    const visualSpan = ensureVisualOverlay(scrambleElement);
    visualSpan.textContent = "Transposing...";
}

/**
 * Renders the optimized scramble badge indicator, visual overlay, and details popup table card.
 * @param {Element} scrambleElement - Target scramble DOM element.
 * @param {OptimizationResult} data - Optimization result payload from background service worker.
 */
function showOptimizedState(scrambleElement, data) {
    hideOriginalText(scrambleElement);

    const visualSpan = ensureVisualOverlay(scrambleElement);
    visualSpan.textContent = data.bestScrambleStr || "";

    const bar = ensureIndicatorBar(scrambleElement);
    bar.replaceChildren();

    const sizeStr = `${data.cubeSize}x${data.cubeSize}`;
    const inputNot = !data.resolvedNotation ? "Unknown" : (data.resolvedNotation === "sign" ? "SiGN" : "WCA");
    const notStr = `${inputNot}→WCA`;
    const bestCost = data.bestCost ?? 0;
    const transposedBadgeText = `(Config: ${data.profileName} | Cost: ${bestCost.toFixed(1)} | Size: ${sizeStr} | Notation: ${notStr})`;
    const originalBadgeText = "(Original)";

    const badge = document.createElement("span");
    badge.className = "cubecapo-badge";
    badge.textContent = isShowingOptimized ? transposedBadgeText : originalBadgeText;

    const toggleOriginalBtn = createActionButton(
        "cubecapo-toggle-original",
        isShowingOptimized ? "Show Original" : "Show Transposed",
        () => {
            isShowingOptimized = !isShowingOptimized;
            visualSpan.textContent = isShowingOptimized ? (data.bestScrambleStr || "") : lastOriginalText;
            toggleOriginalBtn.textContent = isShowingOptimized ? "Show Original" : "Show Transposed";
            badge.textContent = isShowingOptimized ? transposedBadgeText : originalBadgeText;
        }
    );

    // Replace any existing details card before creating a fresh one
    clearDetailsClickOutside();
    getOptionalElement("cubecapo-details-card", HTMLDivElement)?.remove();

    const details = createDetailsCard(data);
    document.body.appendChild(details);

    const toggleDetailsBtn = createActionButton("cubecapo-toggle-details", "Details", () => {
        const isActive = details.classList.toggle("active");
        toggleDetailsBtn.textContent = isActive ? "Close" : "Details";
        clearDetailsClickOutside();

        if (isActive) {
            positionDetailsCard(details, toggleDetailsBtn);

            /** @param {MouseEvent} event */
            const onClickOutside = (event) => {
                if (event.target instanceof Node && !details.contains(event.target) && event.target !== toggleDetailsBtn) {
                    details.classList.remove("active");
                    toggleDetailsBtn.textContent = "Details";
                    clearDetailsClickOutside();
                }
            };

            const timerId = setTimeout(() => {
                document.addEventListener("click", onClickOutside, true);
            }, 10);

            removeDetailsClickOutside = () => {
                clearTimeout(timerId);
                document.removeEventListener("click", onClickOutside, true);
            };
        }
    });

    const openSettingsBtn = createActionButton("cubecapo-open-settings", "Settings", () => {
        chrome.runtime.sendMessage({
            action: "OPEN_OPTIONS_PAGE",
            scrambleText: lastOriginalText,
        });
    });

    bar.append(badge, toggleOriginalBtn, toggleDetailsBtn, openSettingsBtn);
}

/**
 * Restores the original scramble text and shows an error banner above it.
 * @param {Element} scrambleElement - Target scramble DOM element.
 * @param {unknown} err - The error that occurred.
 */
function showErrorState(scrambleElement, err) {
    console.error("[Cube Capo] Error:", err);
    const message = err instanceof Error ? err.message : String(err);
    const isInvalidated = message.includes("Extension context invalidated");
    showBanner(
        scrambleElement,
        isInvalidated ? "Cube Capo was updated or reloaded. Refresh this page." : `Cube Capo error: ${message}`,
        true
    );
}

/**
 * Restores the original scramble text and shows a banner above it.
 * @param {Element} scrambleElement - Target scramble DOM element.
 * @param {string} text - Banner message.
 * @param {boolean} isError - Whether to use the error style instead of the neutral one.
 */
function showBanner(scrambleElement, text, isError) {
    hideIndicator();

    const bar = ensureIndicatorBar(scrambleElement);
    const badge = document.createElement("span");
    badge.className = isError ? "cubecapo-badge cubecapo-badge-error" : "cubecapo-badge cubecapo-badge-muted";
    badge.textContent = text;
    bar.appendChild(badge);
}

/**
 * Removes injected indicator elements, floating details cards, and restores original text nodes.
 */
function hideIndicator() {
    clearDetailsClickOutside();

    if (targetElement) {
        queryElementOptional(targetElement, ".cubecapo-visual-overlay", HTMLElement)?.remove();

        for (const child of Array.from(targetElement.childNodes)) {
            if (child instanceof HTMLElement && child.classList.contains("cubecapo-hidden-text")) {
                const textNode = document.createTextNode(child.textContent || "");
                targetElement.replaceChild(textNode, child);
            } else if (child instanceof HTMLElement && child.classList.contains("cubecapo-hidden-child")) {
                child.classList.remove("cubecapo-hidden-child");
            }
        }
    }

    getOptionalElement("cubecapo-indicator", HTMLDivElement)?.remove();
    getOptionalElement("cubecapo-details-card", HTMLDivElement)?.remove();
}

/**
 * Hides original text nodes immediately while preserving element layout and structure.
 * @param {Element} scrambleElement - Target scramble DOM element.
 */
function hideOriginalText(scrambleElement) {
    for (const child of Array.from(scrambleElement.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE && (child.textContent || "").trim()) {
            const hideSpan = document.createElement("span");
            hideSpan.className = "cubecapo-hidden-text";
            hideSpan.textContent = child.textContent || "";
            scrambleElement.replaceChild(hideSpan, child);
        } else if (child instanceof HTMLElement && !child.classList.contains("cubecapo-visual-overlay")) {
            child.classList.add("cubecapo-hidden-child");
        }
    }
}

/**
 * Ensures the visual overlay span exists inside the scramble element.
 * @param {Element} scrambleElement
 * @returns {HTMLElement}
 */
function ensureVisualOverlay(scrambleElement) {
    let visualSpan = queryElementOptional(scrambleElement, ".cubecapo-visual-overlay", HTMLElement);
    if (!visualSpan) {
        visualSpan = document.createElement("span");
        visualSpan.className = "cubecapo-visual-overlay";
        scrambleElement.appendChild(visualSpan);
    }
    return visualSpan;
}

/**
 * Ensures the indicator bar exists directly above the scramble element.
 * @param {Element} scrambleElement
 * @returns {HTMLDivElement}
 */
function ensureIndicatorBar(scrambleElement) {
    let bar = getOptionalElement("cubecapo-indicator", HTMLDivElement);
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "cubecapo-indicator";
        bar.className = "cubecapo-indicator-bar";
        // Stop propagation so clicks inside the bar don't trigger timer actions
        bar.addEventListener("click", (e) => e.stopPropagation());
        if (scrambleElement.parentNode) {
            scrambleElement.parentNode.insertBefore(bar, scrambleElement);
        }
    }
    return bar;
}

/**
 * Creates a styled link-like action button for the indicator bar.
 * @param {string} id
 * @param {string} text
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function createActionButton(id, text, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = id;
    btn.className = "cubecapo-details-link";
    btn.textContent = text;
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
    });
    return btn;
}

/**
 * Builds the floating breakdown details card element.
 * @param {OptimizationResult} data
 * @returns {HTMLDivElement}
 */
function createDetailsCard(data) {
    const details = document.createElement("div");
    details.id = "cubecapo-details-card";
    details.className = "cubecapo-details-card";
    // Stop propagation so clicking inside the card doesn't trigger timer start/stop
    details.addEventListener("click", (e) => e.stopPropagation());

    const table = document.createElement("table");
    table.className = "cubecapo-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    const headers = [
        { text: "Move", alignRight: false },
        { text: "Grip", alignRight: false },
        { text: "Fingertrick", alignRight: false },
        { text: "Cost", alignRight: true },
    ];
    for (const h of headers) {
        const th = document.createElement("th");
        th.textContent = h.text;
        if (h.alignRight) th.className = "cubecapo-right";
        headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);

    const tbody = document.createElement("tbody");
    renderBreakdownTable(tbody, data.breakdown || [], (cost) => costToColor(cost, 5, -2));

    table.appendChild(thead);
    table.appendChild(tbody);
    details.appendChild(table);
    return details;
}

/**
 * Positions the floating details popup card relative to its trigger button within viewport bounds.
 * @param {HTMLDivElement} details
 * @param {HTMLElement} anchorBtn
 */
function positionDetailsCard(details, anchorBtn) {
    const rect = anchorBtn.getBoundingClientRect();
    details.style.position = "fixed";

    const spaceBelow = window.innerHeight - rect.bottom - 16;
    const spaceAbove = rect.top - 16;

    if (spaceBelow < 200 && spaceAbove > spaceBelow) {
        details.style.top = "auto";
        details.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        details.style.maxHeight = `${Math.min(spaceAbove, window.innerHeight - 32)}px`;
    } else {
        details.style.top = `${rect.bottom + 8}px`;
        details.style.bottom = "auto";
        details.style.maxHeight = `${Math.max(120, spaceBelow)}px`;
    }

    const cardWidth = 380;
    if (rect.left + cardWidth > window.innerWidth) {
        details.style.left = "auto";
        details.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    } else {
        details.style.left = `${Math.max(8, rect.left)}px`;
        details.style.right = "auto";
    }
}

/**
 * Cleans up any active outside-click listener for the details card.
 */
function clearDetailsClickOutside() {
    if (removeDetailsClickOutside) {
        removeDetailsClickOutside();
        removeDetailsClickOutside = null;
    }
}
