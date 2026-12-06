import { ScrambleParser } from "../cube/parser.js";
import { costToColor, formatFingertrick } from "./stats.js";
import { defaultCostConfiguration, defaultFormatOptions, defaultSearchOptions, defaultScrambleOptions, defaultParseOptions, defaultFingertricks, defaultColorScheme, strategyPresets } from "../defaults.js";
import { Move } from "../cube/move.js";
import { THUMB_POSITIONS, RIGHT_FINGERTRICKS, LEFT_FINGERTRICKS, mirrorRightFingertrick, mirrorLeftFingertrick } from "../cube/evaluator.js";
import { cloneTemplate, getElement, queryElement, queryElementOptional, queryElements } from "./dom.js";
import { getStorageItem, setStorageItem, removeStorageItem, notifySettingsChanged } from "../storage.js";
import { DEFAULT_PROFILE_NAME, CUSTOM_PROFILE_NAME, migrateConfig, persistActiveProfile, loadProfiles, saveProfiles, loadActiveProfileName, saveActiveProfileName, uniqueProfileName, parseImportedProfile, resolveProfile, createBranch, createStoredProfile, removeProfile, isOverridden } from "../profiles.js";
/** @import { Profile, ProfileMap } from "../profiles.js" */
/** @import { CostConfig, TransitionConfig, ThumbPosition, RightFingertrick, LeftFingertrick } from "../cube/evaluator.js" */
/** @import { RunOptions, SearchOptions, ScrambleOptions, FormatOptions } from "../cube/optimizer.js" */
/** @import { ParseResult, ParseOptions, NotationMode } from "../cube/parser.js" */
/** @import { MoveKey } from "../cube/move.js" */
/** @import { ColorSchemeConfig } from "../cube/util.js" */

const AUTOSAVE_DELAY_MS = 300;

/**
 * @typedef {Object} GroupControl
 * @property {string} label
 * @property {string[]} targets
 */

/**
 * Set up everything needed for the user to configure the optimizer
 * @param {(config: CostConfig, scramble: ParseResult, options: RunOptions, transitions: TransitionConfig) => void} onSubmit
 * @param {() => void} [onFormatChange] Called whenever a format option changes
 */
