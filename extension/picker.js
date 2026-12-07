let pickerActive = false;

/**
 * Launches interactive visual element picker for custom scramble element selection.
 * @param {(selector: string) => void} onSelect - Called with the chosen CSS selector.
 */
export function startPicker(onSelect) {
    if (pickerActive) return;
    pickerActive = true;

    /** @type {Element | null} */
    let hoverElement = null;

    const overlay = document.createElement("div");
    overlay.className = "cubecapo-picker-overlay";

    const banner = document.createElement("div");
    banner.className = "cubecapo-picker-banner";
    banner.textContent = "Click on the Rubik's cube scramble element (Press ESC to cancel)";
    overlay.appendChild(banner);
    document.body.appendChild(overlay);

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

    /** @param {MouseEvent} e */
    const onMouseOver = (e) => {
        e.stopPropagation();
        if (hoverElement) {
            hoverElement.classList.remove("cubecapo-picker-hover");
        }
        hoverElement = e.target instanceof Element ? e.target : null;
        if (hoverElement && !overlay.contains(hoverElement)) {
            hoverElement.classList.add("cubecapo-picker-hover");
        }
    };

    /** @param {MouseEvent} e */
    const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();

        if (hoverElement && !overlay.contains(hoverElement)) {
            const selector = getUniqueSelector(hoverElement);
            cleanupPicker();
            onSelect(selector);
        }
    };

    /** @param {KeyboardEvent} e */
    const onKeyDown = (e) => {
        if (e.key === "Escape") {
            cleanupPicker();
        }
    };

    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
}

/**
 * Generates a unique CSS selector string for an element.
 * @param {Element} el - Target DOM element.
 * @returns {string} Unique CSS selector string.
 */
function getUniqueSelector(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return "";
    if (el === document.body) return "body";
    if (el.id) {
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
        }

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

        path.unshift(selector);
        curr = curr.parentElement;
    }

    return path.join(" > ");
}
