import { Move } from "./move.js";
import { ROTATION_KEYS } from "./rotations.js";
/** @import { FaceStr, WideFaceStr, AxisStr, MoveKey, RotationStr } from "./move.js" */

/** @type {readonly ("Bd" | "D" | "F" | "U" | "Bu")[]} Standard 5 thumb positions in physical axis order (Bd <-> D <-> F <-> U <-> Bu) */
export const THUMB_POSITIONS = Object.freeze(/** @type {const} */ (["Bd", "D", "F", "U", "Bu"]));

/** @typedef {typeof THUMB_POSITIONS[number]} ThumbPosition */

const FINGER_ACTIONS = Object.freeze(/** @type {const} */ ([
    "index", "index_push", "index_front", "index_middle",
    "ring", "ring_middle", "ring_push",
    "pinky", "pinky_ring",
    "middle", "middle_push",
    "thumb",
    "twist_up", "twist_up_double", "twist_down", "twist_down_double",
]));

/** @typedef {typeof FINGER_ACTIONS[number]} FingerAction */
/** @typedef {`right_${FingerAction}`} RightFingertrick */
/** @typedef {`left_${FingerAction}`} LeftFingertrick */
/** @typedef {RightFingertrick | LeftFingertrick | "rotation" | "rotation_double"} Fingertrick */
/** @typedef {`${ThumbPosition} ${ThumbPosition}`} GripState */

/** @typedef {Partial<Record<Fingertrick, number>>} FingertrickCosts */
/** @typedef {Partial<Record<GripState, number>>} GripCosts */
/** @typedef {Partial<Record<WideFaceStr | FaceStr | AxisStr, number>>} AlphaCosts */

/**
 * @typedef {Object} GeneralCosts
 * @property {number} regrip Cost of a regrip occurring
 * @property {number} [regripPerStep] Cost multiplier per chain step distance during regrip
 * @property {number} repeatPenalty Cost of the same fingertrick occurring twice in a row
 * @property {boolean} perSliceFingertrick If fingertrick cost should be applied for each effective slice
 * @property {'right' | 'left'} handedness Dominant hand preference for tiebreaking move fingertricks
 */

/**
 * @typedef {Object} CostConfig
 * @property {GeneralCosts} general
 * @property {AlphaCosts} alpha Cost of a specific face
 * @property {GripCosts} grip Cost of a specific grip state
 * @property {FingertrickCosts} fingertrick Cost of a specific fingertrick
 */

/**
 * @typedef {Object} Transition
 * @property {GripState} next The resulting grip after the fingertrick
 * @property {Fingertrick | ""} type The fingertrick used
 * @property {GripState} [regripFrom] Starting grip before a regrip
 * @property {GripState} [regripPrompt] Target grip for pre-move regrip prompt
 * @property {number} [regripCost] Pre-calculated cost of the regrip
 * @property {number} [regripFactor] Fractional hand release multiplier (e.g. 0.5 for partial regrip, 1.0 for full regrip)
 */

/**
 * An evaluated physical execution step for a move from a specific grip.
 * @typedef {Object} ExecutionStep
 * @property {Transition} transition The transition to apply for this move
 * @property {GripState} nextGrip The resulting grip after the transition
 * @property {number} cost Step cost contributed by this move
 */

/** @typedef {Record<MoveKey, RightFingertrick | null>} RightHandFingertricks */
/** @typedef {Partial<Record<MoveKey, LeftFingertrick | null>>} LeftHandFingertricks */
/** @typedef {Record<ThumbPosition, RightHandFingertricks>} RightHandConfig */
/** @typedef {Partial<Record<ThumbPosition, LeftHandFingertricks>>} LeftHandConfig */

/**
 * @typedef {Object} TransitionConfig
 * @property {RightHandConfig} right
 * @property {LeftHandConfig} [left]
 */

/** @typedef {Partial<Record<MoveKey | RotationStr, Transition>>} TransitionCacheRow */
/** @typedef {Record<GripState, TransitionCacheRow>} TransitionCache */

/**
 * @typedef CostDetails
 * @property {number} [regrip] Cost contribution from regripping
 * @property {number} [grip] Cost contribution from thumb grip placement
 * @property {number} [fingertrick] Cost contribution from move fingertrick execution
 * @property {number} [alpha] Cost contribution from face/alpha turn preference
 * @property {number} [repeat] Penalty for reusing a finger on the same hand consecutively
 */

/** @type {readonly RightFingertrick[]} List of all 16 right-hand fingertricks */
export const RIGHT_FINGERTRICKS = Object.freeze(FINGER_ACTIONS.map(a => /** @type {RightFingertrick} */ (`right_${a}`)));

