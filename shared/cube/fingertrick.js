/** @typedef {"thumb" | "index" | "middle" | "ring" | "pinky"} Finger */
/** @typedef {"pull" | "push" | "front" | "double" | "twist" | "rotation"} FingertrickKind */
/** @typedef {"right" | "left"} Hand */

/**
 * Physical properties of a fingertrick action, independent of hand.
 * @typedef {Object} ActionDef
 * @property {readonly Finger[]} fingers Physical fingers involved (primary finger first)
 * @property {FingertrickKind} kind
 * @property {number} [wristDelta] Shift along THUMB_POSITIONS for wrist twists
 */

const ACTION_DEFS = Object.freeze(/** @type {const} */ ({
    index:             { fingers: ["index"],           kind: "pull" },
    index_push:        { fingers: ["index"],           kind: "push" },
    index_front:       { fingers: ["index"],           kind: "front" },
    index_middle:      { fingers: ["index", "middle"], kind: "double" },
    ring:              { fingers: ["ring"],            kind: "pull" },
    ring_middle:       { fingers: ["ring", "middle"],  kind: "double" },
    ring_push:         { fingers: ["ring"],            kind: "push" },
    pinky:             { fingers: ["pinky"],           kind: "pull" },
    pinky_ring:        { fingers: ["pinky", "ring"],   kind: "double" },
    middle:            { fingers: ["middle"],          kind: "pull" },
    middle_push:       { fingers: ["middle"],          kind: "push" },
    thumb:             { fingers: ["thumb"],           kind: "pull" },
    twist_up:          { fingers: [],                  kind: "twist", wristDelta: 1 },
    twist_up_double:   { fingers: [],                  kind: "twist", wristDelta: 2 },
    twist_down:        { fingers: [],                  kind: "twist", wristDelta: -1 },
    twist_down_double: { fingers: [],                  kind: "twist", wristDelta: -2 },
}));

/** @typedef {keyof typeof ACTION_DEFS} FingerAction */
/** @typedef {`right_${FingerAction}`} RightFingertrickId */
/** @typedef {`left_${FingerAction}`} LeftFingertrickId */
/** @typedef {RightFingertrickId | LeftFingertrickId | "rotation" | "rotation_double"} FingertrickId */

/**
 * Descriptor for a concrete fingertrick.
 * @typedef {Object} FingertrickInfo
 * @property {FingertrickId} id
 * @property {Hand | null} hand
 * @property {readonly Finger[]} fingers Physical fingers involved (primary finger first)
 * @property {FingertrickKind} kind
 * @property {number} wristDelta Shift along THUMB_POSITIONS for wrist twists
 * @property {number} mask 10-bit mask of fingers used (5 bits per hand; 0 for wrist twists and rotations)
 */

/** @type {Readonly<Record<Finger, number>>} Bit positions per finger within a hand */
const FINGER_BITS = Object.freeze({ thumb: 1, index: 2, middle: 4, ring: 8, pinky: 16 });

/**
 * Builds the 10-bit finger bitmask for a hand and finger list.
 * @param {Hand | null} hand
 * @param {readonly Finger[]} fingers
 * @returns {number}
 */
function buildMask(hand, fingers) {
    if (!hand) return 0;
    const shift = hand === "left" ? 5 : 0;
    let mask = 0;
    for (const finger of fingers) mask |= FINGER_BITS[finger] << shift;
    return mask;
}

const ACTIONS = Object.freeze(/** @type {FingerAction[]} */ (Object.keys(ACTION_DEFS)));

/** @type {readonly RightFingertrickId[]} All 16 right-hand fingertrick IDs */
export const RIGHT_FINGERTRICKS = Object.freeze(ACTIONS.map(a => /** @type {RightFingertrickId} */ (`right_${a}`)));