export async function setupForm(onSubmit, onFormatChange) {
    let initialConfig = await loadCostConfig();
    if (initialConfig)
        initialConfig = migrateConfig(initialConfig, defaultCostConfiguration);
    else
        initialConfig = defaultCostConfiguration;

    let initialTransitions = await loadTransitionConfig();
    if (!initialTransitions || !initialTransitions.right) {
        initialTransitions = defaultFingertricks;
    }
    let currentTransitions = structuredClone(initialTransitions);

    /**
     * Set scramble input value, clean up pending storage, and trigger auto-submit
     * @param {string} text 
     */
    const applyScrambleAndSubmit = (text) => {
        const input = getElement("scramble", HTMLInputElement);
        input.value = text || "";

        if (text) {
            setTimeout(() => {
                getElement("submitButton", HTMLButtonElement).click();
            }, 50);
        }
    };

    let pendingClaim = Promise.resolve();
    const consumePendingScramble = () => {
        pendingClaim = pendingClaim.then(async () => {
            const pending = String(await getStorageItem("pendingScramble", "") || "");
            if (!pending) return;
            await removeStorageItem("pendingScramble");
            applyScrambleAndSubmit(pending);
        });
        return pendingClaim;
    };

    // Initial scramble population on setup
    const urlScramble = new URLSearchParams(window.location.search).get("scramble");
    if (urlScramble) {
        applyScrambleAndSubmit(urlScramble);
    } else {
        await consumePendingScramble();
    }

    // Real-time updates for already-open settings tabs
    if (typeof chrome !== "undefined") {
        chrome.storage?.onChanged?.addListener((changes, area) => {
            if (area === "local" && changes.pendingScramble?.newValue) {
                consumePendingScramble();
            }
        });

        chrome.runtime?.onMessage?.addListener((msg) => {
            if (msg.action === "LOAD_PENDING_SCRAMBLE") {
                consumePendingScramble();
            }
        });
    }

    const form = getElement("costForm", HTMLFormElement);

    {
        /** @type {Record<string, string>} */
        const formAlias = {
            "regrip": "Base Regrip",
            "regripPerStep": "Regrip Per Step",
            //"double": "Double Move",
            "repeatPenalty": "Repeat Penalty",
            "perSliceFingertrick": "Slice Fingertrick",
            "handedness": "Dominant Hand",
            "rotation": "Rotation",
            "rotation_double": "Double Rotation",
        };

        /** @type {Record<string, string>} */
        const formTitles = {
            "regrip": "Cost of a full hand regrip (e.g. going from front thumb to back thumb)",
            "regripPerStep": "Multiplier on top of base regrip proportional to the distance moved (e.g. front thumb to up thumb is 1 step, but front thumb to back thumb is 2 steps)",
            //"double": "Cost of double move relative to a single move",
            "repeatPenalty": "Cost penalty for doing the same fingertrick twice in a row",
            "perSliceFingertrick": "If fingertrick cost should be applied for each effective slice",
            "handedness": "Choose dominant hand for fingertrick tiebreaks. Currently has minimal effect due to lack of slice moves. Change fingertrick costs to see more or less of a certain hand.",
            
            "x": "Cost to perform an X rotation",
            "y": "Cost to perform a Y rotation",
            "z": "Cost to perform a Z rotation",
            "rotation": "Cost to execute a single 90° full-cube rotation",
            "rotation_double": "Cost to execute a double 180° full-cube rotation",
        };

        /** @type {Record<string, string>} */
        const formTypes = {
            "perSliceFingertrick": "checkbox",
            "handedness": "select"
        };
      
        /** @type {Record<string, (key: string) => number>} */
        const columnClassifiers = {
            "alpha": (key) => ["x", "y", "z"].includes(key) ? 2 : (key === key.toLowerCase() ? 1 : 0),
        };

        for (const [groupName, groupValue] of Object.entries(initialConfig)) {
            const groupDiv = queryElementOptional(form, `[data-group="${groupName}"]`, HTMLElement);
            if (!groupDiv || typeof groupValue !== "object" || !groupValue) continue;

            const getColumnIndex = columnClassifiers[groupName] || (() => 0);
            /** @type {Map<number, HTMLDivElement>} */
            const colMap = new Map();

            // Costs that have a left/right mirror are edited as linked pairs
            const pairGroup = COST_PAIR_GROUPS[groupName];
            const pairedKeys = new Set(pairGroup ? pairGroup.pairs.flatMap(pair => [pair.left, pair.right]) : []);
            if (pairGroup)
                groupDiv.appendChild(buildCostPairs(groupName, groupValue, pairGroup));

            for (const [key, val] of Object.entries(groupValue)) {
                if (pairedKeys.has(key)) continue;
                const colIdx = getColumnIndex(key);
                if (!colMap.has(colIdx)) {
                    colMap.set(colIdx, cloneTemplate("costColumnTemplate", HTMLDivElement));
                }
                const colDiv = colMap.get(colIdx);
                if (!colDiv) continue;

                const isSelect = formTypes[key] === "select";
                const label = cloneTemplate(isSelect ? "costSelectTemplate" : "costInputTemplate", HTMLLabelElement);
                // Text goes before the control, which is already inside the label
                label.prepend(formAlias[key] || (groupName === "fingertrick" ? formatFingertrick(key, false) : key));
                label.title = formTitles[key] || "";

                if (isSelect) {
                    const select = queryElement(label, "select", HTMLSelectElement);
                    select.name = `${groupName}.${key}`;
                    select.dataset.path = `costConfig.${groupName}.${key}`;
                    select.value = String(val || "right");
                } else {
                    const input = queryElement(label, "input", HTMLInputElement);
                    input.type = formTypes[key] || "number";
                    input.name = `${groupName}.${key}`;
                    input.dataset.path = `costConfig.${groupName}.${key}`;
                    if (input.type === "checkbox") {
                        input.checked = Boolean(val);
                    } else {
                        input.step = "0.5";
                        input.value = String(val);
                        input.dataset.valueType = "additive";
                    }
                }
                colDiv.appendChild(label);
            }

            // Append columns sorted by index
            if (colMap.size > 0) {
                const gridDiv = cloneTemplate("costGridTemplate", HTMLDivElement);
                const sortedIndices = Array.from(colMap.keys()).sort((a, b) => a - b);
                for (const idx of sortedIndices) {
                    const col = colMap.get(idx);
                    if (col) gridDiv.appendChild(col);
                }
                groupDiv.appendChild(gridDiv);
            }
        }
    }

    applyScrambleOptionsValues(await loadOptions("scrambleOptions", defaultScrambleOptions));
    applyParseOptionsValues(await loadOptions("parseOptions", defaultParseOptions));
    applySearchOptionsValues(await loadOptions("searchOptions", defaultSearchOptions));
    applyFormatOptionsValues(await loadOptions("formatOptions", defaultFormatOptions));

    const transitionsTabEl = getElement("transitions", HTMLElement);
    // Replaced whenever the transitions tab is rendered
    let refreshTransitionHighlights = () => {};

    // Compute (search) options are global settings that autosave independently of profiles
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let searchSaveTimer;
    const saveSearchOptionsNow = async () => {
        clearTimeout(searchSaveTimer);
        searchSaveTimer = undefined;
        const opts = collectSearchOptionsValues();
        if (hasNaN(opts)) return;
        await saveOptions("searchOptions", opts);
        notifySettingsChanged();
    };
    const scheduleSearchOptionsSave = () => {
        clearTimeout(searchSaveTimer);
        searchSaveTimer = setTimeout(saveSearchOptionsNow, AUTOSAVE_DELAY_MS);
    };
    window.addEventListener("pagehide", () => {
        if (searchSaveTimer !== undefined) saveSearchOptionsNow();
    });

    // Attach change detection to computation settings
    const computeInputIds = [
        "depth",
        "iterations",
        "maxRegripBranches",
        "searchStartingOrientations",
        "pruneStartingOrientations",
        "memoize",
        "wideReplace",
        "searchRegrips",
        "injectXRotations",
        "injectYRotations",
        "injectZRotations",
        //"wideReplaceDouble",
        "partitionLength",
        //"cubeSize"
    ];
    computeInputIds.forEach(id => {
        const el = getElement(id, HTMLElement);
        el.addEventListener("input", () => {
            updatePresetHighlight();
            scheduleSearchOptionsSave();
        });
        el.addEventListener("change", () => {
            updatePresetHighlight();
            saveSearchOptionsNow();
        });
    });

    // Strategy Preset quick buttons
    const applyPreset = (/** @type {Partial<RunOptions>} */ preset) => {
        applySearchOptionsValues(preset);
        updatePresetHighlight();
        saveSearchOptionsNow();
    };

    const presetButtons = [
        { button: getElement("presetFast", HTMLButtonElement), preset: strategyPresets.fast },
        { button: getElement("presetBalanced", HTMLButtonElement), preset: strategyPresets.balanced },
        { button: getElement("presetExhaustive", HTMLButtonElement), preset: strategyPresets.exhaustive },
    ];
    presetButtons.forEach(({ button, preset }) => button.addEventListener("click", () => applyPreset(preset)));

    // Highlight the preset that the current search options match
    const updatePresetHighlight = () => {
        const current = new Map(Object.entries(collectSearchOptionsValues()));
        for (const { button, preset } of presetButtons)
            button.classList.toggle("active", Object.entries(preset).every(([key, value]) => current.get(key) === value));
    };
    updatePresetHighlight();

    // Format options are global settings that autosave independently of profiles and trigger live updates
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let formatSaveTimer;
    const saveFormatOptionsNow = async () => {
        clearTimeout(formatSaveTimer);
        formatSaveTimer = undefined;
        await saveOptions("formatOptions", collectFormatOptionsValues());
        notifySettingsChanged();
    };
    const scheduleFormatOptionsSave = () => {
        clearTimeout(formatSaveTimer);
        formatSaveTimer = setTimeout(saveFormatOptionsNow, AUTOSAVE_DELAY_MS);
    };
    window.addEventListener("pagehide", () => {
        if (formatSaveTimer !== undefined) saveFormatOptionsNow();
    });

    // Attach change detection to color scheme settings
    const colorInputIds = [
        "colorSchemeU",
        "colorSchemeD",
        "colorSchemeF",
        "colorSchemeB",
        "colorSchemeR",
        "colorSchemeL"
    ];
    colorInputIds.forEach(id => {
        const el = getElement(id, HTMLInputElement);
        el.addEventListener("input", () => {
            scheduleFormatOptionsSave();
            onFormatChange?.();
        });
        el.addEventListener("change", () => {
            saveFormatOptionsNow();
            onFormatChange?.();
        });
    });

    const formatInputIds = [ 
        "showGrips", 
        //"showBoundaries", 
        "wedgeNotation", 
        "showOrientationColors", 
        "compactOrientationColors",
        "reorient"
    ];
    const updateCompactOrientationDisabled = () => {
        getElement("compactOrientationColors", HTMLInputElement).disabled = !getElement("showOrientationColors", HTMLInputElement).checked;
    };
    updateCompactOrientationDisabled();
    formatInputIds.forEach(id => {
        const el = getElement(id, HTMLElement);
        el.addEventListener("change", () => {
            if (id === "showOrientationColors") updateCompactOrientationDisabled();
            saveFormatOptionsNow();
            onFormatChange?.();
        });
    });

    /** @returns {Profile} */
    const collectProfile = () => ({
        costConfig: collectCostConfig(form, initialConfig),
        transitionConfig: structuredClone(currentTransitions),
    });

    getElement("cubeSize", HTMLSelectElement).addEventListener("change", async (e) => {
        if (!(e.target instanceof HTMLSelectElement)) return;
        await saveOptions("scrambleOptions", collectScrambleOptionsValues());
        notifySettingsChanged();
    });

    getElement("notationMode", HTMLSelectElement).addEventListener("change", async (e) => {
        if (!(e.target instanceof HTMLSelectElement)) return;
        await saveOptions("parseOptions", collectParseOptionsValues());
        notifySettingsChanged();
    });

    // Controls that edit the active profile; these are disabled for the read-only Default profile
    const PROFILE_CONTROLS = "#mainTabPenalties :is(input, select, .btn-adjust, .btn-zero, .btn-link-toggle:not(.locked))";

    let isReadOnly = false;

    // Fingertrick costs only matter for the fingertricks the execution config uses
    const updateUnusedFingertricks = () => {
        const used = getUsedFingertricks(currentTransitions);
        for (const input of queryElements(form, '[name^="fingertrick."]', HTMLInputElement)) {
            const key = input.name.split(".")[1];
            const unused = HAND_FINGERTRICKS.has(key) && !used.has(key);
            input.disabled = isReadOnly || unused;
            input.title = unused ? "Not used by the Execution configuration" : "";
            input.classList.toggle("unused", unused);
        }
        for (const row of queryElements(form, '[data-group="fingertrick"] .cost-pair-row', HTMLElement))
            row.classList.toggle("unused", queryElements(row, "input", HTMLInputElement).every(input => input.classList.contains("unused")));
    };

    /** @param {boolean} readOnly */
    const updateReadOnly = (readOnly) => {
        isReadOnly = readOnly;
        for (const el of queryElements(form, PROFILE_CONTROLS, HTMLElement))
            el.toggleAttribute("disabled", readOnly);
        getElement("readOnlyNotice", HTMLElement).classList.toggle("hidden", !readOnly);
        form.classList.toggle("read-only", readOnly);
        refreshTransitionHighlights = renderTransitionsTab(transitionsTabEl, currentTransitions, () => handleSettingsChange(), readOnly, isPathOverridden);
        updateUnusedFingertricks();
    };

    /**
     * Show a profile's values in the form without saving
     * @param {Profile} profile
     * @param {boolean} readOnly
     */
    const showProfileInForm = (profile, readOnly) => {
        applyConfig(form, profile.costConfig);
        currentTransitions = structuredClone(profile.transitionConfig);
        updateReadOnly(readOnly);
        updateCostInputColors(form);
    };

    // Profiles: the active settings live in the flat storage keys (read by the extension);
    // named profiles are stored separately. Edits to the active profile are autosaved to both.
    let profiles = await loadProfiles();
    let activeProfileName = await loadActiveProfileName();
    if (activeProfileName !== DEFAULT_PROFILE_NAME && !(activeProfileName in profiles))
        activeProfileName = DEFAULT_PROFILE_NAME;

    // Each profile as it was when the page opened (or when it was created), for resetting
    /** @type {ProfileMap} */
    const baselines = structuredClone(profiles);

    const listEl = getElement("profileList", HTMLElement);
    const activeProfileCard = getElement("activeProfileCard", HTMLElement);

    /** @param {string} name */
    const getProfile = (name) => resolveProfile(name, profiles);

    // Whether the active profile changes a setting from its base's
    /** @param {string} path */
    const isPathOverridden = (path) => activeProfileName !== DEFAULT_PROFILE_NAME && profiles[activeProfileName].base !== null && isOverridden(profiles[activeProfileName].overrides, path);

    const highlightOverrides = () => {
        for (const el of queryElements(form, "[data-path]", HTMLElement))
            el.classList.toggle("overridden", el.dataset.path !== undefined && isPathOverridden(el.dataset.path));
        refreshTransitionHighlights();
    };

    /** @param {Profile} profile */
    const persistActiveSettings = async (profile) => {
        await persistActiveProfile(profile);
        notifySettingsChanged();
    };

    /**
     * Show a profile in the form
     * @param {Profile} profile
     */
    const applyProfile = (profile) => {
        showProfileInForm(profile, activeProfileName === DEFAULT_PROFILE_NAME);
    };

    // Show the active profile again after something it inherits from changed
    const syncActiveProfile = async () => {
        const profile = getProfile(activeProfileName);
        applyProfile(profile);
        await persistActiveSettings(profile);
    };

    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let saveTimer;

    const flushPendingSave = async () => {
        if (saveTimer === undefined) return;
        clearTimeout(saveTimer);
        saveTimer = undefined;
        await saveProfiles(profiles);
        if (activeProfileName !== DEFAULT_PROFILE_NAME)
            await persistActiveSettings(getProfile(activeProfileName));
    };
    window.addEventListener("pagehide", flushPendingSave);

    // Called whenever a profile setting is edited
    const handleSettingsChange = () => {
        updateUnusedFingertricks();
        if (activeProfileName === DEFAULT_PROFILE_NAME) return;

        const profile = collectProfile();
        // Wait for the user to finish typing rather than saving a half-entered number
        if (hasNaN(profile.costConfig)) return;

        profiles[activeProfileName] = createStoredProfile(profiles[activeProfileName].base, profile, profiles);
        render();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(flushPendingSave, AUTOSAVE_DELAY_MS);
    };

    /** @param {string} name */
    const activate = async (name) => {
        if (name === activeProfileName) return;
        await flushPendingSave();
        const profile = getProfile(name);
        activeProfileName = name;
        applyProfile(profile);
        await persistActiveSettings(profile);
        await saveActiveProfileName(name);
        render();
    };

    /** @type {Record<string, (name: string) => void | Promise<void>>} */
    const actions = {
        reset: async (name) => {
            if (!confirm(`Reset "${name}" to how it was when the page was opened?`)) return;
            profiles[name] = structuredClone(baselines[name]);
            await saveProfiles(profiles);
            // The active profile may be this one or inherit from it
            await syncActiveProfile();
            render();
        },

        rename: async (name) => {
            const newName = promptProfileName("Rename profile:", name, profiles, name);
            if (newName === null || newName === name) return;

            // Rebuild the maps so the renamed profile keeps its position
            /** @type {ProfileMap} */
            const renamed = {};
            /** @type {ProfileMap} */
            const renamedBaselines = {};
            for (const key of Object.keys(profiles)) {
                const newKey = key === name ? newName : key;
                renamed[newKey] = profiles[key];
                renamedBaselines[newKey] = baselines[key];
                // Profiles based on this one follow the new name
                for (const stored of [renamed[newKey], renamedBaselines[newKey]]) {
                    if (stored.base === name) stored.base = newName;
                }
            }
            profiles = renamed;
            Object.keys(baselines).forEach(key => delete baselines[key]);
            Object.assign(baselines, renamedBaselines);

            await saveProfiles(profiles);
            if (activeProfileName === name) {
                activeProfileName = newName;
                await saveActiveProfileName(newName);
            }
            render();
        },

        // A new profile that follows this one, changing only what the user edits
        branch: async (name) => {
            const branchName = uniqueProfileName(name === DEFAULT_PROFILE_NAME ? CUSTOM_PROFILE_NAME : `${name} branch`, profiles);
            profiles[branchName] = createBranch(name);
            baselines[branchName] = structuredClone(profiles[branchName]);
            await saveProfiles(profiles);
            await activate(branchName);
        },

        // A new profile with the same base and changes, which doesn't follow this one
        duplicate: async (name) => {
            const copyName = uniqueProfileName(`${name} copy`, profiles);
            profiles[copyName] = name === DEFAULT_PROFILE_NAME ? createStoredProfile(null, getProfile(name), profiles) : structuredClone(profiles[name]);
            baselines[copyName] = structuredClone(profiles[copyName]);
            await saveProfiles(profiles);
            await activate(copyName);
        },

        export: (name) => exportProfile(name, profiles[name]?.base ?? undefined, getProfile(name)),

        delete: async (name) => {
            const dependants = Object.keys(profiles).filter(key => profiles[key].base === name);
            const note = dependants.length ? ` Profiles based on it will keep their settings and ${profiles[name].base === null ? "become standalone" : `be based on "${profiles[name].base}" instead`}.` : "";
            if (!confirm(`Delete profile "${name}"?${note} This can't be undone.`)) return;
            for (const key of removeProfile(name, profiles))
                baselines[key] = structuredClone(profiles[key]);
            delete baselines[name];
            await saveProfiles(profiles);
            if (activeProfileName === name) {
                activeProfileName = DEFAULT_PROFILE_NAME;
                const profile = getProfile(activeProfileName);
                applyProfile(profile);
                await persistActiveSettings(profile);
                await saveActiveProfileName(activeProfileName);
            }
            render();
        },
    };

    listEl.addEventListener("click", async (e) => {
        if (!(e.target instanceof Element)) return;
        const card = e.target.closest(".profile-card");
        if (!(card instanceof HTMLElement) || card.dataset.name === undefined) return;

        const button = e.target.closest("button");
        if (!button) {
            await activate(card.dataset.name);
        }
        else if (!button.disabled && button.dataset.action !== undefined) {
            await actions[button.dataset.action](card.dataset.name);
        }
    });

    const render = () => {
        activeProfileCard.textContent = activeProfileName;
        listEl.replaceChildren();
        for (const name of [DEFAULT_PROFILE_NAME, ...Object.keys(profiles)]) {
            const isDefault = name === DEFAULT_PROFILE_NAME;
            const isModified = !isDefault && JSON.stringify(profiles[name]) !== JSON.stringify(baselines[name]);

            const card = cloneTemplate("profileCardTemplate", HTMLElement);
            card.dataset.name = name;
            card.classList.toggle("active", name === activeProfileName);
            queryElement(card, ".profile-name", HTMLElement).textContent = name;
            queryElement(card, ".profile-base", HTMLElement).textContent = isDefault || profiles[name].base === null ? "" : `based on ${profiles[name].base}`;

            // The built-in default profile can't be changed
            queryElement(card, '[data-action="reset"]', HTMLButtonElement).disabled = !isModified;
            queryElement(card, '[data-action="rename"]', HTMLButtonElement).disabled = isDefault;
            queryElement(card, '[data-action="delete"]', HTMLButtonElement).disabled = isDefault;

            listEl.appendChild(card);
        }
        highlightOverrides();
    };

    const importFile = getElement("importFile", HTMLInputElement);
    getElement("importButton", HTMLButtonElement).addEventListener("click", () => importFile.click());
    importFile.addEventListener("change", async () => {
        const file = importFile.files?.[0];
        if (!file) return;

        try {
            const { name, profile } = parseImportedProfile(JSON.parse(await file.text()), file.name.replace(/\.json$/i, ""));
            const importedName = uniqueProfileName(name, profiles);
            profiles[importedName] = createStoredProfile(DEFAULT_PROFILE_NAME, profile, profiles);
            baselines[importedName] = structuredClone(profiles[importedName]);
            await saveProfiles(profiles);
            render();
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            alert("Error importing configuration: " + msg);
        }
        finally {
            importFile.value = "";
        }
    });

    // The extension popup can switch the active profile while this page is open
    if (typeof chrome !== "undefined") {
        chrome.storage?.onChanged?.addListener(async (changes, area) => {
            const switchedTo = changes.activeProfile?.newValue;
            if (area !== "local" || typeof switchedTo !== "string" || switchedTo === activeProfileName) return;
            if (switchedTo !== DEFAULT_PROFILE_NAME && !(switchedTo in profiles)) return;

            // Keep edits to the old profile, but don't overwrite the active settings the popup just wrote
            clearTimeout(saveTimer);
            saveTimer = undefined;
            await saveProfiles(profiles);

            activeProfileName = switchedTo;
            applyProfile(getProfile(switchedTo));
            render();
        });
    }

    // The active profile is the source of truth for the form and the active settings
    const profile = getProfile(activeProfileName);
    showProfileInForm(profile, activeProfileName === DEFAULT_PROFILE_NAME);
    await persistActiveSettings(profile);
    render();

    // Submit handler
    const submitButton = getElement("submitButton", HTMLButtonElement);
    submitButton.addEventListener("click", async (e) => {
        e.preventDefault();
        if (submitButton.disabled) return;

        const errEl = getElement("errorMessage", HTMLElement);
        errEl.textContent = "";
        try {
            const config = collectCostConfig(form, initialConfig);
            const scrambleInput = getElement("scramble", HTMLInputElement);
            const rawText = scrambleInput.value.trim();
            if (!rawText) {
                throw new Error("Please enter a scramble to analyze.");
            }
            const parseResult = ScrambleParser.parse(rawText, collectParseOptionsValues());
            const options = { ...collectSearchOptionsValues(), ...collectScrambleOptionsValues() };

            submitButton.disabled = true;
            submitButton.classList.add("loading");
            // Let the browser paint the disabled button and spinner before running the synchronous search
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
            onSubmit(config, parseResult, options, currentTransitions);
        } 
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errEl.textContent = "Error: " + msg;
        }
        finally {
            submitButton.disabled = false;
            submitButton.classList.remove("loading");
        }
    });

    // Level 1 Main Tabs (Move Execution vs Cost Penalties vs Search Strategy vs Format vs Profile)
    const MAIN_TAB_MAP = /** @type {const} */ ({
        execution: "mainTabExecution",
        penalties: "mainTabPenalties",
        strategy: "mainTabStrategy",
        format: "mainTabFormat",
        profile: "mainTabProfile",
    });

    queryElements(document, '.main-tab-btn', HTMLButtonElement).forEach(btn => {
        btn.addEventListener('click', () => {
            queryElements(document, '.main-tab-btn', HTMLButtonElement).forEach(b => b.classList.remove('active'));
            queryElements(document, '.main-tab-content', HTMLElement).forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            const target = btn.dataset.mainTab;
            if (target && target in MAIN_TAB_MAP) {
                getElement(MAIN_TAB_MAP[/** @type {keyof typeof MAIN_TAB_MAP} */ (target)], HTMLElement).classList.add('active');
            }
        });
    });

    // Level 2 Cost Penalties Subtabs
    queryElements(document, '.subtab-btn[data-cost-tab]', HTMLButtonElement).forEach(btn => {
        btn.addEventListener('click', () => {
            queryElements(document, '.subtab-btn[data-cost-tab]', HTMLButtonElement).forEach(b => b.classList.remove('active'));
            queryElements(document, '.cost-tab-content', HTMLElement).forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            const targetTab = btn.dataset.costTab;
            if (targetTab) {
                getElement(targetTab, HTMLElement).classList.add('active');
            }
        });
    });

    addGroupControls(form, "fingertrick", [
        { label: "Pushes", targets: ["right_index_push", "right_middle_push", "right_ring_push", "left_index_push", "left_middle_push", "left_ring_push"]},
        { label: "Index Finger", targets: ["right_index", "right_index_push", "right_index_front", "right_index_middle", "left_index", "left_index_push", "left_index_front", "left_index_middle"]},
        { label: "Middle Finger", targets: ["right_middle", "right_middle_push", "left_middle", "left_middle_push"]},
        { label: "Ring Finger", targets: ["right_ring", "right_ring_middle", "right_ring_push", "left_ring", "left_ring_middle", "left_ring_push"]},
        { label: "Pinky Finger", targets: ["right_pinky", "right_pinky_ring", "left_pinky", "left_pinky_ring"]},
        { label: "Thumbs", targets: ["right_thumb", "left_thumb"]},
        { label: "Twist Up", targets: ["right_twist_up", "right_twist_up_double", "left_twist_up", "left_twist_up_double"]},
        { label: "Twist Down", targets: ["right_twist_down", "right_twist_down_double", "left_twist_down", "left_twist_down_double"]},
        { label: "", targets: []},
        { label: "Right Hand", targets: ["right_index", "right_index_push", "right_index_front", "right_index_middle", "right_middle", "right_middle_push", "right_ring", "right_ring_middle", "right_ring_push", "right_pinky", "right_pinky_ring", "right_thumb", "right_twist_up", "right_twist_up_double", "right_twist_down", "right_twist_down_double"]},
        { label: "Left Hand", targets: ["left_index", "left_index_push", "left_index_front", "left_index_middle", "left_middle", "left_middle_push", "left_ring", "left_ring_middle", "left_ring_push", "left_pinky", "left_pinky_ring", "left_thumb", "left_twist_up", "left_twist_up_double", "left_twist_down", "left_twist_down_double"]},
        { label: "", targets: []},
        { label: "Rotations", targets: ["rotation", "rotation_double"]},
    ]);

    addGroupControls(form, "grip", [
        { label: "Left Thumb Front", targets: ["F F", "F U", "F D", "F Bu", "F Bd"]},
        { label: "Left Thumb Up", targets: ["U F", "U U", "U D", "U Bu", "U Bd"]},
        { label: "Left Thumb Down", targets: ["D F", "D U", "D D", "D Bu", "D Bd"]},
        { label: "Left Thumb Back", targets: ["Bu F", "Bu U", "Bu D", "Bu Bu", "Bu Bd", "Bd F", "Bd U", "Bd D", "Bd Bu", "Bd Bd"]},
        { label: "", targets: []},
        { label: "Right Thumb Front", targets: ["F F", "U F", "D F", "Bu F", "Bd F"]},
        { label: "Right Thumb Up", targets: ["F U", "U U", "D U", "Bu U", "Bd U"]},
        { label: "Right Thumb Down", targets: ["F D", "U D", "D D", "Bu D", "Bd D"]},
        { label: "Right Thumb Back", targets: ["F Bu", "U Bu", "D Bu", "Bu Bu", "Bd Bu", "F Bd", "U Bd", "D Bd", "Bu Bd", "Bd Bd"]},
        { label: "", targets: []},
        { label: "Both Up or Down", targets: ["U U", "D D"]},
        { label: "Both Back", targets: ["Bd Bd", "Bu Bu", "Bd Bu", "Bu Bd"]},
    ]);

    addGroupControls(form, "alpha", [
        { label: "Front", targets: ["F", "f"]},
        { label: "Back", targets: ["B", "b"]},
        { label: "Right", targets: ["R", "r"]},
        { label: "Left", targets: ["L", "l"]},
        { label: "Up", targets: ["U", "u"]},
        { label: "Down", targets: ["D", "d"]},
        { label: "", targets: []},
        { label: "Normal", targets: ["F", "B", "R", "L", "U", "D"]},
        { label: "Wide", targets: ["f", "b", "r", "l", "u", "d"]},
        //{ label: "Rotation", targets: ["x", "y", "z"]},
    ]);

    getElement("mainTabPenalties", HTMLElement).addEventListener("input", (e) => {
        const target = e.target;
        if (target instanceof HTMLInputElement && target.type === "number") {
            mirrorLinkedCost(target);
            updateCostInputColors(form);
        }
        handleSettingsChange();
    });

    updateCostInputColors(form);
}

