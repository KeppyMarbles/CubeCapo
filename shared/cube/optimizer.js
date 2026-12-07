import { defaultFormatOptions, defaultRunOptions } from "../defaults.js";
import { Move, ALPHAS, ALPHA_INDEXES, ALPHA_COUNT, FACE_COUNT } from "./move.js";
import {
    ROTATION_KEYS, ROTATION_COUNT, ROTATION_INDEXES, ORIENTATIONS, ORIENTATION_AFTER, PERMUTATIONS, PERMUTATION_AFTER, PERMUTATION_FACE, WIDE_OPPOSITE,
    getOrientationIndex, getWideRotation
} from "./rotations.js";
import { getOrientationColors, getRestoringRotation, detectCubeSize, normalizeScramble, getFinalOrientation } from "./util.js";
import { getFingerMask } from "./fingertrick.js";
/** @import { ExecutionEvaluator, GripState, Transition, CostDetails } from "./evaluator.js" */
/** @import { Orientation, StartingRotation, ColorSchemeConfig } from "./util.js" */
/** @import { ParseResult, NotationMode } from "./parser.js" */
/** @import { FaceStr, MoveStr } from "./move.js" */

/**
 * @typedef {Object} FormatOptions
 * @property {boolean} [showGrips] If grip prompts (starting grip and regrip transitions) should be included in output
 * @property {boolean} [showBoundaries] If the scramble should show `|` where partitions were made
 * @property {boolean} [wedgeNotation] If wide moves should be output using wedge count notation (e.g. Rw, 3Rw)
 * @property {boolean} [showOrientationColors] If starting orientation should be displayed as color names (e.g. White top, Green front)
 * @property {boolean} [compactOrientationColors] If starting orientation colors should be abbreviated to their first character (e.g. [Y/O])
 * @property {boolean} [reorient] If ending rotation moves should be appended to undo starting rotation
 * @property {ColorSchemeConfig} [colorScheme] Color mapping for faces
 */

/**
 * @typedef {Object} ScrambleOptions Settings that describe the scramble being optimized
 * @property {number | null} cubeSize Target cube size (e.g. 3 for 3x3, 7 for 7x7), detected automatically if null
 */

/**
 * @typedef {Object} SearchOptions Settings that control how the search is performed
 * @property {number} depth The branch pruning threshold
 * @property {number} maxIterations Number of iterations to try before bailing out
 * @property {number} [maxRegripBranches] Maximum number of candidate regrips to explore when a regrip is required
 * @property {boolean} searchStartingOrientations If all orientations should be searched
 * @property {boolean} pruneStartingOrientations If an orientation search should be stopped if worse than best orientation
 * @property {boolean} memoize If search shouldn't continue if same index, orientation and grip is reached
 * @property {boolean} [wideReplace] If search should try replacing single moves with wide moves
 * @property {boolean} [searchRegrips] If regrip candidates should always be explored, even when a direct transition exists
 * @property {boolean} [injectXRotations] If search should try injecting X rotations mid-scramble
 * @property {boolean} [injectYRotations] If search should try injecting Y rotations mid-scramble
 * @property {boolean} [injectZRotations] If search should try injecting Z rotations mid-scramble
 * @property {number} [partitionLength] Maximum length of scramble partitions (0 or undefined to disable)
 * @property {number} [maxCapacity] Maximum number of candidate scrambles to retain (default 50)
 */

/** @typedef {SearchOptions & ScrambleOptions} RunOptions */

/**
 * @typedef OrientationResultInfo
 * @property {StartingRotation} startingRotation The rotations that put the cube in this starting orientation
 * @property {GripState} [startingGrip] The starting grip used
 * @property {number} cost The scramble cost
 * @property {number} iterations The number of iterations of search
 * @property {boolean} maxed If the max iteration count was hit
 */

/**
 * @typedef {Object} ScrambleCandidate
 * @property {Move[]} scramble Transposed candidate scramble moves
 * @property {number} cost Total cost of candidate
 * @property {StartingRotation} startingRotation The rotations applied at the start to reach the starting orientation
 * @property {Orientation} finalOrientation Final orientation of the cube after scramble
 * @property {GripState} startingGrip Starting thumb placement grip
 * @property {number[]} partitionBoundaries Indices where partition boundaries occur
 * @property {GripState} finalGrip Final thumb placement grip after candidate execution
 */

