declare module "node:fs" {
    /**
     * Reads file sync.
     */
    export function readFileSync(path: URL | string, encoding: "utf8"): string;
}