/**
 * Whether a number anywhere in the value is NaN
 * @param {unknown} value
 * @returns {boolean}
 */
function hasNaN(value) {
    if (typeof value === "number") return Number.isNaN(value);
    if (typeof value === "object" && value !== null) return Object.values(value).some(hasNaN);
    return false;
}

/**
 * Ask for a profile name until a valid one is given
 * @param {string} message
 * @param {string} initial
 * @param {ProfileMap} profiles Existing profiles, whose names can't be reused
 * @param {string} [current] Name being renamed, which may be kept
 * @returns {string | null} null if cancelled
 */
function promptProfileName(message, initial, profiles, current) {
    let value = initial;
    for (;;) {
        const answer = prompt(message, value);
        if (answer === null) return null;
        const name = answer.trim();
        if (name === current) return name;
        if (!name) message = "Name cannot be empty.";
        else if (name === DEFAULT_PROFILE_NAME || name in profiles) message = `A profile named "${name}" already exists.`;
        else return name;
        value = name;
    }
}

/**
 * Save a profile as a JSON file, asking where to put it where the browser supports that.
 * The file has the full settings so it doesn't depend on the base existing wherever it's imported.
 * @param {string} name
 * @param {string | undefined} base Name of the profile it follows, for information only
 * @param {Profile} profile
 */
