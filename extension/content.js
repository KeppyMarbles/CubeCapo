import { getOptionalElement, queryElementOptional } from "../shared/ui/dom.js";
import { renderBreakdownTable } from "../shared/ui/stats.js";
/** @import { OptimizationResult } from "../shared/cube/optimizer.js" */

const extAPI = /** @type {any} */ (globalThis).browser || globalThis.chrome;

/** @type {MutationObserver | null} */
let currentObserver = null;
/** @type {MutationObserver | null} */
let scrambleObserver = null;
/** @type {Element | null} */
let targetElement = null;
/** @type {string | null} */
let activeSelector = null;
let lastOriginalText = "";
let activeRequestId = 0;
let isShowingOptimized = true;
let pickerActive = false;
/** @type {Element | null} */
let hoverElement = null;
/** @type {HTMLDivElement | null} */
let pickerBanner = null;

/**
 * Generates a unique CSS selector string for an element.
 * @param {Element} el - Target DOM element.
 * @returns {string} Unique CSS selector string.
 */
function getUniqueSelector(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return "";
    if (el === document.body) return "body";
    if (el.id) {
        // Escape special characters in ID for CSS selector query matching
        return `#${CSS.escape(el.id)}`;
    }
    const path = [];
    /** @type {Element | null} */
    let curr = el;
    while (curr && curr.nodeType === Node.ELEMENT_NODE && curr !== document.body) {
        let selector = curr.nodeName.toLowerCase();
        if (curr.id) {
            selector += `#${CSS.escape(curr.id)}`;
            path.unshift(selector);
            break;
        } else {
            /** @type {Element | null} */
            let sibling = curr;
            let nth = 1;
            while ((sibling = sibling.previousElementSibling)) {
                if (sibling.nodeName.toLowerCase() === curr.nodeName.toLowerCase()) {
                    nth++;
                }
            }
            if (nth > 1 || curr.nextElementSibling) {
                selector += `:nth-of-type(${nth})`;
            }
        }
        path.unshift(selector);
        curr = curr.parentElement;
    }
    return path.join(" > ");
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
    // Observe text changes directly on scramble element
    const elem = targetElement;
    scrambleObserver = new MutationObserver(() => {
        if (elem) processScramble(elem);
    });

    scrambleObserver.observe(targetElement, {
        characterData: true,
        childList: true,
        subtree: true
    });

    // Run immediately
    processScramble(targetElement);
    return true;
}

/**
 * Triggers background optimization for a scramble element and manages UI state.
 * @param {Element} element - Target scramble DOM element.
 * @returns {Promise<void>}
 */
