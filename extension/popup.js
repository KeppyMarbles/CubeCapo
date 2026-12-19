import { getElement } from "../shared/ui/dom.js";
import { getStorageItem, setStorageItem } from "../shared/storage.js";
import { DEFAULT_PROFILE_NAME, canResolveProfile, resolveProfile, loadProfiles, loadActiveProfileName, saveActiveProfileName, persistActiveProfile } from "../shared/profiles.js";

document.addEventListener("DOMContentLoaded", async () => {
    const enableToggle = getElement("enableToggle", HTMLInputElement);
    const hostNameEl = getElement("hostName", HTMLElement);
    const selectorStateEl = getElement("selectorState", HTMLElement);
    const pickerBtn = getElement("pickerBtn", HTMLButtonElement);
    const clearSelectorBtn = getElement("clearSelectorBtn", HTMLButtonElement);
    const pickerErrorEl = getElement("pickerError", HTMLElement);
    const optionsBtn = getElement("optionsBtn", HTMLButtonElement);
    const versionFooter = getElement("versionFooter", HTMLElement);

    versionFooter.textContent = `Cube Capo v${chrome.runtime.getManifest().version}`;

    /** @param {boolean} isSet */
    const setSelectorState = (isSet) => {
        selectorStateEl.textContent = isSet ? "Set" : "Not Set";
        selectorStateEl.className = isSet ? "status-val set" : "status-val not-set";
        clearSelectorBtn.classList.toggle("hidden", !isSet);
    };

    /** @type {{ tabId: number, originPattern: string } | null} */
    let currentSite = null;

    // Active tab host and saved selector state
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && tab.id !== undefined) {
        try {
            const url = new URL(tab.url);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
                throw new Error("Unsupported protocol");
            }
            const hostname = url.hostname;
            const originPattern = `${url.protocol}//${hostname}/*`;
            const selectorKey = `selector_${hostname}`;
            currentSite = { tabId: tab.id, originPattern };
            hostNameEl.textContent = hostname;

            const store = await chrome.storage.local.get([selectorKey]);
            setSelectorState(Boolean(store[selectorKey]));

            clearSelectorBtn.addEventListener("click", async () => {
                await chrome.storage.local.remove([selectorKey]);
                await chrome.runtime.sendMessage({ action: "REMOVE_SITE_INTEGRATION", hostname });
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
    pickerBtn.addEventListener("click", async () => {
        if (!currentSite) return;
        pickerErrorEl.classList.add("hidden");
        pickerErrorEl.textContent = "";

        // Queue without awaiting so chrome.permissions.request keeps the user gesture.
        chrome.storage.session.set({
            pendingPicker: { ...currentSite, createdAt: Date.now() },
        });

        const granted = await chrome.permissions.request({ origins: [currentSite.originPattern] });
        if (!granted) {
            await chrome.storage.session.remove(["pendingPicker"]);
            return;
        }

        // If the popup stayed open (e.g. permission was already granted), start immediately via background.
        let started = false;
        try {
            const result = await chrome.runtime.sendMessage({
                action: "START_PICKER_FOR_SITE",
                ...currentSite,
            });
            started = Boolean(result?.success);
        } catch (err) {
            console.error("[Cube Capo] Failed to start picker:", err);
        }

        if (started) {
            window.close();
        } else {
            pickerErrorEl.textContent = "Could not start picker. Try refreshing the page.";
            pickerErrorEl.classList.remove("hidden");
        }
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