async function exportProfile(name, base, profile) {
    const json = JSON.stringify({ name, base, ...profile }, null, 2);
    const fileName = `CubeCapo-${name}.json`;

    if ("showSaveFilePicker" in window) {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: fileName,
                types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
            });
            const writable = await handle.createWritable();
            await writable.write(json);
            await writable.close();
        }
        catch (err) {
            // Cancelling the picker isn't an error
            if (!(err instanceof DOMException && err.name === "AbortError"))
                throw err;
        }
        return;
    }

    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * Adds bulk adjustments to the form
 * @param {HTMLFormElement} form 
 * @param {string} groupName 
 * @param {GroupControl[]} controls 
 */
function addGroupControls(form, groupName, controls) {
    const groupDiv = queryElementOptional(form, `[data-group="${groupName}"]`, HTMLElement);
    if (!groupDiv) return;

    // Wrapped so the whole section can be hidden for the read-only profile
    const adjustments = cloneTemplate("adjustmentsTemplate", HTMLDivElement);
    groupDiv.appendChild(adjustments);

    // Controls go before the zero button, which ends the section
    const zeroButton = queryElement(adjustments, ".btn-zero", HTMLButtonElement);

    for (const ctrl of controls) {
        if (ctrl.label === "") {
            zeroButton.before(cloneTemplate("adjustmentSpacerTemplate", HTMLDivElement));
            continue;
        }

        const wrapper = cloneTemplate("adjustmentRowTemplate", HTMLDivElement);
        queryElement(wrapper, ".adjustment-label", HTMLElement).textContent = ctrl.label;
        zeroButton.before(wrapper);

        for (const btn of queryElements(wrapper, ".btn-adjust", HTMLButtonElement)) {
            btn.dataset.group = groupName;
            btn.addEventListener('click', () => {
                const delta = parseFloat(btn.dataset.delta || "0");
                // A linked pair changes together, so only adjust it once
                const adjustedRows = new Set();
                queryElements(form, `[name^="${groupName}."]`, HTMLInputElement).forEach(input => {
                    if (ctrl.targets.includes(input.name.split(".")[1])) {
                        const row = input.closest(".cost-pair-row");
                        if (row instanceof HTMLElement && row.dataset.linked === "true") {
                            if (adjustedRows.has(row)) return;
                            adjustedRows.add(row);
                        }
                        const oldVal = parseFloat(input.value) || 0;
                        input.value = String(oldVal + delta);
                        mirrorLinkedCost(input);
                    }
                });
                updateCostInputColors(form);
                groupDiv.dispatchEvent(new Event("input", { bubbles: true }));
            });
        }
    }

    zeroButton.addEventListener('click', () => {
        queryElements(form, `[name^="${groupName}."]`, HTMLInputElement).forEach(input => {
            input.value = "0";
            mirrorLinkedCost(input);
        });
        updateCostInputColors(form);
        groupDiv.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/**
 * Updates the background color of each numeric input
 * @param {HTMLFormElement} form 
 */
function updateCostInputColors(form) {
    queryElements(form, 'input[type="number"]', HTMLInputElement).forEach(input => {
        const val = parseFloat(input.value);
        if (input.dataset.valueType === "additive")
            input.style.backgroundColor = costToColor(val, 5, -2);
        else if (input.dataset.valueType === "scalar")
            input.style.backgroundColor = costToColor(val, 3, -2);
    });
}

/**
 * Get the cost configuration saved in storage
 * @returns {Promise<CostConfig | null>}
 */
async function loadCostConfig() {
    return getStorageItem("costConfig", null);
}

/**
 * Save an options object to storage under the given key
 * @param {string} key
 * @param {Object} options
 */
async function saveOptions(key, options) {
    await setStorageItem(key, options);
}

/**
 * Load an options object from storage, falling back to defaults
 * @template T
 * @param {string} key
 * @param {T} defaults
 * @returns {Promise<T>}
 */
async function loadOptions(key, defaults) {
    return getStorageItem(key, defaults);
}

/**
 * Get the cost configuration from the cost form
 * @param {HTMLFormElement} form 
 * @param {CostConfig} initialConfig 
 * @returns {CostConfig}
 */
function collectCostConfig(form, initialConfig) {
    const newConfig = /** @type {any} */ (structuredClone(initialConfig));

    for (const el of queryElements(form, "input[name], select[name]", HTMLElement)) {
        const fullKey = /** @type {HTMLInputElement | HTMLSelectElement} */ (el).name;
        let val;
        if (el instanceof HTMLInputElement && el.type === "checkbox") {
            val = el.checked;
        } else if (el instanceof HTMLSelectElement) {
            val = el.value;
        } else if (el instanceof HTMLInputElement) {
            val = parseFloat(el.value);
        }
        if (fullKey.includes(".")) {
            const [group, subkey] = fullKey.split(".");
            if (newConfig[group]) newConfig[group][subkey] = val;
        } else {
            newConfig[fullKey] = val;
        }
    }

    return /** @type {CostConfig} */ (newConfig);
}

/**
 * Gather the current search option values from the DOM
 * @returns {SearchOptions}
 */
function collectSearchOptionsValues() {
    return {
        ...defaultSearchOptions,
        depth: parseFloat(getElement("depth", HTMLInputElement).value),
        maxIterations: parseFloat(getElement("iterations", HTMLInputElement).value),
        maxRegripBranches: parseFloat(getElement("maxRegripBranches", HTMLInputElement).value),
        searchStartingOrientations: getElement("searchStartingOrientations", HTMLInputElement).checked,
        pruneStartingOrientations: getElement("pruneStartingOrientations", HTMLInputElement).checked,
        memoize: getElement("memoize", HTMLInputElement).checked,
        wideReplace: getElement("wideReplace", HTMLInputElement).checked,
        injectXRotations:  getElement("injectXRotations", HTMLInputElement).checked,
        injectYRotations:  getElement("injectYRotations", HTMLInputElement).checked,
        injectZRotations: getElement("injectZRotations", HTMLInputElement).checked,
        searchRegrips: getElement("searchRegrips", HTMLInputElement).checked,
        partitionLength: parseFloat(getElement("partitionLength", HTMLInputElement).value),
    };
}

/**
 * Gather the current scramble option values from the DOM
 * @returns {ScrambleOptions}
 */
function collectScrambleOptionsValues() {
    const cubeSize = getElement("cubeSize", HTMLSelectElement).value;
    return {
        cubeSize: cubeSize ? Number(cubeSize) : null,
    };
}

/**
 * Gather the current parse option values from the DOM
 * @returns {Partial<ParseOptions>}
 */
function collectParseOptionsValues() {
    const val = getElement("notationMode", HTMLSelectElement).value;
    /** @type {NotationMode} */
    const notation = val === "wca" || val === "sign" ? val : null;
    return { notation };
}

/**
 * Gather the current color scheme values from the DOM
 * @returns {ColorSchemeConfig}
 */
export function collectColorSchemeValues() {
    return {
        U: getElement("colorSchemeU", HTMLInputElement).value.trim(),
        D: getElement("colorSchemeD", HTMLInputElement).value.trim(),
        F: getElement("colorSchemeF", HTMLInputElement).value.trim(),
        B: getElement("colorSchemeB", HTMLInputElement).value.trim(),
        R: getElement("colorSchemeR", HTMLInputElement).value.trim(),
        L: getElement("colorSchemeL", HTMLInputElement).value.trim(),
    };
}

/**
 * Populate the color scheme DOM elements with the provided values
 * @param {Partial<ColorSchemeConfig>} [colorScheme]
 */
function applyColorSchemeValues(colorScheme) {
    const scheme = { ...defaultColorScheme, ...(colorScheme || {}) };
    if (scheme.U !== undefined) getElement("colorSchemeU", HTMLInputElement).value = String(scheme.U);
    if (scheme.D !== undefined) getElement("colorSchemeD", HTMLInputElement).value = String(scheme.D);
    if (scheme.F !== undefined) getElement("colorSchemeF", HTMLInputElement).value = String(scheme.F);
    if (scheme.B !== undefined) getElement("colorSchemeB", HTMLInputElement).value = String(scheme.B);
    if (scheme.R !== undefined) getElement("colorSchemeR", HTMLInputElement).value = String(scheme.R);
    if (scheme.L !== undefined) getElement("colorSchemeL", HTMLInputElement).value = String(scheme.L);
}

/**
 * Gather the current format option values from the DOM
 * @returns {FormatOptions}
 */
export function collectFormatOptionsValues() {
    return {
        ...defaultFormatOptions,
        showGrips: getElement("showGrips", HTMLInputElement).checked,
        //showBoundaries: getElement("showBoundaries", HTMLInputElement).checked,
        wedgeNotation: getElement("wedgeNotation", HTMLInputElement).checked,
        showOrientationColors: getElement("showOrientationColors", HTMLInputElement).checked,
        compactOrientationColors: getElement("compactOrientationColors", HTMLInputElement).checked,
        reorient: getElement("reorient", HTMLInputElement).checked,
        colorScheme: collectColorSchemeValues(),
    };
}

/**
 * Populate the search option DOM elements with the provided values
 * @param {Partial<SearchOptions>} runOpts
 */
function applySearchOptionsValues(runOpts) {
    if (runOpts.depth !== undefined) getElement("depth", HTMLInputElement).value = String(runOpts.depth);
    if (runOpts.maxIterations !== undefined) getElement("iterations", HTMLInputElement).value = String(runOpts.maxIterations);
    if (runOpts.maxRegripBranches !== undefined) getElement("maxRegripBranches", HTMLInputElement).value = String(runOpts.maxRegripBranches);
    if (runOpts.searchStartingOrientations !== undefined) getElement("searchStartingOrientations", HTMLInputElement).checked = Boolean(runOpts.searchStartingOrientations);
    if (runOpts.pruneStartingOrientations !== undefined) getElement("pruneStartingOrientations", HTMLInputElement).checked = Boolean(runOpts.pruneStartingOrientations);
    if (runOpts.memoize !== undefined) getElement("memoize", HTMLInputElement).checked = Boolean(runOpts.memoize);
    if (runOpts.wideReplace !== undefined) getElement("wideReplace", HTMLInputElement).checked = Boolean(runOpts.wideReplace);
    if (runOpts.injectXRotations !== undefined) getElement("injectXRotations", HTMLInputElement).checked = Boolean(runOpts.injectXRotations);
    if (runOpts.injectYRotations !== undefined) getElement("injectYRotations", HTMLInputElement).checked = Boolean(runOpts.injectYRotations);
    if (runOpts.injectZRotations !== undefined) getElement("injectZRotations", HTMLInputElement).checked = Boolean(runOpts.injectZRotations);
    if (runOpts.searchRegrips !== undefined) getElement("searchRegrips", HTMLInputElement).checked = Boolean(runOpts.searchRegrips);
    if (runOpts.partitionLength !== undefined) getElement("partitionLength", HTMLInputElement).value = String(runOpts.partitionLength);
}

/**
 * Populate the scramble option DOM elements with the provided values
 * @param {ScrambleOptions} scrambleOpts
 */
function applyScrambleOptionsValues(scrambleOpts) {
    getElement("cubeSize", HTMLSelectElement).value = scrambleOpts.cubeSize === null ? "" : String(scrambleOpts.cubeSize);
}

/**
 * Populate the parse option DOM elements with the provided values
 * @param {ParseOptions} parseOpts
 */
function applyParseOptionsValues(parseOpts) {
    getElement("notationMode", HTMLSelectElement).value = parseOpts.notation === null ? "" : String(parseOpts.notation);
}

/**
 * Populate the format option DOM elements with the provided values
 * @param {FormatOptions} formatOpts
 */
function applyFormatOptionsValues(formatOpts) {
    const opts = { ...defaultFormatOptions, ...formatOpts };

    applyColorSchemeValues(opts.colorScheme);
    getElement("showGrips", HTMLInputElement).checked = Boolean(opts.showGrips ?? defaultFormatOptions.showGrips);
    //getElement("showBoundaries", HTMLInputElement).checked = Boolean(opts.showBoundaries ?? defaultFormatOptions.showBoundaries);
    getElement("wedgeNotation", HTMLInputElement).checked = Boolean(opts.wedgeNotation ?? defaultFormatOptions.wedgeNotation);
    const showOrientationColors = Boolean(opts.showOrientationColors ?? defaultFormatOptions.showOrientationColors);
    getElement("showOrientationColors", HTMLInputElement).checked = showOrientationColors;
    const compactOrientationEl = getElement("compactOrientationColors", HTMLInputElement);
    compactOrientationEl.checked = Boolean(opts.compactOrientationColors ?? defaultFormatOptions.compactOrientationColors);
    compactOrientationEl.disabled = !showOrientationColors;
    getElement("reorient", HTMLInputElement).checked = Boolean(opts.reorient ?? defaultFormatOptions.reorient);
}

/**
 * Populate the form with a given configuration
 * @param {HTMLFormElement} form 
 * @param {Record<string, any>} config 
 */
function applyConfig(form, config) {
    for (const [groupName, groupValue] of Object.entries(config)) {
        if (typeof groupValue === "object" && groupValue !== null) {
            for (const [key, val] of Object.entries(groupValue)) {
                const el = queryElementOptional(form, `[name="${groupName}.${key}"]`, HTMLElement);
                if (!el) continue;
                if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(val);
                else if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = String(val);
            }
        } 
        else {
            const el = queryElementOptional(form, `[name="${groupName}"]`, HTMLElement);
            if (!el) continue;
            if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(groupValue);
            else if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = String(groupValue);
        }
    }
    refreshCostLinks(form);
    updateCostInputColors(form);
}

/**
 * Show the amount of time taken to optimize
 * @param {number} time 
 */
export function drawSearchTime(time) {
    const el = getElement("searchTime", HTMLElement);
    el.textContent = new Date(time).toISOString().slice(11, -1);
}

/**
 * Shows a link toggle as linked or unlinked
 * @param {HTMLButtonElement} linkBtn
 * @param {boolean} isLinked
 */
function setLinkIcon(linkBtn, isLinked) {
    linkBtn.classList.toggle("linked", isLinked);
    linkBtn.classList.toggle("unlinked", !isLinked);
    const icon = queryElement(linkBtn, ".icon-svg", HTMLElement);
    icon.classList.toggle("icon-link", isLinked);
    icon.classList.toggle("icon-unlink", !isLinked);
}

/**
 * Link or unlink the left and right costs of a cost pair
 * @param {HTMLElement} row
 * @param {boolean} isLinked
 */
function setCostLink(row, isLinked) {
    row.dataset.linked = String(isLinked);
    const linkBtn = queryElement(row, ".btn-link-toggle", HTMLButtonElement);
    setLinkIcon(linkBtn, isLinked);
    if (row.dataset.locked === "true")
        linkBtn.title = "This grip has the same thumb position on both hands, so it is its own mirror";
    else
        linkBtn.title = isLinked ? "Linked: editing either hand updates both. Click to edit them separately." : "Separate: click to link both hands to the same cost.";
}

/**
 * Link every cost pair whose left and right costs match
 * @param {ParentNode} container
 */
function refreshCostLinks(container) {
    for (const row of queryElements(container, ".cost-pair-row", HTMLElement)) {
        const left = queryElement(row, ".left-cost", HTMLInputElement);
        const right = queryElement(row, ".right-cost", HTMLInputElement);
        // A cost that is its own mirror only has its right input bound to the config
        if (row.dataset.locked === "true") left.value = right.value;
        setCostLink(row, row.dataset.locked === "true" || parseFloat(left.value) === parseFloat(right.value));
    }
}

/**
 * Copy an edited cost to the other hand if the pair is linked
 * @param {HTMLInputElement} input
 */
function mirrorLinkedCost(input) {
    const row = input.closest(".cost-pair-row");
    if (!(row instanceof HTMLElement) || row.dataset.linked !== "true") return;
    const other = queryElement(row, input.classList.contains("left-cost") ? ".right-cost" : ".left-cost", HTMLInputElement);
    other.value = input.value;
}

/**
 * @typedef {Object} CostPair
 * @property {string} left Name of the left hand cost
 * @property {string} right Name of the right hand cost
 * @property {string} label Name shown on the left of the row
 * @property {string} [rightLabel] Name shown on the right of the row, if the group names it on both ends
 */

/**
 * @typedef {Object} CostPairGroup
 * @property {string} title Heading of the label column
 * @property {"left" | "both"} labelSide Whether the rows are named on the left only, or on both ends
 * @property {CostPair[]} pairs
 */

/** Thumb positions in the order they are shown in the Grip tab */
const GRIP_DISPLAY_ORDER = ["F", "U", "D", "Bd", "Bu"];

/**
 * Cost groups with a left/right symmetry, by group name. A cost that is its own mirror (a grip with the same thumb position on both hands) gets a row with both inputs always linked.
 * @type {Record<string, CostPairGroup>}
 */
const COST_PAIR_GROUPS = {
    fingertrick: {
        title: "Fingertrick",
        labelSide: "left",
        pairs: RIGHT_FINGERTRICKS.map(right => ({ left: mirrorRightFingertrick(right), right, label: formatFingertrick(right, false) })),
    },
    grip: {
        title: "Grip",
        labelSide: "both",
        pairs: GRIP_DISPLAY_ORDER.flatMap((a, i) => GRIP_DISPLAY_ORDER.slice(i).map(b => ({ left: `${a} ${b}`, right: `${b} ${a}`, label: `${a} ${b}`, rightLabel: `${b} ${a}` }))),
    },
};

/**
 * Builds a row per mirrored pair of costs with an input for each hand and a toggle to link them
 * @param {string} groupName Name of the cost group, which prefixes the input names
 * @param {Record<string, any>} costs
 * @param {CostPairGroup} group
 * @returns {HTMLElement}
 */
function buildCostPairs(groupName, costs, group) {
    const root = cloneTemplate("costPairsTemplate", HTMLDivElement);
    const grid = queryElement(root, ".cost-pair-grid", HTMLDivElement);
    for (const title of queryElements(root, ".cost-pair-title", HTMLElement))
        title.textContent = group.title;
    root.classList.toggle("side-labels", group.labelSide === "both");

    /**
     * @param {HTMLInputElement} input
     * @param {string} key
     */
    const setupInput = (input, key) => {
        input.name = `${groupName}.${key}`;
        input.dataset.path = `costConfig.${groupName}.${key}`;
        input.dataset.valueType = "additive";
        input.value = String(costs[key]);
    };

    for (const pair of group.pairs) {
        const row = cloneTemplate("costPairRowTemplate", HTMLDivElement);
        const leftInput = queryElement(row, ".left-cost", HTMLInputElement);
        const rightInput = queryElement(row, ".right-cost", HTMLInputElement);
        setupInput(leftInput, pair.left);
        setupInput(rightInput, pair.right);
        const linkBtn = queryElement(row, ".btn-link-toggle", HTMLButtonElement);
        if (pair.left === pair.right) {
            // Both inputs are the same cost, so only the right (editable) one is bound to the config
            leftInput.removeAttribute("name");
            row.dataset.locked = "true";
            linkBtn.classList.add("locked");
            linkBtn.disabled = true;
        }
        queryElement(row, ".cost-pair-left-label", HTMLElement).textContent = pair.label;
        queryElement(row, ".cost-pair-right-label", HTMLElement).textContent = pair.rightLabel ?? "";

        linkBtn.addEventListener("click", () => {
            if (row.dataset.linked === "true") {
                setCostLink(row, false);
                return;
            }
            const source = rightInput.classList.contains("unused") && !leftInput.classList.contains("unused") ? leftInput : rightInput;
            const target = source === leftInput ? rightInput : leftInput;
            target.value = source.value;
            setCostLink(row, true);
            target.dispatchEvent(new Event("input", { bubbles: true }));
        });
        grid.appendChild(row);
    }

    refreshCostLinks(root);
    return root;
}

/**
 * Symmetrical Move Pairs for Right and Left hands, including slice moves (all 54 moves)
 * @type {readonly { r: MoveKey, l: MoveKey }[]}
 */
const ALL_MOVE_PAIRS = Object.freeze(
    ["R", "L", "U", "D", "F", "B", "M", "E", "S"].flatMap(face =>
        Move.MODIFIERS.map(mod => {
            const r = /** @type {MoveKey} */ (`${face}${mod}`);
            const l = Move.MIRROR_MOVE_MAP[r] ?? r;
            return { r, l };
        })
    )
);

/**
 * Canonical Symmetrical Move Pairs for Right and Left hands (all 36 face moves, which are the ones shown in the Execution editor)
 * @type {readonly { r: MoveKey, l: MoveKey }[]}
 */
const CANONICAL_MOVE_PAIRS = Object.freeze(ALL_MOVE_PAIRS.filter(({ r }) => !"MES".includes(r[0])));

/** Hand fingertricks the execution config can use; other fingertrick costs (rotations) always apply */
const HAND_FINGERTRICKS = new Set([...RIGHT_FINGERTRICKS, ...LEFT_FINGERTRICKS].map(String));

/**
 * Which fingertricks the execution configuration can produce, for either hand
 * @param {TransitionConfig} transitions
 * @returns {Set<string>}
 */
function getUsedFingertricks(transitions) {
    /** @type {Set<string>} */
    const used = new Set();
    for (const position of THUMB_POSITIONS) {
        const rightSub = transitions.right[position];
        const leftSub = transitions.left?.[position];
        for (const { r, l } of ALL_MOVE_PAIRS) {
            const rFt = rightSub?.[r];
            if (rFt) used.add(rFt);
            // A left entry that isn't set mirrors the right hand
            const lFt = leftSub?.[l];
            if (lFt) used.add(lFt);
            else if (lFt === undefined && rFt) used.add(mirrorRightFingertrick(rFt));
        }
    }
    return used;
}

/**
 * Renders the Transitions tab in the configuration form
 * @param {HTMLElement} container
 * @param {TransitionConfig} currentTransitions
 * @param {() => void} onTransitionChange
 * @param {boolean} readOnly If the selects and link toggles should be disabled
 * @param {(path: string) => boolean} isPathOverridden Whether the profile changes a setting from its base's
 * @returns {() => void} Updates which controls are highlighted as overridden
 */
function renderTransitionsTab(container, currentTransitions, onTransitionChange, readOnly, isPathOverridden) {
    container.replaceChildren();

    let activePosition = /** @type {ThumbPosition} */ ("F");

    /** @type {{ elements: HTMLElement[], path: string }[]} */
    let highlights = [];
    const refreshHighlights = () => {
        for (const { elements, path } of highlights) {
            const overridden = isPathOverridden(path);
            for (const el of elements) el.classList.toggle("overridden", overridden);
        }
    };

    const root = cloneTemplate("transitionsTemplate", HTMLDivElement);
    const subtabBar = queryElement(root, ".subtab-buttons", HTMLDivElement);
    const grid = queryElement(root, ".transition-grid", HTMLDivElement);

    /**
     * Shows a link toggle as linked or unlinked
     * @param {HTMLButtonElement} linkBtn
     * @param {HTMLSelectElement} lSelect
     * @param {boolean} isLinked
     */
    const setLinkAppearance = (linkBtn, lSelect, isLinked) => {
        setLinkIcon(linkBtn, isLinked);
        linkBtn.title = isLinked ? "Linked to Right Hand (Mirrored). Click to unlink." : "Custom Left Hand Override. Click to relink.";
        lSelect.classList.toggle("select-mirrored", isLinked);
    };

    const renderCurrentGrid = () => {
        grid.replaceChildren();
        highlights = [];

        for (const { r: rMove, l: lMove } of CANONICAL_MOVE_PAIRS) {
            const rFt = currentTransitions.right[activePosition] ? currentTransitions.right[activePosition][rMove] : null;
            const leftSub = currentTransitions.left ? currentTransitions.left[activePosition] : undefined;
            const isLinked = !leftSub || leftSub[lMove] === undefined;

            const resolvedLFt = isLinked 
                ? (rFt ? mirrorRightFingertrick(rFt) : null)
                : (leftSub ? leftSub[lMove] : null);

            const row = cloneTemplate("transitionRowTemplate", HTMLDivElement);
            queryElement(row, ".left-move", HTMLElement).textContent = lMove;
            queryElement(row, ".right-move", HTMLElement).textContent = rMove;

            const lSelect = queryElement(row, ".left-select", HTMLSelectElement);
            lSelect.append(...LEFT_FINGERTRICKS.map(ft => new Option(formatFingertrick(ft, false), ft)));
            lSelect.value = resolvedLFt || "";
            lSelect.disabled = readOnly;

            const rSelect = queryElement(row, ".right-select", HTMLSelectElement);
            rSelect.append(...RIGHT_FINGERTRICKS.map(ft => new Option(formatFingertrick(ft, false), ft)));
            rSelect.value = rFt || "";
            rSelect.disabled = readOnly;

            const linkBtn = queryElement(row, ".btn-link-toggle", HTMLButtonElement);
            linkBtn.disabled = readOnly;
            setLinkAppearance(linkBtn, lSelect, isLinked);

            // Event Listeners
            rSelect.addEventListener("change", () => {
                const newRFt = /** @type {RightFingertrick | null} */ (rSelect.value || null);
                if (!currentTransitions.right[activePosition]) {
                    currentTransitions.right[activePosition] = /** @type {any} */ ({});
                }
                currentTransitions.right[activePosition][rMove] = newRFt;

                // If linked, also update Left select
                const leftSub = currentTransitions.left ? currentTransitions.left[activePosition] : undefined;
                const isCurrentlyLinked = !leftSub || leftSub[lMove] === undefined;
                if (isCurrentlyLinked) {
                    const mirrored = newRFt ? mirrorRightFingertrick(newRFt) : null;
                    lSelect.value = mirrored || "";
                }

                onTransitionChange();
            });

            lSelect.addEventListener("change", () => {
                const newLFt = /** @type {LeftFingertrick | null} */ (lSelect.value || null);
                const leftSub = currentTransitions.left ? currentTransitions.left[activePosition] : undefined;
                const isCurrentlyLinked = !leftSub || leftSub[lMove] === undefined;

                if (isCurrentlyLinked) {
                    // Symmetrical link active: update right hand with mirrored value
                    const newRFt = newLFt ? mirrorLeftFingertrick(newLFt) : null;
                    if (!currentTransitions.right[activePosition]) {
                        currentTransitions.right[activePosition] = /** @type {any} */ ({});
                    }
                    currentTransitions.right[activePosition][rMove] = newRFt;
                    rSelect.value = newRFt || "";
                } else {
                    // Unlinked: update custom left override
                    if (!currentTransitions.left) currentTransitions.left = {};
                    let targetSub = currentTransitions.left[activePosition];
                    if (!targetSub) {
                        targetSub = {};
                        currentTransitions.left[activePosition] = targetSub;
                    }
                    targetSub[lMove] = newLFt;
                }

                onTransitionChange();
            });

            linkBtn.addEventListener("click", () => {
                const leftSub = currentTransitions.left ? currentTransitions.left[activePosition] : undefined;
                const isCurrentlyLinked = !leftSub || leftSub[lMove] === undefined;
                if (isCurrentlyLinked) {
                    // Unlink: store current value explicitly
                    if (!currentTransitions.left) currentTransitions.left = {};
                    let targetSub = currentTransitions.left[activePosition];
                    if (!targetSub) {
                        targetSub = {};
                        currentTransitions.left[activePosition] = targetSub;
                    }
                    targetSub[lMove] = /** @type {LeftFingertrick | null} */ (lSelect.value || null);

                    setLinkAppearance(linkBtn, lSelect, false);
                } else {
                    // Relink: delete override
                    const leftSub = currentTransitions.left ? currentTransitions.left[activePosition] : undefined;
                    if (leftSub) {
                        delete leftSub[lMove];
                    }
                    const rightSub = currentTransitions.right[activePosition];
                    const currentRightVal = rightSub ? rightSub[rMove] : null;
                    const mirrored = currentRightVal ? mirrorRightFingertrick(currentRightVal) : null;
                    lSelect.value = mirrored || "";

                    setLinkAppearance(linkBtn, lSelect, true);
                }
                onTransitionChange();
            });

            highlights.push({ elements: [rSelect], path: `transitionConfig.right.${activePosition}.${rMove}` });
            highlights.push({ elements: [lSelect, linkBtn], path: `transitionConfig.left.${activePosition}.${lMove}` });

            grid.appendChild(row);
        }

        refreshHighlights();
    };

    THUMB_POSITIONS.forEach(pos => {
        const btn = cloneTemplate("subtabButtonTemplate", HTMLButtonElement);
        btn.classList.toggle("active", pos === activePosition);
        btn.textContent = pos;
        btn.addEventListener("click", () => {
            activePosition = pos;
            queryElements(subtabBar, ".subtab-btn", HTMLButtonElement).forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            renderCurrentGrid();
        });
        subtabBar.appendChild(btn);
    });

    container.append(...root.children);
    renderCurrentGrid();
    return refreshHighlights;
}

/**
 * Get the transition configuration saved in storage
 * @returns {Promise<TransitionConfig | null>}
 */
async function loadTransitionConfig() {
    return getStorageItem("transitionConfig", null);
}