/** @type {readonly LeftFingertrick[]} List of all 16 left-hand fingertricks */
export const LEFT_FINGERTRICKS = Object.freeze(FINGER_ACTIONS.map(a => /** @type {LeftFingertrick} */ (`left_${a}`)));

/** @type {ReadonlyMap<RightFingertrick, LeftFingertrick>} */
const RIGHT_TO_LEFT = new Map(FINGER_ACTIONS.map((a, i) => [RIGHT_FINGERTRICKS[i], LEFT_FINGERTRICKS[i]]));

/** @type {ReadonlyMap<LeftFingertrick, RightFingertrick>} */
const LEFT_TO_RIGHT = new Map(FINGER_ACTIONS.map((a, i) => [LEFT_FINGERTRICKS[i], RIGHT_FINGERTRICKS[i]]));

/** @type {Readonly<Record<string, number>>} Bit positions per finger within a hand */
const FINGER_BITS = Object.freeze({ thumb: 1, index: 2, middle: 4, ring: 8, pinky: 16 });

/** @type {ReadonlyMap<string, number>} 10-bit mask of fingers used by each fingertrick (0 for wrist twists / rotations) */
const FINGER_MASKS = new Map([...RIGHT_FINGERTRICKS, ...LEFT_FINGERTRICKS].map(ft => {
    const [hand, ...parts] = ft.split("_");
    const shift = hand === "left" ? 5 : 0;
    let mask = 0;
    for (const part of parts) {
        if (part in FINGER_BITS) mask |= FINGER_BITS[part] << shift;
    }
    return [ft, mask];
}));

/**
 * Returns the 10-bit finger bitmask for a fingertrick (0 for wrist twists, rotations, or empty).
 * @param {Fingertrick | ""} ft
 * @returns {number}
 */
export function getFingerMask(ft) {
    return FINGER_MASKS.get(ft) ?? 0;
}

/**
 * Mirrors a right-hand fingertrick to the left hand across the M-slice.
 * @param {RightFingertrick} ft
 * @returns {LeftFingertrick}
 */
export function mirrorRightFingertrick(ft) {
    const mirrored = RIGHT_TO_LEFT.get(ft);
    if (!mirrored) throw new Error(`Unknown right fingertrick: ${ft}`);
    return mirrored;
}

/**
 * Mirrors a left-hand fingertrick to the right hand across the M-slice.
 * @param {LeftFingertrick} ft
 * @returns {RightFingertrick}
 */
export function mirrorLeftFingertrick(ft) {
    const mirrored = LEFT_TO_RIGHT.get(ft);
    if (!mirrored) throw new Error(`Unknown left fingertrick: ${ft}`);
    return mirrored;
}

/** @type {Readonly<Record<string, number>>} Index deltas along THUMB_POSITIONS for wrist twists */
const WRIST_DELTAS = Object.freeze({
    twist_up: 1,
    twist_down: -1,
    twist_up_double: 2,
    twist_down_double: -2,
});

/** @type {Readonly<Record<string, number>>} Index deltas along THUMB_POSITIONS for x rotations */
const X_ROTATION_DELTAS = Object.freeze({ "x": 1, "x'": -1, "x2": 2, "x2'": -2 });

/** @param {ThumbPosition} pos */
const isPivot = (pos) => pos === "U" || pos === "D";

/** @param {ThumbPosition} pos */
const isBack = (pos) => pos === "Bu" || pos === "Bd";

/**
 * Shifts a thumb position along Bd <-> D <-> F <-> U <-> Bu, or returns null if out of range.
 * @param {ThumbPosition} pos
 * @param {number} delta
 * @returns {ThumbPosition | null}
 */
function shiftThumb(pos, delta) {
    return THUMB_POSITIONS[THUMB_POSITIONS.indexOf(pos) + delta] ?? null;
}

/**
 * Splits a GripState string into its two ThumbPosition components.
 * @param {GripState} grip
 * @returns {[ThumbPosition, ThumbPosition]}
 */
export function splitGrip(grip) {
    return /** @type {[ThumbPosition, ThumbPosition]} */ (grip.split(" "));
}

/**
 * Calculates the chain step distance between two grip states along Bd <-> D <-> F <-> U <-> Bu.
 * @param {GripState} fromGrip
 * @param {GripState} toGrip
 * @returns {number}
 */