/**
 * @typedef ScrambleBreakdownEntry
 * @property {MoveStr | "(start)"} move The move for this step, or "(start)" for the initial grip
 * @property {Transition} transition The transition occurring from this move
 * @property {number} addedCost The total cost of the transition
 * @property {CostDetails} [costBreakdown] Itemized breakdown of the cost components (fingertrick, grip, alpha, etc.)
 * @property {boolean} [isPartitionBoundary] If this move starts a new partition
 */

/**
 * @typedef OptimizationResult
 * @property {boolean} success Whether optimization completed successfully
 * @property {string} [bestScrambleStr] Transposed best scramble string
 * @property {ScrambleBreakdownEntry[]} [breakdown] Move-by-move breakdown entries
 * @property {number} [bestCost] Total cost of the optimized scramble
 * @property {number} [searchTime] Search runtime in milliseconds
 * @property {number | null} [cubeSize] Detected cube dimension (e.g. 3 for 3x3)
 * @property {NotationMode} [resolvedNotation] Resolved notation mode ('wca' | 'sign')
 * @property {string} [profileName] Name of the active profile used for optimization
 * @property {string} [error] Error message if optimization failed
 * @property {boolean} [isParseError] Whether the failure was due to unparseable/unsupported scramble text
 */

/** @typedef {(response: OptimizationResult) => void} SendOptimizationResponse */

/**
 * @typedef {Object} SearchContext One partition search, from a fixed starting point to a fixed end
 * @property {Move[]} moves The scramble being searched; never modified
 * @property {number} startIndex Physical index in moves where the search begins
 * @property {number} endIndex Physical index in moves where the search ends
 * @property {number} offset Difference between physical index in moves and logical index in original scramble
 * @property {GripState} startGrip The grip the whole scramble started with
 * @property {number} minCost Lowest cost found so far
 * @property {ScrambleCandidate[]} minResults Candidates tied for lowest cost
 */

/**
 * @typedef {Object} StepOption One way to execute a move: directly, or after a regrip
 * @property {Transition} transition
 * @property {number} nextGrip Index of the grip after the move
 * @property {number} cost
 * @property {number} fingerMask 10-bit mask of fingers used by this step's fingertrick
 */

/**
 * @typedef {Object} MoveVariant Everything about a move except which face it turns, which the search changes by rotating the cube
 * @property {number} sliceNum
 * @property {boolean} isPrime
 * @property {boolean} isDouble
 * @property {boolean} isInvertedSlice
 * @property {boolean} isRotation
 * @property {(StepOption[] | undefined)[]} options Ways to execute the move, indexed by alpha * grip count + grip
 */

/**
 * @typedef {Object} InjectedRotation
 * @property {number} rotation Index into ROTATION_KEYS
 * @property {number} variant Index into this.variants
 * @property {number} alpha Index into ALPHAS
 */

export class ScrambleOptimizer {
    /**
     * Computes a unique signature string for deduplicating scramble candidates.
     * @param {ScrambleCandidate} candidate
     * @returns {string}
     */
    static getCandidateSignature(candidate) {
        const rotUp = candidate.startingRotation?.up || "";
        const rotFront = candidate.startingRotation?.front || "";
        return `${candidate.startingGrip || ""}|${rotUp}|${rotFront}|${candidate.scramble.join(" ")}`;
    }

    /**
     * Inserts a candidate into a tied-cost candidate array with deduplication and capacity limit.
     * @param {ScrambleCandidate[]} targetList
     * @param {ScrambleCandidate} candidate
     * @param {number} [maxCapacity=50]
     */
    static addCandidate(targetList, candidate, maxCapacity = 50) {
        if (targetList.length === 0 || candidate.cost < targetList[0].cost) {
            targetList.length = 0;
            targetList.push(candidate);
        } else if (candidate.cost === targetList[0].cost && targetList.length < maxCapacity) {
            const sig = ScrambleOptimizer.getCandidateSignature(candidate);
            if (!targetList.some(c => ScrambleOptimizer.getCandidateSignature(c) === sig)) {
                targetList.push(candidate);
            }
        }
    }

    /**
     * @param {Move[]} moves
     * @returns {Move[]}
     */
    static copyScramble(moves) {
        return moves.map(move => move.clone());
    }

