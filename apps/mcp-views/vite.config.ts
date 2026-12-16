/**
 * Builds ONE view (named by the VIEW environment variable) into a single
 * self-contained HTML file: scripts and styles inlined, because a host renders
 * the view in a sandbox that may load nothing else. build.ts runs this once
 * per view.
 */
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

/** A file of Preact's own source, which its package exports don't expose. */
const preactSource = (file: string) =>
    fileURLToPath(new URL(`./node_modules/preact/${file}`, import.meta.url));

const view = process.env.VIEW;
if (!view) throw new Error("Set VIEW to the view to build, e.g. VIEW=type-chart");

export default defineConfig({
    root: `src/views/${view}`,
    plugins: [preact(), viteSingleFile()],
    resolve: {
        // Preact's published files are minified; it also ships its source.
        // Every Preact entry must come from the source, or the two builds'
        // internal property names won't match.
        alias: [
            { find: /^preact$/, replacement: preactSource("src/index.js") },
            { find: /^preact\/hooks$/, replacement: preactSource("hooks/src/index.js") },
            { find: /^preact\/jsx-runtime$/, replacement: preactSource("jsx-runtime/src/index.js") },
        ],
    },
    build: {
        outDir: `../../../dist/${view}`,
        emptyOutDir: true,
        // Readable output: directory reviewers read each view's HTML, and
        // minified code reads as scrambled. Unminified, a view is still small
        // (build.ts enforces the budget), since the host bridge is our own.
        minify: false,
        cssMinify: false,
        // The view is one inlined file; the preload polyfill only adds a fetch().
        modulePreload: { polyfill: false },
        reportCompressedSize: false,
    },
});
