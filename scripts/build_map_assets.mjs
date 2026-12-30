import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const temporaryDirectory = await mkdtemp(join(tmpdir(), "qirale-map-assets-"));
const outputFile = join(temporaryDirectory, "generate-map-assets.mjs");

try {
    await build({
        entryPoints: [join(root, "scripts/generate_map_assets.ts")],
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node24",
        outfile: outputFile
    });
    await import(pathToFileURL(outputFile).href);
} finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
}