    /**
     * @param {ExecutionEvaluator} evaluator Evaluator for grip transitions and execution costs
     * @param {(() => void) | null} [callback] Function to call when an orientation optimization finishes
     */
    constructor(evaluator, callback = null) {
        /** @type {ExecutionEvaluator} */
        this.evaluator = evaluator;
        /** @type {(() => void) | null} */
        this.callback = callback || null;
        /** @type {RunOptions} */
        this.options = { ...defaultRunOptions };
        /** @type {number} */
        this.iterations = 0;
        /** @type {Map<number, number> | null} Amount of found scrambles with a specific cost */
        this.distribution = null;
        /** @type {ScrambleCandidate[]} All candidate scrambles tied for lowest cost */
        this.candidates = [];
        /** @type {OrientationResultInfo[] | null} */
        this.orientationInfo = null;
        /** @type {Float64Array} Lowest cost found so far to reach each (logical index, grip, orientation) search state */
        this.memo = new Float64Array(0);
        /** @type {MoveVariant[]} */
        this.variants = [];
        /** @type {Map<number, number>} Index in variants of each distinct combination of move properties */
        this.variantIndexes = new Map();
        /** @type {InjectedRotation[]} Rotations the search may inject before a move, in the order they are tried */
        this.injectedRotations = [];
        /** @type {Uint8Array} Whether each rotation can be performed directly from each grip, at grip * ROTATION_COUNT + rotation */
        this.canRotate = new Uint8Array(0);
        // Scratch space for the partition search currently running
        /** @type {Int8Array} Alpha of each move before any rotation of the search is applied */
        this.baseAlphas = new Int8Array(0);
        /** @type {Int32Array} Variants of each move (normal, wide, prime, prime+wide); at move * 4 + kind, -1 when not allowed */
        this.baseVariants = new Int32Array(0);
        /** @type {Int32Array} Variant of each move executed so far by the search */
        this.pathVariants = new Int32Array(0);
        /** @type {Int8Array} Alpha of each move executed so far by the search */
        this.pathAlphas = new Int8Array(0);
        /** @type {Transition[]} Transition of each move executed so far by the search */
        this.pathTransitions = [];
    }

    /**
     * Adds a scramble cost to the current distribution.
     * @param {number} cost
     */
    recordCost(cost) {
        if (!this.distribution) return;
        const rounded = Math.round(cost * 2) / 2;
        this.distribution.set(rounded, (this.distribution.get(rounded) || 0) + 1);
    }

    /**
     * Resets everything the search caches between runs, since it depends on the run options.
     * @param {number} scrambleLength Number of moves in the scramble being optimized
     */
    initSearchTables(scrambleLength) {
        const gripCount = this.evaluator.allGripKeys.length;
        // Each original move can have at most one rotation injected before it
        const maxLength = scrambleLength * 2;

        this.memo = new Float64Array(this.options.memoize ? (scrambleLength + 1) * gripCount * ORIENTATIONS.length : 0).fill(Infinity);
        this.baseAlphas = new Int8Array(maxLength);
        this.baseVariants = new Int32Array(maxLength * 4);
        this.pathVariants = new Int32Array(maxLength);
        this.pathAlphas = new Int8Array(maxLength);

        this.variants = [];
        this.variantIndexes = new Map();

        this.injectedRotations = [];
        /** @type {readonly [boolean | undefined, "z" | "x" | "y"][]} */
        const injectableAxes = [
            [this.options.injectZRotations, "z"],
            [this.options.injectXRotations, "x"],
            [this.options.injectYRotations, "y"],
        ];
        for (const [enabled, axis] of injectableAxes) {
            if (!enabled) continue;
            const alpha = ALPHA_INDEXES[axis];
            for (const mod of ["", "'", "2"]) {
                this.injectedRotations.push({
                    rotation: ROTATION_INDEXES[`${axis}${mod}`],
                    variant: this.getVariantIndex(0, mod === "'", mod === "2", false, true),
                    alpha,
                });
            }
        }

        this.canRotate = new Uint8Array(gripCount * ROTATION_COUNT);
        for (let grip = 0; grip < gripCount; grip++) {
            for (let rot = 0; rot < ROTATION_COUNT; rot++) {
                this.canRotate[grip * ROTATION_COUNT + rot] = Number(this.evaluator.getTransition(this.evaluator.allGripKeys[grip], ROTATION_KEYS[rot]) !== null);
            }
        }
    }

