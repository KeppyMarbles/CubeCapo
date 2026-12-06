import { Move, ALPHAS, ALPHA_INDEXES } from "./move.js";
import { defaultParseOptions } from "../defaults.js";

/** @typedef {'wca' | 'sign' | null} NotationMode */

/**
 * @typedef {Object} ParseOptions
 * @property {NotationMode} notation Notation mode convention to use (null for auto-detect)
 * @property {number} maxNestingDepth Maximum allowed nesting depth for commutators/conjugates/groups
 */

/**
 * @typedef {Object} ParseResult
 * @property {Move[]} moves Fully expanded, flat Move array
 * @property {NotationMode} resolvedNotation The resolved notation mode that was used ('wca' | 'sign')
 */

/**
 * Token types for scramble parsing
 * @typedef {'MOVE' | 'LBRACKET' | 'RBRACKET' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'COLON' | 'NUMBER' | 'PRIME' | 'EOF'} TokenType
 */

/**
 * @typedef {Object} Token
 * @property {TokenType} type
 * @property {string} value
 * @property {number} index
 */

/** @type {Readonly<Record<string, TokenType>>} */
const STRUCTURAL_TOKENS = Object.freeze({
    "[": "LBRACKET", "]": "RBRACKET",
    "(": "LPAREN",   ")": "RPAREN",
    ",": "COMMA",    ":": "COLON",
});

/** @type {ReadonlySet<TokenType>} */
const SEQUENCE_STOP_TOKENS = new Set(["EOF", "RBRACKET", "RPAREN", "COMMA", "COLON"]);

/** @type {ReadonlySet<string>} */
const FACE_SET = new Set(Move.MOVE_LIST);
/** @type {ReadonlySet<string>} */
const MIDDLE_SET = new Set(Move.MIDDLE_MOVE_LIST);
/** @type {ReadonlySet<string>} */
const ROTATION_SET = new Set(Move.ROTATION_LIST);

const MOVE_PATTERN = "(\\d*)([RLUDFBrludfbMESxyz])(w)?(2)?(')?";
const MOVE_REGEX = new RegExp(`^${MOVE_PATTERN}$`);
const MOVE_STICKY = new RegExp(MOVE_PATTERN, "y");
const NUMBER_STICKY = /\d+/y;

/** @param {Token | undefined} token */
const isGroupEnd = (token) => token?.type === "RBRACKET" || token?.type === "RPAREN";

export class ScrambleParser {
    /**
     * Parses a raw scramble string (supporting commutators, conjugates, groups, and SiGN/WCA notation).
     * @param {string} input Raw scramble input string
     * @param {Partial<ParseOptions>} [options] Parsing configuration options
     * @returns {ParseResult}
     */
    static parse(input, options = {}) {
        if (typeof input !== "string") {
            throw new SyntaxError("Scramble input must be a string");
        }

        const opts = { ...defaultParseOptions, ...options };
        const rawTokens = ScrambleParser.tokenize(input);
        const resolvedNotation = opts.notation ?? ScrambleParser.detectNotation(rawTokens);
        const parser = new ScrambleParser(rawTokens, resolvedNotation, opts.maxNestingDepth);

        return { moves: parser.parseScramble(), resolvedNotation };
    }

