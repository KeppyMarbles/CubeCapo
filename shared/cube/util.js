import { Move } from "./move.js";
import { defaultColorScheme } from "../defaults.js";
/** @import { FaceStr, RotationStr } from "./move.js" */

/**
 * @typedef {Object} Orientation
 * @property {FaceStr} up The face on top
 * @property {FaceStr} front The face in front
 */

/**
 * @typedef {Object} StartingRotation
 * @property {RotationStr | null} up Rotation that moves the up face into place
 * @property {RotationStr | null} front Rotation that moves the front face into place
 */

/** @typedef {Record<FaceStr, string>} ColorSchemeConfig */

/**
 * Detects the cube size (2, 3, 4, 5, 6, 7, ...) from a parsed Move array.
 * @param {Move[]} moves
 * @returns {number} Cube size N
 */
export function detectCubeSize(moves) {
    if (!Array.isArray(moves) || moves.length === 0) return 3;

    let maxSlice = 1;
    let hasMaxSliceLDB = false;

    for (const move of moves) {
        if (!move || move.isRotation || move.sliceNum <= 1) continue;
        const isLDB = move.alpha === "L" || move.alpha === "D" || move.alpha === "B";
        if (move.sliceNum > maxSlice) {
            maxSlice = move.sliceNum;
            hasMaxSliceLDB = isLDB;
        } else if (move.sliceNum === maxSlice && isLDB) {
            hasMaxSliceLDB = true;
        }
    }

    if (maxSlice >= 2) return hasMaxSliceLDB ? (maxSlice * 2 + 1) : (maxSlice * 2);
    // 2x2 scrambles have <= 12 moves and no wide moves
    return moves.length <= 12 ? 2 : 3;
}

/**
 * Returns top and front colors for a starting cube rotation.
 * @param {StartingRotation} [rotation]
 * @param {ColorSchemeConfig} [colorScheme=defaultColorScheme] Color mapping for faces
 * @returns {{ topColor: string, frontColor: string }}
 */
export function getOrientationColors(rotation, colorScheme = defaultColorScheme) {
    if (!rotation) return { topColor: "", frontColor: "" };

    /** @type {FaceStr} */
    let up = "U";
    /** @type {FaceStr} */
    let front = "F";

    // Trace U and F back to their original faces through the inverse rotations in reverse order
    for (const rot of [rotation.front, rotation.up]) {
        const inv = rot && Move.INV_TRANSPOSITIONS[rot];
        if (!inv) continue;
        up = inv[up];
        front = inv[front];
    }

    return {
        topColor: colorScheme[up] || up,
        frontColor: colorScheme[front] || front,
    };
}

/**
 * Returns the rotation pair (up, front) required to restore a given cube orientation back to a target orientation.
 * @param {Orientation} fromOrientation
 * @param {Orientation} [toOrientation={ up: "U", front: "F" }]
 * @returns {StartingRotation}
 */
export function getRestoringRotation(fromOrientation, toOrientation = { up: "U", front: "F" }) {
    if (!fromOrientation) return { up: null, front: null };

    for (const topRot of Move.TOP_ROTATIONS) {
        for (const frontRot of Move.FRONT_ROTATIONS) {
            const test = { ...fromOrientation };
            if (topRot) Move.transposeOrientation(test, topRot);
            if (frontRot) Move.transposeOrientation(test, frontRot);
            if (test.up === toOrientation.up && test.front === toOrientation.front) {
                return { up: topRot, front: frontRot };
            }
        }
    }

    return { up: null, front: null };
}

/**
 * Calculates the resulting orientation after applying a sequence of moves (including rotations and wide moves).
 * @param {readonly Move[]} moves
 * @param {Orientation} [initialOrientation={ up: "U", front: "F" }]
 * @returns {Orientation}
 */
export function getFinalOrientation(moves, initialOrientation = { up: "U", front: "F" }) {
    const orientation = { ...initialOrientation };
    if (!Array.isArray(moves)) return orientation;

    for (const move of moves) {
        const rotation = move?.getAssociatedRotation();
        if (rotation) Move.transposeOrientation(orientation, rotation);
    }

    return orientation;
}

/**
 * Flattens and normalizes a sequence of moves by decomposing slice and wide moves
 * and propagating mid-scramble rotations into pure face moves.
 * @param {readonly Move[]} moves Sequence of moves to normalize
 * @returns {Move[]} Normalized, rotation-free sequence of pure face moves
 */
export function normalizeScramble(moves) {
    if (!Array.isArray(moves) || moves.length === 0) return [];

    /** @type {Move[]} */
    const normalized = [];
    const decomp = { faceMoves: /** @type {Move[]} */ ([]), rotation: /** @type {RotationStr | null} */ (null) };

    for (let i = moves.length - 1; i >= 0; i--) {
        const move = moves[i];
        if (!move) continue;

        const { faceMoves, rotation } = move.decompose(decomp);
        if (rotation) {
            for (const m of normalized) m.transposeInverse(rotation);
        }
        if (faceMoves) normalized.unshift(...faceMoves);
    }

    return normalized;
}