export function computeRegripDistance(fromGrip, toGrip) {
    if (!fromGrip || !toGrip || fromGrip === toGrip) return 0;
    const [l1, r1] = splitGrip(fromGrip);
    const [l2, r2] = splitGrip(toGrip);
    return Math.abs(THUMB_POSITIONS.indexOf(l1) - THUMB_POSITIONS.indexOf(l2))
        + Math.abs(THUMB_POSITIONS.indexOf(r1) - THUMB_POSITIONS.indexOf(r2));
}

/**
 * Resolves a 180° Y rotation (y2 / y2').
 * @param {ThumbPosition} l Left thumb position
 * @param {ThumbPosition} r Right thumb position
 * @returns {{ nextL: ThumbPosition, nextR: ThumbPosition, regripL: boolean, regripR: boolean }}
 */
function resolveY2(l, r) {
    const pivotL = isPivot(l), pivotR = isPivot(r);
    const backL = isBack(l), backR = isBack(r);

    // Dual vertical pivot (U/D)
    if (pivotL && pivotR) return { nextL: l, nextR: r, regripL: false, regripR: false };
    // F <-> B continuous swap (preserves Bu vs Bd)
    if (l === "F" && backR) return { nextL: r, nextR: "F", regripL: false, regripR: false };
    if (backL && r === "F") return { nextL: "F", nextR: l, regripL: false, regripR: false };
    // One pivot + Back riding to Front
    if (pivotL && backR) return { nextL: l, nextR: "F", regripL: false, regripR: false };
    if (backL && pivotR) return { nextL: "F", nextR: r, regripL: false, regripR: false };
    // Both thumbs on back (one rides to F, one regrips to F)
    if (backL && backR) return { nextL: "F", nextR: "F", regripL: false, regripR: true };
    // Single pivot (other releases to F)
    if (pivotL) return { nextL: l, nextR: "F", regripL: false, regripR: true };
    if (pivotR) return { nextL: "F", nextR: r, regripL: true, regripR: false };
    // Both release to F
    return { nextL: "F", nextR: "F", regripL: true, regripR: true };
}

/**
 * Resolves a quarter-turn Y rotation (y / y'): U/D thumbs pivot in place, others regrip to F.
 * @param {ThumbPosition} l
 * @param {ThumbPosition} r
 * @returns {{ nextL: ThumbPosition, nextR: ThumbPosition, regripL: boolean, regripR: boolean }}
 */
function resolveY90(l, r) {
    const pivotL = isPivot(l);
    const pivotR = isPivot(r);
    return {
        nextL: pivotL ? l : "F",
        nextR: pivotR ? r : "F",
        regripL: !pivotL,
        regripR: !pivotR,
    };
}

/**
 * Computes the transition for a full-cube X, Y, or Z rotation.
 * @param {GripState} grip
 * @param {RotationStr} rotKey
 * @returns {Transition | null}
 */
function computeRotationTransition(grip, rotKey) {
    const [l, r] = splitGrip(grip);
    const isQuarter = !rotKey.includes("2");
    /** @type {Fingertrick} */
    const type = isQuarter ? "rotation" : "rotation_double";

    if (rotKey[0] === "x") {
        const delta = X_ROTATION_DELTAS[rotKey];
        const nextL = shiftThumb(l, delta);
        const nextR = shiftThumb(r, delta);
        return nextL && nextR ? { next: `${nextL} ${nextR}`, type } : null;
    }

    if (rotKey[0] === "y") {
        const { nextL, nextR, regripL, regripR } = isQuarter ? resolveY90(l, r) : resolveY2(l, r);
        return { next: `${nextL} ${nextR}`, type, regripFactor: (Number(regripL) + Number(regripR)) * 0.5 };
    }

    // Z rotation requires neither thumb on U/D
    return isPivot(l) || isPivot(r) ? null : { next: grip, type };
}

/**
 * Calculates the resulting grip state after performing a fingertrick action.
 * @param {GripState} grip
 * @param {Fingertrick} ft
 * @returns {GripState | null}
 */
function applyFingertrick(grip, ft) {
    const isRight = ft.startsWith("right_");
    const isLeft = !isRight && ft.startsWith("left_");
    if (!isRight && !isLeft) return grip;

    const delta = WRIST_DELTAS[ft.slice(isRight ? 6 : 5)];
    if (delta === undefined) return grip;

    const [l, r] = splitGrip(grip);
    const next = shiftThumb(isRight ? r : l, delta);
    if (!next) return null;
    return isRight ? `${l} ${next}` : `${next} ${r}`;
}