/** @type {readonly LeftFingertrickId[]} All 16 left-hand fingertrick IDs */
export const LEFT_FINGERTRICKS = Object.freeze(ACTIONS.map(a => /** @type {LeftFingertrickId} */ (`left_${a}`)));

/** @type {readonly FingertrickInfo[]} Descriptors for all fingertricks including rotations */
export const FINGERTRICKS = Object.freeze([
    ...ACTIONS.map((action, i) => {
        /** @type {ActionDef} */
        const def = ACTION_DEFS[action];
        return Object.freeze({
            id: RIGHT_FINGERTRICKS[i], hand: /** @type {Hand} */ ("right"),
            fingers: def.fingers, kind: def.kind,
            wristDelta: def.wristDelta ?? 0,
            mask: buildMask("right", def.fingers),
        });
    }),
    ...ACTIONS.map((action, i) => {
        /** @type {ActionDef} */
        const def = ACTION_DEFS[action];
        return Object.freeze({
            id: LEFT_FINGERTRICKS[i], hand: /** @type {Hand} */ ("left"),
            fingers: def.fingers, kind: def.kind,
            wristDelta: def.wristDelta ?? 0,
            mask: buildMask("left", def.fingers),
        });
    }),
    .../** @type {const} */ (["rotation", "rotation_double"]).map(id => Object.freeze({
        id, hand: null, fingers: [], kind: /** @type {FingertrickKind} */ ("rotation"),
        wristDelta: 0, mask: 0,
    })),
]);

/** @type {ReadonlyMap<string, FingertrickInfo>} */
const BY_ID = new Map(FINGERTRICKS.map(ft => [ft.id, ft]));

/** @type {ReadonlyMap<RightFingertrickId, LeftFingertrickId>} */
const RIGHT_TO_LEFT = new Map(ACTIONS.map((_, i) => [RIGHT_FINGERTRICKS[i], LEFT_FINGERTRICKS[i]]));

/** @type {ReadonlyMap<LeftFingertrickId, RightFingertrickId>} */
const LEFT_TO_RIGHT = new Map(ACTIONS.map((_, i) => [LEFT_FINGERTRICKS[i], RIGHT_FINGERTRICKS[i]]));

/**
 * Looks up the descriptor for a fingertrick ID, or null if empty/unknown.
 * @param {string | null | undefined} id
 * @returns {FingertrickInfo | null}
 */
export function getFingertrick(id) {
    return id ? (BY_ID.get(id) ?? null) : null;
}

/**
 * Returns the 10-bit finger bitmask for a fingertrick ID (0 for wrist twists, rotations, or empty).
 * @param {FingertrickId | ""} id
 * @returns {number}
 */
export function getFingerMask(id) {
    return getFingertrick(id)?.mask ?? 0;
}

/**
 * Mirrors a right-hand fingertrick ID to the left hand.
 * @param {RightFingertrickId} id
 * @returns {LeftFingertrickId}
 */
export function mirrorRightFingertrick(id) {
    const mirrored = RIGHT_TO_LEFT.get(id);
    if (!mirrored) throw new Error(`Unknown right fingertrick: ${id}`);
    return mirrored;
}

/**
 * Mirrors a left-hand fingertrick ID to the right hand.
 * @param {LeftFingertrickId} id
 * @returns {RightFingertrickId}
 */
export function mirrorLeftFingertrick(id) {
    const mirrored = LEFT_TO_RIGHT.get(id);
    if (!mirrored) throw new Error(`Unknown left fingertrick: ${id}`);
    return mirrored;
}

/**
 * Display text for a fingertrick ID in sentence case (e.g. "right_twist_up" -> "Right twist up").
 * @param {string} id
 * @param {boolean} [includeHand=true] Whether to keep the hand ("right"/"left") prefix
 * @returns {string}
 */
export function formatFingertrick(id, includeHand = true) {
    const words = id.split("_");
    if (!includeHand && getFingertrick(id)?.hand) words.shift();
    const text = words.join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
}
