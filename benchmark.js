import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ScrambleOptimizer } from './shared/cube/optimizer.js';
import { ExecutionEvaluator } from './shared/cube/evaluator.js';
import { defaultCostConfiguration, defaultFingertricks, defaultRunOptions, strategyPresets } from './shared/defaults.js';
import { ScrambleParser } from './shared/cube/parser.js';
import { verifyCandidates } from './shared/cube/verifier.js';
/** @import { RunOptions } from './shared/cube/optimizer.js' */
/** @import { ParseResult } from './shared/cube/parser.js' */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sizeArg = process.argv[2];
const sizeMatch = sizeArg ? /^(\d+)(?:x\1)?$/i.exec(sizeArg) : null;
if (sizeArg && !sizeMatch) {
    console.error(`Invalid cube size argument "${sizeArg}". Expected a size like 3 or 4x4.`);
    process.exit(1);
}
const cubeSize = sizeMatch ? Number(sizeMatch[1]) : 3;
const sizeLabel = `${cubeSize}x${cubeSize}`;
const fileName = `scrambles_${sizeLabel}.txt`;
const scramblesPath = path.join(__dirname, 'data', fileName);
if (!fs.existsSync(scramblesPath)) {
    console.error(`Scramble file not found: data/${fileName}`);
    process.exit(1);
}
const rawScramblesText = fs.readFileSync(scramblesPath, 'utf8');

const scrambleLines = rawScramblesText
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0);

console.log(`Loaded ${scrambleLines.length} test scrambles from ${fileName}.\n`);
console.log(`Running optimization suite on ${scrambleLines.length} ${sizeLabel} scrambles...`);

let startTime = performance.now();
let totalCost = 0;
let totalIterations = 0;
let totalCandidates = 0;

/** @type {RunOptions} */
const options = {
    ...defaultRunOptions,
    ...strategyPresets.fast
};
console.log(options);

const execution = new ExecutionEvaluator(defaultCostConfiguration, defaultFingertricks);
/** @type {{ parseResult: ParseResult, optimizer: ScrambleOptimizer }[]} */
const runs = [];

for (let i = 0; i < scrambleLines.length; i++) {
    const line = scrambleLines[i];
    const parseResult = ScrambleParser.parse(line);
    const optimizer = new ScrambleOptimizer(execution);
    optimizer.optimize(parseResult, options);
    const topCandidate = optimizer.candidates[0];
    totalCost += topCandidate ? topCandidate.cost : 0;
    totalIterations += optimizer.iterations;
    totalCandidates += optimizer.candidates.length;
    runs.push({ parseResult, optimizer });
}

const endTime = performance.now();

let verifiedCount = 0;
for (const { parseResult, optimizer } of runs) {
    verifiedCount += verifyCandidates(parseResult, optimizer);
}

const totalMs = endTime - startTime;
const totalSeconds = totalMs / 1000;
const avgMs = totalMs / scrambleLines.length;
const avgCost = totalCost / scrambleLines.length;
const avgCandidates = totalCandidates / scrambleLines.length;
const avgIterations = totalIterations / scrambleLines.length;
const iterationsPerSec = totalSeconds > 0 ? (totalIterations / totalSeconds) : 0;

console.log(`\n=== SCRAMBLE OPTIMIZER TEST & BENCHMARK RESULTS ===`);
console.log({
    'Optimized ScrambleOptimizer': {
        'Total Scrambles': scrambleLines.length,
        'Total Time (ms)': totalMs.toFixed(2),
        'Avg Time per Scramble (ms)': avgMs.toFixed(2),
        'Avg Optimized Cost': avgCost.toFixed(2),
        'Avg Candidates / Scramble': avgCandidates.toFixed(2),
        'Total Iterations': totalIterations,
        'Avg Iterations / Scramble': Math.round(avgIterations),
        'Iterations / Second': Math.round(iterationsPerSec)
    }
});
console.log(`SUCCESS: All ${scrambleLines.length} test scrambles processed and ${verifiedCount} candidates verified equivalent!`);