    /**
     * @param {number} sliceNum
     * @param {boolean} isPrime
     * @param {boolean} isDouble
     * @param {boolean} isInvertedSlice
     * @param {boolean} isRotation
     * @returns {number} Index in this.variants of the variant with these properties
     */
    getVariantIndex(sliceNum, isPrime, isDouble, isInvertedSlice, isRotation) {
        const key = (((sliceNum * 2 + Number(isPrime)) * 2 + Number(isDouble)) * 2 + Number(isInvertedSlice)) * 2 + Number(isRotation);
        let index = this.variantIndexes.get(key);
        if (index === undefined) {
            index = this.variants.length;
            this.variants.push({
                sliceNum, isPrime, isDouble, isInvertedSlice, isRotation,
                options: new Array(ALPHA_COUNT * this.evaluator.allGripKeys.length).fill(undefined),
            });
            this.variantIndexes.set(key, index);
        }
        return index;
    }

    /**
     * Gets the ways to execute a move from a grip: directly, and/or after a regrip.
     * @param {number} variantIndex
     * @param {number} alphaIndex
     * @param {number} gripIndex
     * @returns {StepOption[]}
     */
    getStepOptions(variantIndex, alphaIndex, gripIndex) {
        const variant = this.variants[variantIndex];
        const slot = alphaIndex * this.evaluator.allGripKeys.length + gripIndex;
        const cached = variant.options[slot];
        if (cached) return cached;

        const moved = new Move(ALPHAS[alphaIndex], variant.isPrime, variant.isDouble, variant.isRotation, variant.isInvertedSlice, false, variant.sliceNum);
        const grip = this.evaluator.allGripKeys[gripIndex];
        const steps = this.evaluator.getStepOptions(grip, moved, this.options.cubeSize, Boolean(this.options.searchRegrips), this.options.maxRegripBranches ?? 2);

        const options = steps.map(step => ({
            transition: step.transition,
            nextGrip: this.evaluator.getGripIndex(step.nextGrip),
            cost: step.cost,
            fingerMask: getFingerMask(step.transition.type),
        }));
        variant.options[slot] = options;
        return options;
    }

    /**
     * Pre-encodes the moves a partition search will consider replacing so the search itself only handles integers.
     * @param {Move[]} moves
     * @param {number} startIndex
     * @param {number} endIndex
     */
    prepareSearch(moves, startIndex, endIndex) {
        for (let i = startIndex; i < endIndex; i++) {
            const move = moves[i];
            const alpha = ALPHA_INDEXES[move.alpha];
            if (alpha === undefined || alpha >= FACE_COUNT) {
                throw new Error(`Search expects scramble of face moves, got ${move}`);
            }
            this.baseAlphas[i] = alpha;

            const { sliceNum, isPrime, isDouble, isInvertedSlice, isRotation } = move;
            const canWide = this.canWideReplace(move);
            this.baseVariants[i * 4]     = this.getVariantIndex(sliceNum, isPrime, isDouble, isInvertedSlice, isRotation);
            this.baseVariants[i * 4 + 1] = canWide ? this.getVariantIndex(sliceNum, isPrime, isDouble, true, isRotation) : -1;
            this.baseVariants[i * 4 + 2] = isDouble ? this.getVariantIndex(sliceNum, !isPrime, isDouble, isInvertedSlice, isRotation) : -1;
            this.baseVariants[i * 4 + 3] = isDouble && canWide ? this.getVariantIndex(sliceNum, !isPrime, isDouble, true, isRotation) : -1;
        }
    }

    /**
     * Builds the full scramble for a finished search: prefix moves, chosen moves, and transposed tail moves.
     * @param {SearchContext} ctx
     * @param {number} permutationIndex
     * @param {number} pathLength
     * @returns {Move[]}
     */
    buildScramble(ctx, permutationIndex, pathLength) {
        const chosen = [];
        for (let i = 0; i < pathLength; i++) {
            const { sliceNum, isPrime, isDouble, isInvertedSlice, isRotation } = this.variants[this.pathVariants[i]];
            const move = new Move(ALPHAS[this.pathAlphas[i]], isPrime, isDouble, isRotation, isInvertedSlice, false, sliceNum);
            move.transition = this.pathTransitions[i];
            chosen.push(move);
        }

        const tail = ScrambleOptimizer.copyScramble(ctx.moves.slice(ctx.endIndex));
        tail.forEach(move => move.transposeWith(PERMUTATIONS[permutationIndex]));

        return [...ScrambleOptimizer.copyScramble(ctx.moves.slice(0, ctx.startIndex)), ...chosen, ...tail];
    }