async function processScramble(element) {
    // Clone node or extract text excluding our own injected visual overlay span
    let rawText = "";
    for (const node of Array.from(element.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
            rawText += node.textContent || "";
        } else if (node instanceof HTMLElement) {
            if (node.classList.contains("cubecapo-hidden-text")) {
                rawText += node.textContent || "";
            } else if (!node.classList.contains("cubecapo-visual-overlay")) {
                rawText += node.textContent || "";
            }
        }
    }
    const text = rawText.trim();
    if (!text) return;
    
    // Ignore if this text is equal to lastOriginalText
    if (text === lastOriginalText) return;

    lastOriginalText = text;
    const requestId = ++activeRequestId;
    isShowingOptimized = true;

    showOptimizingState(element);

    try {
        // Send to background optimizer worker
        extAPI.runtime.sendMessage(
            {
                action: "OPTIMIZE_SCRAMBLE",
                scrambleText: text
            },
            /**
             * @param {OptimizationResult} response
             */
            async (response) => {
                // Ignore stale responses from earlier scramble text (e.g. "Scrambling..." placeholders)
                if (requestId !== activeRequestId) return;

                try {
                    if (extAPI.runtime.lastError) {
                        throw new Error(extAPI.runtime.lastError.message);
                    }
                    if (response && response.success) {
                        console.log("[Cube Capo] Optimization success:", response.bestScrambleStr);
                        showOptimizedState(element, response);
                    } else if (response && response.isParseError) {
                        console.log("[Cube Capo] Scramble ignored or not supported:", response.error);
                        showBanner(element, `Cube Capo: unknown scramble type`, false);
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

    const bar = document.createElement("div");
    bar.id = "cubecapo-indicator";
    bar.className = "cubecapo-indicator-bar";
    bar.addEventListener("click", (/** @type {Event} */ e) => e.stopPropagation());

    const badge = document.createElement("span");
    badge.className = isError ? "cubecapo-badge cubecapo-badge-error" : "cubecapo-badge cubecapo-badge-muted";
    badge.textContent = text;
    bar.appendChild(badge);

    if (scrambleElement.parentNode) {
        scrambleElement.parentNode.insertBefore(bar, scrambleElement);
    }
}

/**
 * Generates HSL background color style based on movement cost intensity.
 * @param {number} cost - Numerical move cost.
 * @returns {string} CSS inline style string.
 */
function costToColorStyle(cost) {
    const ratio = Math.max(-1, Math.min(1, (cost - 2) / 5));
    const hue = 60 - ratio * 60;
    return `background-color: hsl(${hue}, 100%, 85%); color: #0f172a;`;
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
            hideSpan.style.display = "none";
            hideSpan.textContent = child.textContent || "";
            scrambleElement.replaceChild(hideSpan, child);
        } else if (child instanceof HTMLElement && !child.classList.contains("cubecapo-visual-overlay")) {
            child.classList.add("cubecapo-hidden-child");
            child.style.display = "none";
        }
    }
}

/**
 * Sets up optimizing state UI displaying 'Transposing...' inside the scramble text area.
 * @param {Element} scrambleElement - Target scramble DOM element.
 */
function showOptimizingState(scrambleElement) {
    hideIndicator();
    hideOriginalText(scrambleElement);

    let visualSpan = queryElementOptional(scrambleElement, ".cubecapo-visual-overlay", HTMLElement);
    if (!visualSpan) {
        visualSpan = document.createElement("span");
        visualSpan.className = "cubecapo-visual-overlay";
        scrambleElement.appendChild(visualSpan);
    }
    visualSpan.textContent = "Transposing...";
}

/**
 * Renders the optimized scramble badge indicator, visual overlay, and details popup table card.
 * @param {Element} scrambleElement - Target scramble DOM element.
 * @param {OptimizationResult} data - Optimization result payload from background service worker.
 */
function showOptimizedState(scrambleElement, data) {
    // 1. Hide original text nodes immediately
    hideOriginalText(scrambleElement);
    
    let visualSpan = scrambleElement.querySelector(".cubecapo-visual-overlay");
    if (!visualSpan) {
        visualSpan = document.createElement("span");
        visualSpan.className = "cubecapo-visual-overlay";
        scrambleElement.appendChild(visualSpan);
    }
    visualSpan.textContent = data.bestScrambleStr || "";

    // 2. Ensure indicator bar exists above the element
    let bar = getOptionalElement("cubecapo-indicator", HTMLDivElement);
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "cubecapo-indicator";
        bar.className = "cubecapo-indicator-bar";
        // Stop propagation on clicks inside the indicator bar
        bar.addEventListener("click", (/** @type {Event} */ e) => e.stopPropagation());
        if (scrambleElement.parentNode) {
            scrambleElement.parentNode.insertBefore(bar, scrambleElement);
        }
    }

    bar.replaceChildren();

    const cubeSize = data.cubeSize || 3;
    const sizeStr = `${cubeSize}x${cubeSize}`;
    const inputNot = !data.resolvedNotation ? "Unknown" : (data.resolvedNotation === "sign" ? "SiGN" : "WCA");
    const notStr = `${inputNot}→WCA`;
    const bestCost = data.bestCost ?? 0;
    const transposedBadgeText = `(Config: ${data.profileName} | Cost: ${bestCost.toFixed(1)} | Size: ${sizeStr} | Notation: ${notStr})`;
    const originalBadgeText = "(Original)";

    const badge = document.createElement("span");
    badge.className = "cubecapo-badge";
    badge.textContent = isShowingOptimized ? transposedBadgeText : originalBadgeText;

    const toggleOriginalBtn = document.createElement("button");
    toggleOriginalBtn.type = "button";
    toggleOriginalBtn.id = "cubecapo-toggle-original";
    toggleOriginalBtn.className = "cubecapo-details-link";
    toggleOriginalBtn.textContent = isShowingOptimized ? "Show Original" : "Show Transposed";

    const toggleDetailsBtn = document.createElement("button");
    toggleDetailsBtn.type = "button";
    toggleDetailsBtn.id = "cubecapo-toggle-details";
    toggleDetailsBtn.className = "cubecapo-details-link";
    toggleDetailsBtn.textContent = "Details";

    const openSettingsBtn = document.createElement("button");
    openSettingsBtn.type = "button";
    openSettingsBtn.id = "cubecapo-open-settings";
    openSettingsBtn.className = "cubecapo-details-link";
    openSettingsBtn.textContent = "Settings";

    openSettingsBtn.addEventListener("click", (/** @type {Event} */ e) => {
        e.stopPropagation();
        extAPI.runtime.sendMessage({ 
            action: "OPEN_OPTIONS_PAGE",
            scrambleText: lastOriginalText
        });
    });

    bar.appendChild(badge);
    bar.appendChild(toggleOriginalBtn);
    bar.appendChild(toggleDetailsBtn);
    bar.appendChild(openSettingsBtn);

    // 3. Setup details table card (as a floating popup appended to body to prevent clipping)
    const existingDetails = getOptionalElement("cubecapo-details-card", HTMLDivElement);
    if (existingDetails) {
        existingDetails.remove();
    }

    const details = document.createElement("div");
    details.id = "cubecapo-details-card";
    details.className = "cubecapo-details-card";

    // Stop propagation so clicking inside the details card doesn't copy text or trigger csTimer start/stop
    details.addEventListener("click", (/** @type {Event} */ e) => e.stopPropagation());

    const table = document.createElement("table");
    table.className = "cubecapo-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    const headers = [
        { text: "Move", alignRight: false },
        { text: "Grip", alignRight: false },
        { text: "Fingertrick", alignRight: false },
        { text: "Cost", alignRight: true }
    ];

    for (const h of headers) {
        const th = document.createElement("th");
        th.textContent = h.text;
        if (h.alignRight) {
            th.className = "cubecapo-right";
        }
        headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);

    const tbody = document.createElement("tbody");
    renderBreakdownTable(tbody, data.breakdown || [], costToColorStyle);

    table.appendChild(thead);
    table.appendChild(tbody);
    details.appendChild(table);

    // Append to body so z-index floating positions correctly without parent page layout overflow cutting it off
    document.body.appendChild(details);

    // Bind original vs optimized toggle button
    toggleOriginalBtn.addEventListener("click", (/** @type {Event} */ e) => {
        e.stopPropagation();
        isShowingOptimized = !isShowingOptimized;
        if (isShowingOptimized && visualSpan) {
            visualSpan.textContent = data.bestScrambleStr || "";
            toggleOriginalBtn.textContent = "Show Original";
            badge.textContent = transposedBadgeText;
        } else if (visualSpan) {
            visualSpan.textContent = lastOriginalText;
            toggleOriginalBtn.textContent = "Show Transposed";
            badge.textContent = originalBadgeText;
        }
    });

    // Bind details toggle button click event
    toggleDetailsBtn.addEventListener("click", (/** @type {Event} */ e) => {
        e.stopPropagation();
        const isActive = details.classList.toggle("active");
        toggleDetailsBtn.textContent = isActive ? "Close" : "Details";

        if (isActive) {
            // Dynamically position the details popup card relative to the details button and viewport boundaries
            const rect = toggleDetailsBtn.getBoundingClientRect();
            details.style.position = "fixed";

            const spaceBelow = window.innerHeight - rect.bottom - 16;
            const spaceAbove = rect.top - 16;

            if (spaceBelow < 200 && spaceAbove > spaceBelow) {
                // Position above button if bottom viewport space is constrained
                details.style.top = "auto";
                details.style.bottom = `${window.innerHeight - rect.top + 8}px`;
                details.style.maxHeight = `${Math.min(spaceAbove, window.innerHeight - 32)}px`;
            } else {
                // Position below button
                details.style.top = `${rect.bottom + 8}px`;
                details.style.bottom = "auto";
                details.style.maxHeight = `${Math.max(120, spaceBelow)}px`;
            }

            // Handle horizontal boundary alignments so it does not overflow the right margin of the browser window
            const cardWidth = 380;
            if (rect.left + cardWidth > window.innerWidth) {
                details.style.left = "auto";
                details.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
            } else {
                details.style.left = `${Math.max(8, rect.left)}px`;
                details.style.right = "auto";
            }

            // Add close on click outside event handler
            const clickOutside = (/** @type {MouseEvent} */ event) => {
                // Do not close if clicking inside the details popup itself or clicking the details button again
                if (event.target instanceof Node && !details.contains(event.target) && event.target !== toggleDetailsBtn) {
                    details.classList.remove("active");
                    toggleDetailsBtn.textContent = "Details";
                    document.removeEventListener("click", clickOutside, true);
                }
            };
            // Defer attaching so this click trigger itself doesn't close it instantly
            setTimeout(() => {
                document.addEventListener("click", clickOutside, true);
            }, 10);
        }
    });
}

/**
 * Removes injected indicator elements, floating details cards, and restores original text nodes.
 */
function hideIndicator() {
    if (targetElement) {
        const visualSpan = queryElementOptional(targetElement, ".cubecapo-visual-overlay", HTMLElement);
        if (visualSpan) visualSpan.remove();

        for (const child of Array.from(targetElement.childNodes)) {
            if (child.nodeType === Node.ELEMENT_NODE && child instanceof HTMLElement && child.classList.contains("cubecapo-hidden-text")) {
                const textNode = document.createTextNode(child.textContent || "");
                targetElement.replaceChild(textNode, child);
            } else if (child.nodeType === Node.ELEMENT_NODE && child instanceof HTMLElement && child.classList.contains("cubecapo-hidden-child")) {
                child.classList.remove("cubecapo-hidden-child");
                child.style.display = "";
            }
        }
    }

    const bar = getOptionalElement("cubecapo-indicator", HTMLDivElement);
    if (bar) bar.remove();

    const details = getOptionalElement("cubecapo-details-card", HTMLDivElement);
    if (details) details.remove();
}

/**
 * Initializes scramble monitoring on the saved element and attaches observers only when enabled and configured.
 * @returns {Promise<void>}
 */
async function startMonitoring() {
    const selectorKey = `selector_${location.hostname}`;
    const store = await extAPI.storage.local.get(["enabled", selectorKey]);
    const savedSelector = store[selectorKey];
    if (store.enabled === false || !savedSelector) {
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
    if (currentObserver) {
        currentObserver.disconnect();
        currentObserver = null;
    }
}

/**
 * Handles page-wide observer to reconnect target element when DOM elements are added or replaced.
 */
function initPageObserver() {
    if (currentObserver || !activeSelector) return;

    currentObserver = new MutationObserver(() => {
        if (!activeSelector) {
            stopPageObserver();
            return;
        }
        // If targetElement is missing or detached from DOM tree, reconnect using the saved selector
        if (!targetElement || !document.body.contains(targetElement)) {
            if (targetElement) {
                console.log("[Cube Capo] Target element was detached from DOM. Re-querying selector...");
                stopMonitoring();
            }
            connectTarget(activeSelector);
        }
    });

    // Only observe DOM node structure additions/removals across body
    currentObserver.observe(document.body, {
        childList: true,
        subtree: true
    });
}

/**
 * Launches interactive visual element picker for custom scramble element selection.
 */
function startPicker() {
    if (pickerActive) return;
    pickerActive = true;

    // Create selection cover/overlay message banner
    const overlay = document.createElement("div");
    overlay.className = "cubecapo-picker-overlay";
    
    pickerBanner = document.createElement("div");
    pickerBanner.className = "cubecapo-picker-banner";
    pickerBanner.textContent = "Click on the Rubik's cube scramble element (Press ESC to cancel)";
    overlay.appendChild(pickerBanner);
    document.body.appendChild(overlay);

    const onMouseOver = (/** @type {MouseEvent} */ e) => {
        e.stopPropagation();
        if (hoverElement) {
            hoverElement.classList.remove("cubecapo-picker-hover");
        }
        hoverElement = /** @type {Element | null} */ (e.target);
        // Avoid highlighting our own picker overlay
        if (hoverElement && !overlay.contains(hoverElement)) {
            hoverElement.classList.add("cubecapo-picker-hover");
        }
    };

    const onClick = (/** @type {MouseEvent} */ e) => {
        e.preventDefault();
        e.stopPropagation();
        
        if (hoverElement && !overlay.contains(hoverElement)) {
            const selector = getUniqueSelector(hoverElement);
            extAPI.storage.local.set({ [`selector_${location.hostname}`]: selector }, () => {
                console.log(`Saved selector for ${location.hostname}: ${selector}`);
                cleanupPicker();
                // Restart monitoring with new selector
                startMonitoring();
            });
        }
    };

    const onKeyDown = (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Escape") {
            cleanupPicker();
        }
    };

    const cleanupPicker = () => {
        pickerActive = false;
        overlay.remove();
        if (hoverElement) {
            hoverElement.classList.remove("cubecapo-picker-hover");
            hoverElement = null;
        }
        document.removeEventListener("mouseover", onMouseOver, true);
        document.removeEventListener("click", onClick, true);
        document.removeEventListener("keydown", onKeyDown, true);
    };

    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
}

// Message listener from popup/settings
extAPI.runtime.onMessage.addListener((/** @type {any} */ message, /** @type {any} */ sender, /** @type {any} */ sendResponse) => {
    if (message.action === "START_PICKER") {
        startPicker();
        sendResponse({ success: true });
    } else if (message.action === "SETTINGS_CHANGED") {
        startMonitoring();
        sendResponse({ success: true });
    } else if (message.action === "STATE_CHANGED") {
        startMonitoring();
        sendResponse({ success: true });
    }
});

// Run at startup
(async () => {
    const store = await extAPI.storage.local.get(["enabled"]);
    // Default to enabled if not set
    if (store.enabled === undefined) {
        await extAPI.storage.local.set({ enabled: true });
    }
    await startMonitoring();
})();
