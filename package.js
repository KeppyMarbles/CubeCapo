import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INCLUDE = [
    "manifest.json",
    "index.html",
    "styles.css",
    "main.js",
    "assets",
    "extension",
    "shared",
];

const root = import.meta.dirname;
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const distDir = join(root, "dist");
const outZip = join(distDir, `cubecapo-v${manifest.version}.zip`);
const stageDir = mkdtempSync(join(tmpdir(), "cubecapo-"));

try {
    for (const entry of INCLUDE) {
        cpSync(join(root, entry), join(stageDir, entry), { recursive: true });
    }

    mkdirSync(distDir, { recursive: true });
    rmSync(outZip, { force: true });

    if (process.platform === "win32") {
        const src = join(stageDir, "*").replace(/'/g, "''");
        const dst = outZip.replace(/'/g, "''");
        execFileSync(
            "powershell",
            ["-NoProfile", "-Command", `Compress-Archive -Path '${src}' -DestinationPath '${dst}' -Force`],
            { stdio: "inherit" }
        );
    } else {
        execFileSync("zip", ["-r", outZip, "."], { cwd: stageDir, stdio: "inherit" });
    }

    const sizeKB = (statSync(outZip).size / 1024).toFixed(1);
    console.log(`Packaged ${outZip} (${sizeKB} KB)`);
} finally {
    rmSync(stageDir, { recursive: true, force: true });
}