export class ExecutionEvaluator {
    /**
     * @param {CostConfig} config
     * @param {TransitionConfig} transitions
     */
    constructor(config, transitions) {
        /** @type {CostConfig} */
        this.config = config;
        /** @type {TransitionConfig} */
        this.transitions = transitions;
        /** @type {GripState[]} Invariant list of grip keys */
        this.allGripKeys = /** @type {GripState[]} */ (Object.keys(this.config.grip));
        /** @type {Map<GripState, number>} Index of each grip within allGripKeys */
        this.gripIndexes = new Map(this.allGripKeys.map((grip, i) => [grip, i]));
        /** @type {TransitionCache} Cache for transitions */
        this.transitionCache = this.initTransitionCache();
        /** @type {Map<string, ExecutionStep[]>} Cross-run cache for evaluated step options */
        this.stepOptionsCache = new Map();
    }

    /**
     * @param {GripState} grip
     * @returns {number}
     */
    getGripIndex(grip) {
        const index = this.gripIndexes.get(grip);
        if (index === undefined) throw new Error(`Unknown grip: ${grip}`);
        return index;
    }

    /**
     * Pre-computes transition objects for fast O(1) lookups during optimization.
     * @returns {TransitionCache}
     */
    initTransitionCache() {
        /** @type {TransitionCache} */
        const cache = /** @type {TransitionCache} */ ({});
        if (!this.transitions) return cache;

        const { right: rightConfig, left: leftConfig } = this.transitions;
        const { handedness } = this.config.general;
        const ftCosts = this.config.fingertrick;

        for (const grip of this.allGripKeys) {
            /** @type {TransitionCacheRow} */
            const cacheRow = {};
            const [l, r] = splitGrip(grip);

            const rMoves = rightConfig?.[r];
            const lMovesRaw = rightConfig?.[l];
            const lCustomMoves = leftConfig?.[l];

            // Resolve left-hand moves: use explicit leftConfig override if present, else mirror from rightConfig
            /** @type {Partial<Record<MoveKey, Fingertrick | null>>} */
            const lMoves = {};
            if (lMovesRaw) {
                for (const moveKey in lMovesRaw) {
                    const key = /** @type {MoveKey} */ (moveKey);
                    const mirroredMove = Move.MIRROR_MOVE_MAP[key] ?? key;
                    const custom = lCustomMoves?.[mirroredMove];
                    if (custom !== undefined) {
                        lMoves[mirroredMove] = custom;
                    } else {
                        const ft = lMovesRaw[key];
                        lMoves[mirroredMove] = ft ? mirrorRightFingertrick(ft) : null;
                    }
                }
            }

            /** @type {Set<MoveKey>} */
            const allMoveKeys = new Set(/** @type {MoveKey[]} */ ([
                ...Object.keys(lMoves),
                ...(rMoves ? Object.keys(rMoves) : []),
            ]));

            for (const key of allMoveKeys) {
                const lFt = lMoves[key];
                const rFt = rMoves?.[key];
                let selectedFt = rFt || lFt;
                if (lFt && rFt) {
                    const lCost = ftCosts[lFt] ?? 0;
                    const rCost = ftCosts[rFt] ?? 0;
                    if (lCost < rCost) {
                        selectedFt = lFt;
                    } else if (rCost < lCost) {
                        selectedFt = rFt;
                    } else {
                        selectedFt = handedness === "left" ? lFt : rFt;
                    }
                }
                if (!selectedFt) continue;

                const nextGrip = applyFingertrick(grip, selectedFt);
                if (nextGrip) cacheRow[key] = { next: nextGrip, type: selectedFt };
            }

            for (const rotKey of ROTATION_KEYS) {
                const trans = computeRotationTransition(grip, rotKey);
                if (trans) cacheRow[rotKey] = trans;
            }

            cache[grip] = cacheRow;
        }

        return cache;
    }

    /**
     * @param {GripState} grip
     * @param {MoveKey | RotationStr} moveKey
     * @returns {Transition | null}
     */
    getTransition(grip, moveKey) {
        return this.transitionCache?.[grip]?.[moveKey] || null;
    }