    /**
     * Depth-first search over the ways to execute the moves of a partition, pruning branches that can't beat the best found.
     * Cube rotations are tracked as indexes into the tables in rotations.js; the moves chosen so far are in the path arrays.
     * @param {SearchContext} ctx
     * @param {number} index Index in ctx.moves of the next move to execute
     * @param {number} gripIndex Current grip
     * @param {number} cost Cost so far
     * @param {number} orientationIndex Current orientation of the cube
     * @param {number} permutationIndex Net rotation applied so far to the moves from `index` onward
     * @param {number} pathLength Number of moves executed so far since the search began
     * @param {number} prevFingerMask 10-bit finger mask of the immediately preceding move
     */
    search(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, prevFingerMask) {
        const options = this.options;
        if (this.iterations >= options.maxIterations || this.isOverBound(ctx, cost)) return;
        if (index >= ctx.endIndex) {
            this.finishSearch(ctx, gripIndex, cost, orientationIndex, permutationIndex, pathLength);
            return;
        }
        if (options.memoize) {
            const logicalIndex = index - ctx.offset;
            const key = (logicalIndex * this.evaluator.allGripKeys.length + gripIndex) * ORIENTATIONS.length + orientationIndex;
            if (this.memo[key] + options.depth <= cost) return;
            this.memo[key] = cost;
        }

        this.iterations++;
        const alpha = PERMUTATION_FACE[permutationIndex * FACE_COUNT + this.baseAlphas[index]];
        const variants = this.baseVariants;

        // Normal branch
        this.branch(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, variants[index * 4], alpha, -1, prevFingerMask);

        // Injected rotations (when the option for their axis is enabled)
        for (let i = 0; i < this.injectedRotations.length; i++) {
            const injected = this.injectedRotations[i];
            if (this.canRotate[gripIndex * ROTATION_COUNT + injected.rotation]) {
                this.branchWithInjectedRotation(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, injected);
            }
        }

        // Wide variation (single-layer wide)
        const wideVariant = variants[index * 4 + 1];
        if (wideVariant >= 0) {
            this.branchWide(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, wideVariant, alpha, prevFingerMask);
        }

        // Prime variation for double moves (toggle R2 <-> R2') and prime + wide combination
        const primeVariant = variants[index * 4 + 2];
        if (primeVariant >= 0) {
            this.branch(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, primeVariant, alpha, -1, prevFingerMask);

            const primeWideVariant = variants[index * 4 + 3];
            if (primeWideVariant >= 0) {
                this.branchWide(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, primeWideVariant, alpha, prevFingerMask);
            }
        }
    }

    /**
     * Checks if a branch costs too much to tie or beat the best found, within the search depth.
     * @param {SearchContext} ctx
     * @param {number} cost
     * @returns {boolean}
     */
    isOverBound(ctx, cost) {
        const options = this.options;
        if (cost > ctx.minCost + options.depth) return true;
        const bestCost = this.candidates[0]?.cost ?? Infinity;
        return options.pruneStartingOrientations && cost > bestCost + options.depth;
    }

    /**
     * Continues the search from a wide version of the current move, which also rotates the cube.
     * @param {SearchContext} ctx
     * @param {number} index
     * @param {number} gripIndex
     * @param {number} cost
     * @param {number} orientationIndex
     * @param {number} permutationIndex
     * @param {number} pathLength
     * @param {number} variantIndex The wide variant of the current move
     * @param {number} alpha Alpha of the current move before it is made wide
     * @param {number} prevFingerMask 10-bit finger mask of the immediately preceding move
     */
    branchWide(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, variantIndex, alpha, prevFingerMask) {
        const wideAlpha = WIDE_OPPOSITE[alpha];
        const { isPrime, isDouble } = this.variants[variantIndex];
        const rotation = getWideRotation(wideAlpha, isPrime, isDouble);
        this.branch(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, variantIndex, wideAlpha, rotation, prevFingerMask);
    }

