import { Move, ALPHA_INDEXES } from "./move.js";
/** @import { Orientation } from "./util.js" */
/** @import { RotationStr, FacePermutation } from "./move.js" */

// Lookup tables that let the optimizer's search track cube rotations using small integers.

/** @type {readonly RotationStr[]} */
export const ROTATION_KEYS = Object.freeze(/** @type {RotationStr[]} */ (Object.keys(Move.TRANSPOSITIONS)));
export const ROTATION_COUNT = ROTATION_KEYS.length;

/** @type {Readonly<Record<string, number>>} */
export const ROTATION_INDEXES = Object.freeze(Object.fromEntries(ROTATION_KEYS.map((key, i) => [key, i])));

/**
 * Enumerates all 24 cube rotation states (face permutations) and the transition table between them.
 * Index 0 is the identity permutation (null).
 */
function buildRotationStates() {
    /** @type {(FacePermutation | null)[]} */
    const states = [null];
    const idOf = (/** @type {FacePermutation | null} */ p) => Move.MOVE_LIST.map(f => p ? p[f] : f).join("");
    const indexes = new Map([[idOf(null), 0]]);
    /** @type {number[]} */
    const after = [];

    for (let s = 0; s < states.length; s++) {
        const perm = states[s];
        for (const rotKey of ROTATION_KEYS) {
            const rot = Move.TRANSPOSITIONS[rotKey];
            const next = Object.freeze(Object.fromEntries(Move.MOVE_LIST.map(f => [f, rot[perm ? perm[f] : f]])));
            const id = idOf(next);
            let index = indexes.get(id);
            if (index === undefined) {
                index = states.length;
                states.push(next);
                indexes.set(id, index);
            }
            after[s * ROTATION_COUNT + ROTATION_INDEXES[rotKey]] = index;
        }
    }

    return { states, after: Int8Array.from(after) };
}

const rotationStates = buildRotationStates();

/** The net effect of a sequence of rotations on move faces */
export const PERMUTATIONS = Object.freeze(rotationStates.states);

/** Permutation index after appending a rotation, at permutation * ROTATION_COUNT + rotation */
export const PERMUTATION_AFTER = rotationStates.after;

/** Every orientation of the cube, in the same index order as PERMUTATIONS */
export const ORIENTATIONS = Object.freeze(PERMUTATIONS.map(p =>
    /** @type {Orientation} */ (Object.freeze({ up: p ? p.U : "U", front: p ? p.F : "F" }))
));

/** Orientation index after a rotation, at orientation * ROTATION_COUNT + rotation */
export const ORIENTATION_AFTER = PERMUTATION_AFTER;

/** @type {ReadonlyMap<string, number>} */
const orientationIndexes = new Map(ORIENTATIONS.map((o, i) => [`${o.up}${o.front}`, i]));

/**
 * @param {Orientation} orientation
 * @returns {number} Index of the orientation in ORIENTATIONS
 */
export function getOrientationIndex(orientation) {
    const index = orientationIndexes.get(`${orientation.up}${orientation.front}`);
    if (index === undefined) throw new Error(`Unknown orientation: ${orientation.up} ${orientation.front}`);
    return index;
}

/** Alpha index of a face move after a permutation is applied, at permutation * FACE_COUNT + alpha */
export const PERMUTATION_FACE = Int8Array.from(PERMUTATIONS.flatMap(perm =>
    Move.MOVE_LIST.map(face => ALPHA_INDEXES[perm ? perm[face] : face])
));

/** Alpha index of the opposite face, which is the alpha of a move once it becomes a wide move */
export const WIDE_OPPOSITE = Int8Array.from(Move.MOVE_LIST.map(face => ALPHA_INDEXES[Move.WIDE_EQUIVALENTS[face]]));

/** The rotation index that performing a wide move applies to the cube, at (alpha * 2 + prime) * 2 + double */
export const WIDE_ROTATION = Int8Array.from(Move.MOVE_LIST.flatMap(face => [false, true].flatMap(isPrime => [false, true].map(isDouble => {
    const wide = new Move(face, isPrime, isDouble, false, true);
    const rotKey = wide.getAssociatedRotation();
    if (!rotKey) throw new Error(`No rotation for wide move ${wide.toKey()}`);
    return ROTATION_INDEXES[rotKey];
}))));

/**
 * @param {number} alphaIndex Index in ALPHAS of a face
 * @param {boolean} isPrime
 * @param {boolean} isDouble
 * @returns {number} The rotation index performing that wide move applies to the cube
 */
export function getWideRotation(alphaIndex, isPrime, isDouble) {
    return WIDE_ROTATION[(alphaIndex * 2 + Number(isPrime)) * 2 + Number(isDouble)];
}