    /**
     * Tokenizes raw input string into a token array.
     * @param {string} input
     * @returns {Token[]}
     */
    static tokenize(input) {
        /** @type {Token[]} */
        const tokens = [];
        let i = 0;

        while (i < input.length) {
            const char = input[i];
            if (/\s/.test(char)) {
                i++;
                continue;
            }

            const structural = STRUCTURAL_TOKENS[char];
            if (structural) {
                tokens.push({ type: structural, value: char, index: i++ });
                continue;
            }

            // Post-group modifiers: digits or prime immediately following ], ), or a group repeat count
            const prev = tokens[tokens.length - 1];
            const isAfterGroup = isGroupEnd(prev) || (prev?.type === "NUMBER" && isGroupEnd(tokens[tokens.length - 2]));
            if (isAfterGroup) {
                if (prev.type !== "NUMBER") {
                    NUMBER_STICKY.lastIndex = i;
                    const numMatch = NUMBER_STICKY.exec(input);
                    if (numMatch) {
                        tokens.push({ type: "NUMBER", value: numMatch[0], index: i });
                        i = NUMBER_STICKY.lastIndex;
                        continue;
                    }
                }
                if (char === "'") {
                    tokens.push({ type: "PRIME", value: "'", index: i++ });
                    continue;
                }
            }

            MOVE_STICKY.lastIndex = i;
            const moveMatch = MOVE_STICKY.exec(input);
            if (moveMatch) {
                tokens.push({ type: "MOVE", value: moveMatch[0], index: i });
                i = MOVE_STICKY.lastIndex;
                continue;
            }

            throw new SyntaxError(`Unexpected character '${char}' at index ${i}`);
        }

        tokens.push({ type: "EOF", value: "", index: input.length });
        return tokens;
    }

    /**
     * Auto-detects notation convention (WCA vs SiGN) from tokens.
     * @param {Token[]} tokens
     * @returns {NotationMode}
     */
    static detectNotation(tokens) {
        let hasW = false;
        let hasLowercase = false;
        let moveCount = 0;

        for (const token of tokens) {
            if (token.type !== "MOVE") continue;
            moveCount++;
            if (token.value.includes("w")) hasW = true;
            if (/[rludfb]/.test(token.value)) hasLowercase = true;
        }

        return !hasW && hasLowercase && moveCount > 30 ? "sign" : "wca";
    }

    /**
     * Inverts a sequence of moves (reverses order and inverts each move).
     * @param {Move[]} moves
     * @returns {Move[]}
     */
    static invertMoves(moves) {
        return moves.slice().reverse().map(m => m.clone().invert());
    }

    /**
     * Repeats and optionally inverts a group move sequence.
     * @param {Move[]} moves
     * @param {number} count
     * @param {boolean} isPrime
     * @returns {Move[]}
     */
    static applyGroupModifiers(moves, count, isPrime) {
        /** @type {Move[]} */
        const repeated = [];
        for (let c = 0; c < count; c++) {
            for (const m of moves) repeated.push(m.clone());
        }
        return isPrime ? ScrambleParser.invertMoves(repeated) : repeated;
    }

    /**
     * @param {Token[]} tokens
     * @param {NotationMode} notation
     * @param {number} maxDepth
     */
    constructor(tokens, notation, maxDepth) {
        this.tokens = tokens;
        this.notation = notation;
        this.maxDepth = maxDepth;
        this.pos = 0;
        this.currentDepth = 0;
    }

    peek() {
        return this.tokens[this.pos];
    }

    /**
     * Consumes current token and advances position.
     * @param {TokenType} [expectedType]
     * @returns {Token}
     */
    consume(expectedType) {
        const token = this.peek();
        if (expectedType && token.type !== expectedType) {
            throw new SyntaxError(
                `Expected token '${expectedType}' but got '${token.type}' (${token.value || "EOF"}) at index ${token.index}`
            );
        }
        this.pos++;
        return token;
    }

    /**
     * Runs a nested parser rule while enforcing maxNestingDepth.
     * @template T
     * @param {() => T} fn
     * @returns {T}
     */
    withDepth(fn) {
        if (this.currentDepth >= this.maxDepth) {
            throw new SyntaxError(`Maximum nesting depth of ${this.maxDepth} exceeded`);
        }
        this.currentDepth++;
        try {
            return fn();
        } finally {
            this.currentDepth--;
        }
    }

    parseScramble() {
        const moves = this.parseSequence();
        const next = this.peek();
        if (next.type !== "EOF") {
            throw new SyntaxError(`Unexpected token '${next.value}' at index ${next.index}`);
        }
        return moves;
    }