    /**
     * Continues the search from executing the current move as a given variant, then rotating the cube.
     * @param {SearchContext} ctx
     * @param {number} index
     * @param {number} gripIndex
     * @param {number} cost
     * @param {number} orientationIndex
     * @param {number} permutationIndex
     * @param {number} pathLength
     * @param {number} variantIndex The variant of the move to execute
     * @param {number} alpha Alpha of the move to execute
     * @param {number} rotation Rotation applied to the cube afterward, or -1 for none
     * @param {number} prevFingerMask 10-bit finger mask of the immediately preceding move
     */
    branch(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, variantIndex, alpha, rotation, prevFingerMask) {
        const newOrientation = rotation < 0 ? orientationIndex : ORIENTATION_AFTER[orientationIndex * ROTATION_COUNT + rotation];
        const newPermutation = rotation < 0 ? permutationIndex : PERMUTATION_AFTER[permutationIndex * ROTATION_COUNT + rotation];
        const repeatPenalty = this.evaluator.config.general.repeatPenalty ?? 0;

        const stepOptions = this.getStepOptions(variantIndex, alpha, gripIndex);
        for (let i = 0; i < stepOptions.length; i++) {
            const option = stepOptions[i];
            const repeatCost = !option.transition.regripPrompt && (prevFingerMask & option.fingerMask) !== 0 ? repeatPenalty : 0;
            const nextCost = cost + option.cost + repeatCost;
            // Same check search makes on entry; skipping the call here avoids overhead for pruned children
            if (this.isOverBound(ctx, nextCost)) continue;
            this.pathVariants[pathLength] = variantIndex;
            this.pathAlphas[pathLength] = alpha;
            this.pathTransitions[pathLength] = option.transition;
            this.search(ctx, index + 1, option.nextGrip, nextCost, newOrientation, newPermutation, pathLength + 1, option.fingerMask);
        }
    }

    /**
     * Continues the search from performing a rotation before the current move, then executing it in the new orientation.
     * @param {SearchContext} ctx
     * @param {number} index
     * @param {number} gripIndex
     * @param {number} cost
     * @param {number} orientationIndex
     * @param {number} permutationIndex
     * @param {number} pathLength
     * @param {InjectedRotation} injected
     */
    branchWithInjectedRotation(ctx, index, gripIndex, cost, orientationIndex, permutationIndex, pathLength, injected) {
        const { rotation, variant: rotationVariant, alpha: rotationAlpha } = injected;
        const newOrientation = ORIENTATION_AFTER[orientationIndex * ROTATION_COUNT + rotation];
        const newPermutation = PERMUTATION_AFTER[permutationIndex * ROTATION_COUNT + rotation];
        const moveVariant = this.baseVariants[index * 4];
        const primeVariant = this.baseVariants[index * 4 + 2];
        const rotatedAlpha = PERMUTATION_FACE[newPermutation * FACE_COUNT + this.baseAlphas[index]];

        const rotationOptions = this.getStepOptions(rotationVariant, rotationAlpha, gripIndex);
        for (let i = 0; i < rotationOptions.length; i++) {
            const rotationOption = rotationOptions[i];
            const nextCost = cost + rotationOption.cost;
            this.pathVariants[pathLength] = rotationVariant;
            this.pathAlphas[pathLength] = rotationAlpha;
            this.pathTransitions[pathLength] = rotationOption.transition;
            this.branch(ctx, index, rotationOption.nextGrip, nextCost, newOrientation, newPermutation, pathLength + 1, moveVariant, rotatedAlpha, -1, 0);
            if (primeVariant >= 0) {
                this.branch(ctx, index, rotationOption.nextGrip, nextCost, newOrientation, newPermutation, pathLength + 1, primeVariant, rotatedAlpha, -1, 0);
            }
        }
    }

    /**
     * Records a completed partition search if it ties or beats the best found.
     * @param {SearchContext} ctx
     * @param {number} gripIndex
     * @param {number} cost
     * @param {number} orientationIndex
     * @param {number} permutationIndex
     * @param {number} pathLength
     */
    finishSearch(ctx, gripIndex, cost, orientationIndex, permutationIndex, pathLength) {
        if (ctx.minResults.length === 0 || cost <= ctx.minResults[0].cost) {
            ScrambleOptimizer.addCandidate(ctx.minResults, {
                scramble: this.buildScramble(ctx, permutationIndex, pathLength),
                cost,
                startingRotation: { up: null, front: null },
                startingGrip: ctx.startGrip,
                finalOrientation: { ...ORIENTATIONS[orientationIndex] },
                partitionBoundaries: [],
                finalGrip: this.evaluator.allGripKeys[gripIndex],
            }, this.options.maxCapacity);
            ctx.minCost = ctx.minResults[0].cost;
        }
        this.recordCost(cost);
    }

    /**
     * Checks if wide replace can be applied to a move.
     * @param {Move} move
     * @returns {boolean}
     */
    canWideReplace(move) {
        return (this.options.wideReplace !== false) && move && (this.options.cubeSize !== 2 * (move.sliceNum || 1)) && !move.isInvertedSlice && !move.isMiddle && !move.isRotation;
    }

