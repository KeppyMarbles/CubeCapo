import { ScrambleParser } from "./parser.js";
import { detectCubeSize } from "./util.js";
/** @import { ScrambleOptimizer, ScrambleCandidate } from "./optimizer.js" */
/** @import { Move } from "./move.js" */
/** @import { ParseResult } from "./parser.js" */

/** @typedef {[number, number, number]} Vec3 */
/** @typedef {{ pos: Vec3, nVec: Vec3, color: string }} Sticker */
/** @typedef {{ n: number, stickers: Sticker[] }} CubeState */

/** @type {Readonly<Record<string, Vec3>>} */
const FACES = { R: [1, 0, 0], L: [-1, 0, 0], U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1] };

/** @type {Readonly<Record<string, [number, number]>>} Axis index (0=x, 1=y, 2=z) and clockwise direction sign */
const MOVE_AXIS = {
    R: [0, 1], L: [0, -1], M: [0, -1], x: [0, 1],
    U: [1, 1], D: [1, -1], E: [1, -1], y: [1, 1],
    F: [2, 1], B: [2, -1], S: [2, 1],  z: [2, 1],
};

/**
 * Rotates a 3D integer vector 90 degrees around the given axis.
 * @param {Vec3} vec
 * @param {number} axis
 * @param {number} dir
 * @returns {Vec3}
 */
function rotateVec([x, y, z], axis, dir) {
    if (axis === 0) return dir > 0 ? [x, z, -y] : [x, -z, y];
    if (axis === 1) return dir > 0 ? [-z, y, x] : [z, y, -x];
    return dir > 0 ? [y, -x, z] : [-y, x, z];
}

/**
 * Creates a solved NxN cube represented as 3D sticker positions and outward normals.
 * @param {number} n Cube dimension (2, 3, 4, ...)
 * @returns {CubeState}
 */
export function createCube(n) {
    /** @type {Sticker[]} */
    const stickers = [];
    const max = n - 1;
    for (const [face, nVec] of Object.entries(FACES)) {
        const axis = nVec.findIndex(v => v !== 0);
        for (let a = -max; a <= max; a += 2) {
            for (let b = -max; b <= max; b += 2) {
                /** @type {Vec3} */
                const pos = [0, 0, 0];
                pos[axis] = nVec[axis] * max;
                pos[(axis + 1) % 3] = a;
                pos[(axis + 2) % 3] = b;
                stickers.push({ pos, nVec: [nVec[0], nVec[1], nVec[2]], color: face });
            }
        }
    }
    return { n, stickers };
}

/**
 * Applies a face, wide, middle-slice, or rotation Move to a CubeState in-place.
 * @param {CubeState} cube
 * @param {Move} move
 */
export function applyMove(cube, move) {
    const [axis, sign] = MOVE_AXIS[move.alpha];
    const dir = move.isPrime ? -sign : sign;
    const turns = move.isDouble ? 2 : 1;
    const max = cube.n - 1;
    const k = move.getPhysicalSlices(cube.n);

    for (const s of cube.stickers) {
        const coord = s.pos[axis];
        const inLayer = move.isRotation
            || (move.isMiddle && Math.abs(coord) < max)
            || (!move.isMiddle && (sign > 0 ? coord >= max - 2 * (k - 1) : coord <= -max + 2 * (k - 1)));
        if (!inLayer) continue;
        for (let t = 0; t < turns; t++) {
            s.pos = rotateVec(s.pos, axis, dir);
            s.nVec = rotateVec(s.nVec, axis, dir);
        }
    }
}

/**
 * Serializes a CubeState to a canonical string for exact equality comparison.
 * @param {CubeState} cube
 * @returns {string}
 */
export function serializeCube(cube) {
    return cube.stickers
        .map(s => `${s.pos.join(",")}|${s.nVec.join(",")}=${s.color}`)
        .sort()
        .join(";");
}

/**
 * Verifies a single optimizer candidate's formatted output round-trips through the parser
 * and produces the exact same cube state as the input scramble.
 * @param {ParseResult} parseResult
 * @param {ScrambleOptimizer} optimizer
 * @param {ScrambleCandidate} candidate
 * @param {readonly boolean[]} [wedgeNotations=[true, false]] Wedge notation modes to verify
 * @param {string} [expectedState] Optional precomputed serialized state of parseResult.moves
 */
export function verifyCandidate(parseResult, optimizer, candidate, wedgeNotations = [true, false], expectedState) {
    const n = optimizer.options.cubeSize ?? detectCubeSize(parseResult.moves);
    if (expectedState === undefined) {
        const expected = createCube(n);
        for (const move of parseResult.moves) applyMove(expected, move);
        expectedState = serializeCube(expected);
    }

    for (const wedgeNotation of wedgeNotations) {
        const formatted = optimizer.formatCandidate(candidate, {
            showGrips: false,
            showOrientationColors: false,
            wedgeNotation,
            reorient: true,
        });
        const reparsed = ScrambleParser.parse(formatted, { notation: "wca" });
        const actual = createCube(n);
        for (const move of reparsed.moves) applyMove(actual, move);
        if (serializeCube(actual) !== expectedState) {
            const original = parseResult.moves.map(m => m.toString(wedgeNotation, n)).join(" ");
            throw new Error(`Cube state mismatch (wedgeNotation=${wedgeNotation})\n  Original:  ${original}\n  Candidate: ${formatted}`);
        }
    }
}

/**
 * Verifies every optimizer candidate's formatted output (both wedge and inverted-slice WCA notation)
 * round-trips through the parser and produces the exact same cube state as the input scramble.
 * @param {ParseResult} parseResult
 * @param {ScrambleOptimizer} optimizer
 * @returns {number} Number of candidates verified
 */
export function verifyCandidates(parseResult, optimizer) {
    const n = optimizer.options.cubeSize ?? detectCubeSize(parseResult.moves);
    const expected = createCube(n);
    for (const move of parseResult.moves) applyMove(expected, move);
    const expectedState = serializeCube(expected);

    for (const cand of optimizer.candidates) {
        verifyCandidate(parseResult, optimizer, cand, [true, false], expectedState);
    }
    return optimizer.candidates.length;
}
