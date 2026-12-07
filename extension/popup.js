import { getElement } from "../shared/ui/dom.js";
import { getStorageItem, setStorageItem } from "../shared/storage.js";
import { DEFAULT_PROFILE_NAME, canResolveProfile, resolveProfile, loadProfiles, loadActiveProfileName, saveActiveProfileName, persistActiveProfile } from "../shared/profiles.js";

document.addEventListener("DOMContentLoaded", async () => {
    const enableToggle = getElement("enableToggle", HTMLInputElement);
    const hostNameEl = getElement("hostName", HTMLElement);
    const selectorStateEl = getElement("selectorState", HTMLElement);
    const pickerBtn = getElement("pickerBtn", HTMLButtonElement);
    const clearSelectorBtn = getElement("clearSelectorBtn", HTMLButtonElement);
    const optionsBtn = getElement("optionsBtn", HTMLButtonElement);
    const versionFooter = getElement("versionFooter", HTMLElement);

    versionFooter.textContent = `Cube Capo v${chrome.runtime.getManifest().version}`;

    /** @param {boolean} isSet */
    const setSelectorState = (isSet) => {
        selectorStateEl.textContent = isSet ? "Set" : "Not Set";
        selectorStateEl.className = isSet ? "status-val set" : "status-val not-set";
        clearSelectorBtn.classList.toggle("hidden", !isSet);
    };

    // Active tab host and saved selector state
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
        try {
            const hostname = new URL(tab.url).hostname;
            const selectorKey = `selector_${hostname}`;
            hostNameEl.textContent = hostname;

            const store = await chrome.storage.local.get([selectorKey]);
            setSelectorState(Boolean(store[selectorKey]));

            clearSelectorBtn.addEventListener("click", async () => {
                await chrome.storage.local.remove([selectorKey]);
                setSelectorState(false);
            });
        } catch {
            hostNameEl.textContent = "Unsupported page";
            pickerBtn.disabled = true;
        }
    } else {
        hostNameEl.textContent = "No page loaded";
        pickerBtn.disabled = true;
    }

    // Global enabled toggle
    const { enabled } = await chrome.storage.local.get(["enabled"]);
    enableToggle.checked = enabled !== false;

    enableToggle.addEventListener("change", async () => {
        await chrome.storage.local.set({ enabled: enableToggle.checked });
    });

    // Launch element picker on active tab
    pickerBtn.addEventListener("click", () => {
        if (!tab?.id) return;
        chrome.tabs.sendMessage(tab.id, { action: "START_PICKER" }, () => {
            if (chrome.runtime.lastError) {
                alert("Could not start picker. Try refreshing the page.");
            } else {
                window.close();
            }
        });
    });

    // Open options page
    optionsBtn.addEventListener("click", () => {
        chrome.runtime.openOptionsPage();
    });

    // Active settings profile selector
    const profileSelect = getElement("profileSelect", HTMLSelectElement);
    const profiles = await loadProfiles();
    for (const name of [DEFAULT_PROFILE_NAME, ...Object.keys(profiles)]) {
        if (!canResolveProfile(name, profiles)) continue;
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        profileSelect.appendChild(option);
    }
    const activeName = await loadActiveProfileName();
    profileSelect.value = canResolveProfile(activeName, profiles) ? activeName : DEFAULT_PROFILE_NAME;

    profileSelect.addEventListener("change", async () => {
        const name = profileSelect.value;
        await persistActiveProfile(resolveProfile(name, profiles));
        await saveActiveProfileName(name);
    });

    // Quick scramble & notation overrides
    await bindSelectOption("scrambleOptions", "cubeSize", "cubeSizeSelect", (val) => val ? Number(val) : null);
    await bindSelectOption("parseOptions", "notation", "notationModeSelect", (val) => val || null);
});

/**
 * Binds a <select> element to a single property inside a stored options object.
 * @param {string} storageKey
 * @param {string} optKey
 * @param {string} selectId
 * @param {(raw: string) => unknown} parseValue
 */
async function bindSelectOption(storageKey, optKey, selectId, parseValue) {
    const select = getElement(selectId, HTMLSelectElement);
    /** @type {Record<string, unknown>} */
    const currentOptions = await getStorageItem(storageKey, {});
    const currentValue = currentOptions[optKey];
    if (currentValue !== undefined && currentValue !== null) {
        select.value = String(currentValue);
    }

    select.addEventListener("change", async () => {
        /** @type {Record<string, unknown>} */
        const freshOptions = await getStorageItem(storageKey, {});
        await setStorageItem(storageKey, { ...freshOptions, [optKey]: parseValue(select.value) });
    });
}