    /**
     * Runs sequential partition search for a given initial scramble, starting grip, and orientation.
     * @param {Move[]} scramble
     * @param {GripState} startGrip
     * @param {number} initialCost
     * @param {Orientation} orientation
     * @param {number} partitionLength
     */
    runPartitionSequence(scramble, startGrip, initialCost, orientation, partitionLength) {
        const scrambleLen = scramble.length;
        /** @type {ScrambleCandidate[]} */
        let currCandidates = [{
            scramble: ScrambleOptimizer.copyScramble(scramble),
            cost: initialCost,
            startingRotation: { up: null, front: null },
            startingGrip: startGrip,
            finalOrientation: { ...orientation },
            partitionBoundaries: [],
            finalGrip: startGrip,
        }];

        for (let logicalStart = 0; logicalStart < scrambleLen; logicalStart += partitionLength) {
            const logicalEnd = Math.min(logicalStart + partitionLength, scrambleLen);
            /** @type {ScrambleCandidate[]} */
            const nextCandidates = [];

            for (const cand of currCandidates) {
                const offset = cand.scramble.length - scrambleLen;
                const startIndex = logicalStart + offset;
                const endIndex = logicalEnd + offset;

                /** @type {SearchContext} */
                const ctx = {
                    moves: cand.scramble,
                    startIndex,
                    endIndex,
                    offset,
                    startGrip,
                    minCost: Infinity,
                    minResults: [],
                };

                const prevTrans = startIndex > 0 ? cand.scramble[startIndex - 1]?.transition : null;
                const initialFingerMask = prevTrans ? getFingerMask(prevTrans.type) : 0;

                this.prepareSearch(cand.scramble, startIndex, endIndex);
                this.search(ctx, startIndex, this.evaluator.getGripIndex(cand.finalGrip), cand.cost, getOrientationIndex(cand.finalOrientation), 0, 0, initialFingerMask);

                for (const res of ctx.minResults) {
                    // Tail moves after logicalEnd are untouched, so subtracting their count gives the partition boundary
                    const boundaryIndex = res.scramble.length - (scrambleLen - logicalEnd);
                    const partitionBoundaries = logicalEnd < scrambleLen
                        ? [...cand.partitionBoundaries, boundaryIndex]
                        : [...cand.partitionBoundaries];

                    ScrambleOptimizer.addCandidate(nextCandidates, {
                        ...res,
                        startingRotation: cand.startingRotation,
                        partitionBoundaries,
                    }, this.options.maxCapacity);
                }
            }

            if (nextCandidates.length === 0) return null;
            currCandidates = nextCandidates;
        }

        return currCandidates;
    }

    /**
     * Runs the partition search across cube orientations to find the lowest-cost scramble.
     * @param {ParseResult} parseResult The input parse result
     * @param {Partial<RunOptions>} [options] Options for execution
     */
    optimize(parseResult, options = {}) {
        if (!parseResult || !Array.isArray(parseResult.moves)) {
            throw new Error("ScrambleOptimizer.optimize requires a valid ParseResult object");
        }

        const rawScramble = parseResult.moves;
        this.originalFinalOrientation = getFinalOrientation(rawScramble);
        const preprocessedScramble = normalizeScramble(rawScramble);
        const cubeSize = options?.cubeSize || detectCubeSize(preprocessedScramble);

        this.options = { ...defaultRunOptions, ...options, cubeSize };
        this.candidates = [];
        this.distribution = new Map();
        this.orientationInfo = [];
        this.iterations = 0;
        this.initSearchTables(preprocessedScramble.length);

        const candidateGrips = this.evaluator.allGripKeys;
        const partitionLength = this.options.partitionLength && this.options.partitionLength > 0
            ? this.options.partitionLength
            : preprocessedScramble.length;

        for (const top_rot of Move.TOP_ROTATIONS) {
            for (const front_rot of Move.FRONT_ROTATIONS) {
                if (!this.options.pruneStartingOrientations && this.orientationInfo.length > 0) {
                    this.memo.fill(Infinity);
                }
                const rotatedScramble = ScrambleOptimizer.copyScramble(preprocessedScramble);
                /** @type {Orientation} */
                const newOrientation = { up: "U", front: "F" };

                for (const rot of [top_rot, front_rot]) {
                    if (!rot) continue;
                    rotatedScramble.forEach(move => move.transpose(rot));
                    Move.transposeOrientation(newOrientation, rot);
                }

                let bestGripCost = Infinity;
                let bestGripStartingGrip = candidateGrips[0];
                const prevIterations = this.iterations;

                for (const startGrip of candidateGrips) {
                    const initialCost = this.evaluator.config.grip[startGrip] || 0;
                    const results = this.runPartitionSequence(rotatedScramble, startGrip, initialCost, newOrientation, partitionLength);
                    if (!results) continue;

                    for (const res of results) {
                        if (res.cost < bestGripCost) {
                            bestGripCost = res.cost;
                            bestGripStartingGrip = startGrip;
                        }
                        res.startingRotation = { up: top_rot, front: front_rot };
                        ScrambleOptimizer.addCandidate(this.candidates, res, this.options.maxCapacity);
                    }
                }

                this.orientationInfo.push({
                    startingRotation: { up: top_rot, front: front_rot },
                    startingGrip: bestGripStartingGrip,
                    cost: bestGripCost,
                    iterations: this.iterations - prevIterations,
                    maxed: this.iterations >= this.options.maxIterations,
                });

                if (this.callback) this.callback();
                if (!this.options.searchStartingOrientations) return;
            }
        }
    }