    /**
     * @param {Transition} transition
     * @param {Move} move
     * @param {number | null} [cubeSize=null]
     * @param {GripState} [regripFromGrip] Optional starting grip if a regrip occurred before this move
     * @param {CostDetails} [outDetails] Optional object to populate with itemized cost components
     * @param {number} [prevFingerMask=0] 10-bit finger mask of the immediately preceding move
     * @returns {number}
     */
    computeCost(transition, move, cubeSize = null, regripFromGrip, outDetails, prevFingerMask = 0) {
        if (!transition) return Infinity;

        let regripCost = (transition.regripFactor ?? 0) * (this.config.general.regrip ?? 0);
        if (transition.regripCost !== undefined) {
            regripCost += transition.regripCost;
        } else if (regripFromGrip) {
            const distance = computeRegripDistance(regripFromGrip, transition.regripPrompt || transition.next);
            regripCost += (this.config.general.regrip ?? 0) + distance * (this.config.general.regripPerStep ?? 0);
        }

        const gripCost = this.config.grip[transition.next] ?? 0;
        const ftType = /** @type {Fingertrick} */ (transition.type);
        const ftCost = (ftType && this.config.fingertrick[ftType]) ?? 0;
        const totalFtCost = this.config.general.perSliceFingertrick ? move.getPhysicalSlices(cubeSize) * ftCost : ftCost;
        const alphaKey = /** @type {FaceStr} */ (move.isInvertedSlice ? move.alpha.toLowerCase() : move.alpha);
        const alphaCost = this.config.alpha[alphaKey] ?? 0;
        const repeatCost = !transition.regripPrompt && (prevFingerMask & getFingerMask(transition.type)) !== 0
            ? (this.config.general.repeatPenalty ?? 0)
            : 0;

        if (outDetails) {
            outDetails.regrip = regripCost;
            outDetails.grip = gripCost;
            outDetails.fingertrick = totalFtCost;
            outDetails.alpha = alphaCost;
            outDetails.repeat = repeatCost;
        }

        return regripCost + gripCost + totalFtCost + alphaCost + repeatCost;
    }

    /**
     * Evaluates ways to execute a move from a grip: directly, and/or after a regrip.
     * Results are cached per evaluator since costs depend only on the fixed config.
     * @param {GripState} currentGrip
     * @param {Move} move
     * @param {number | null} [cubeSize=null]
     * @param {boolean} [searchRegrips=false] Whether to include regrip options even when a direct transition exists
     * @param {number} [maxRegripBranches=2] Maximum number of regrip options to include
     * @returns {ExecutionStep[]}
     */
    getStepOptions(currentGrip, move, cubeSize = null, searchRegrips = false, maxRegripBranches = 2) {
        const movedKey = move.toKey();
        const cacheKey = `${currentGrip}|${movedKey}|${Number(move.isInvertedSlice)}|${move.sliceNum}|${cubeSize}|${Number(searchRegrips)}|${maxRegripBranches}`;
        const cached = this.stepOptionsCache.get(cacheKey);
        if (cached) return cached;

        /** @type {ExecutionStep[]} */
        const steps = [];
        const directTrans = this.getTransition(currentGrip, movedKey);
        if (directTrans) {
            steps.push({ transition: directTrans, nextGrip: directTrans.next, cost: this.computeCost(directTrans, move, cubeSize) });
        }

        if ((!directTrans || searchRegrips) && maxRegripBranches > 0) {
            const baseRegrip = this.config.general.regrip ?? 0;
            const regripPerStep = this.config.general.regripPerStep ?? 0;
            /** @type {Map<GripState, ExecutionStep>} */
            const bestRegripByNext = new Map();

            for (const targetGrip of this.allGripKeys) {
                if (targetGrip === currentGrip) continue;
                const targetTrans = this.getTransition(targetGrip, movedKey);
                if (!targetTrans) continue;

                /** @type {Transition} */
                const transition = {
                    next: targetTrans.next,
                    type: targetTrans.type,
                    regripFrom: currentGrip,
                    regripPrompt: targetGrip,
                    regripCost: baseRegrip + computeRegripDistance(currentGrip, targetGrip) * regripPerStep,
                    ...(targetTrans.regripFactor !== undefined ? { regripFactor: targetTrans.regripFactor } : {}),
                };
                const step = { transition, nextGrip: targetTrans.next, cost: this.computeCost(transition, move, cubeSize, currentGrip) };
                const prev = bestRegripByNext.get(targetTrans.next);
                const isCheaper = !prev || step.cost < prev.cost;
                const isBetterPrompt = prev !== undefined
                    && step.cost === prev.cost
                    && (this.config.grip[targetGrip] ?? 0) < (this.config.grip[prev.transition.regripPrompt ?? prev.nextGrip] ?? 0);
                if (isCheaper || isBetterPrompt) {
                    bestRegripByNext.set(targetTrans.next, step);
                }
            }

            const regrips = Array.from(bestRegripByNext.values());
            regrips.sort((a, b) => a.cost - b.cost);
            steps.push(...regrips.slice(0, maxRegripBranches));
        }

        this.stepOptionsCache.set(cacheKey, steps);
        return steps;
    }
}