    parseSequence() {
        /** @type {Move[]} */
        const moves = [];

        while (!SEQUENCE_STOP_TOKENS.has(this.peek().type)) {
            const token = this.peek();
            if (token.type === "MOVE") {
                const moveToken = this.consume("MOVE");
                moves.push(this.createMoveFromToken(moveToken.value, moveToken.index));
            } else if (token.type === "LBRACKET") {
                moves.push(...this.parseCommutator());
            } else if (token.type === "LPAREN") {
                moves.push(...this.parseGroup());
            } else {
                throw new SyntaxError(`Unexpected token '${token.value}' at index ${token.index}`);
            }
        }

        return moves;
    }

    /**
     * Converts a single move string token to a Move object based on the active notation mode.
     * @param {string} str
     * @param {number} index
     * @returns {Move}
     */
    createMoveFromToken(str, index) {
        const match = MOVE_REGEX.exec(str);
        if (!match) {
            throw new SyntaxError(`Invalid move string '${str}' at index ${index}`);
        }

        const [, slicePrefix, letter, wModifier, doubleTurn, primeTurn] = match;
        const isLowercase = /[rludfb]/.test(letter);
        const alphaIdx = ALPHA_INDEXES[isLowercase ? letter.toUpperCase() : letter];
        const alpha = ALPHAS[alphaIdx];
        if (!alpha) {
            throw new SyntaxError(`Unknown move character '${letter}' at index ${index}`);
        }

        const isFace = FACE_SET.has(alpha);
        const isMiddle = MIDDLE_SET.has(alpha);
        const isRotation = ROTATION_SET.has(alpha);

        let sliceNum = slicePrefix ? parseInt(slicePrefix, 10) : 0;
        let isInvertedSlice = false;

        if (isFace) {
            if (isLowercase && this.notation === "sign") {
                // SiGN: lowercase face move means 2 slices (Rw) or slicePrefix slices (3r -> 3Rw)
                sliceNum = sliceNum || 2;
            } else {
                // WCA: lowercase face move is size-relative (inverted slice); uppercase is standard/wide
                isInvertedSlice = isLowercase;
                sliceNum = sliceNum || (wModifier ? 2 : 1);
            }
        } else if (isMiddle) {
            sliceNum = 1;
        }

        return new Move(alpha, Boolean(primeTurn), Boolean(doubleTurn), isRotation, isInvertedSlice, isMiddle, sliceNum);
    }

    parseCommutator() {
        return this.withDepth(() => {
            this.consume("LBRACKET");
            const aSequence = this.parseSequence();

            const sep = this.peek();
            if (sep.type !== "COMMA" && sep.type !== "COLON") {
                throw new SyntaxError(`Expected ',' or ':' inside commutator/conjugate at index ${sep.index}`);
            }
            this.consume();

            const bSequence = this.parseSequence();
            this.consume("RBRACKET");
            const { count, isPrime } = this.parseModifiers();

            // [A, B] -> A B A' B' ; [A: B] -> A B A'
            const expanded = [
                ...aSequence,
                ...bSequence,
                ...ScrambleParser.invertMoves(aSequence),
                ...(sep.type === "COMMA" ? ScrambleParser.invertMoves(bSequence) : []),
            ];
            return ScrambleParser.applyGroupModifiers(expanded, count, isPrime);
        });
    }

    parseGroup() {
        return this.withDepth(() => {
            this.consume("LPAREN");
            const innerSequence = this.parseSequence();
            this.consume("RPAREN");
            const { count, isPrime } = this.parseModifiers();
            return ScrambleParser.applyGroupModifiers(innerSequence, count, isPrime);
        });
    }

    parseModifiers() {
        let count = 1;
        let isPrime = false;
        if (this.peek().type === "NUMBER") {
            count = parseInt(this.consume("NUMBER").value, 10);
        }
        if (this.peek().type === "PRIME") {
            this.consume("PRIME");
            isPrime = true;
        }
        return { count, isPrime };
    }
}