    /**
     * @param {ScrambleCandidate} [candidate]
     * @param {FormatOptions} [formatOptions]
     * @returns {ScrambleBreakdownEntry[]}
     */
    analyzeCandidate(candidate = this.candidates[0], formatOptions = defaultFormatOptions) {
        if (!candidate || !candidate.scramble) return [];

        const boundaries = candidate.partitionBoundaries || [];
        /** @type {ScrambleBreakdownEntry[]} */
        const breakdown = [];

        if (candidate.startingGrip) {
            const startGripCost = this.evaluator.config.grip[candidate.startingGrip] ?? 0;
            breakdown.push({
                move: "(start)",
                transition: { next: candidate.startingGrip, type: "" },
                addedCost: startGripCost,
                costBreakdown: { grip: startGripCost },
                isPartitionBoundary: false,
            });
        }

        let prevFingerMask = 0;
        for (let i = 0; i < candidate.scramble.length; i++) {
            const move = candidate.scramble[i];
            const transition = move.transition;
            if (!transition) break;

            const costBreakdown = {};
            const addedCost = this.evaluator.computeCost(transition, move, this.options.cubeSize, transition.regripFrom, costBreakdown, prevFingerMask);
            prevFingerMask = getFingerMask(transition.type);

            breakdown.push({
                move: /** @type {MoveStr} */ (move.toString(formatOptions.wedgeNotation, this.options.cubeSize)),
                transition,
                addedCost,
                costBreakdown,
                isPartitionBoundary: i > 0 && boundaries.includes(i),
            });
        }

        return breakdown;
    }

    /**
     * @param {ScrambleCandidate} [candidate]
     * @param {FormatOptions} [options]
     * @returns {string}
     */
    formatCandidate(candidate = this.candidates[0], options = defaultFormatOptions) {
        if (!candidate || !candidate.scramble) return "";

        const formatGrip = (/** @type {GripState} */ g) => `[${g.replace(" ", "/")}]`;

        const { topColor, frontColor } = getOrientationColors(candidate.startingRotation, options.colorScheme);
        const orientationColorStr = topColor && frontColor
            ? (options.compactOrientationColors
                ? `${Array.from(topColor)[0]}/${Array.from(frontColor)[0]}`
                : `${topColor} U ${frontColor} F`)
            : "";
        const rotations = options.showOrientationColors
            ? (orientationColorStr ? [`[${orientationColorStr}]`] : [])
            : [candidate.startingRotation?.up, candidate.startingRotation?.front].filter(Boolean);

        const startGrip = options.showGrips && candidate.startingGrip ? [formatGrip(candidate.startingGrip)] : [];
        const boundaries = candidate.partitionBoundaries || [];

        const moves = [];
        for (let i = 0; i < candidate.scramble.length; i++) {
            if (options.showBoundaries && i > 0 && boundaries.includes(i)) moves.push("|");
            const move = candidate.scramble[i];
            const transition = move.transition;
            if (options.showGrips && transition?.regripPrompt) moves.push(formatGrip(transition.regripPrompt));
            moves.push(move.toString(options.wedgeNotation, this.options.cubeSize));
        }

        const restoringRot = options.reorient
            ? getRestoringRotation(candidate.finalOrientation, this.originalFinalOrientation)
            : null;
        const endRotations = restoringRot ? [restoringRot.up, restoringRot.front].filter(Boolean) : [];

        return [...rotations, ...startGrip, ...moves, ...endRotations].join(" ");
    }
}
