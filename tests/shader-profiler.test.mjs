import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const script = await readFile(new URL("../public/shader-profiler.js", import.meta.url), "utf8");
const vertex = await readFile(
    new URL("../public/shaders/globe-geometry.vert.glsl", import.meta.url),
    "utf8"
);
const fragment = await readFile(
    new URL("../public/shaders/globe-geometry.frag.glsl", import.meta.url),
    "utf8"
);

async function setup({
    supported = true,
    disjoint = false,
    timeMs = 2,
    width = 800,
    store = new Map()
} = {}) {
    const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
    const gl = {
        LINK_STATUS: 3,
        CURRENT_QUERY: 4,
        QUERY_RESULT_AVAILABLE: 5,
        QUERY_RESULT: 6,
        RENDERER: 7,
        drawingBufferWidth: width,
        drawingBufferHeight: 600,
        draws: 0,
        deleted: 0,
        active: null,
        getExtension: (name) =>
            name === "EXT_disjoint_timer_query_webgl2" && supported ? ext : null,
        getParameter: (name) => (name === ext.GPU_DISJOINT_EXT ? disjoint : "mock GPU"),
        getProgramParameter: () => true,
        isContextLost: () => false,
        shaderSource() {},
        attachShader() {},
        linkProgram() {},
        useProgram() {},
        getQuery() {
            return this.active;
        },
        createQuery: () => ({}),
        beginQuery(_target, query) {
            this.active = query;
        },
        endQuery() {
            this.active = null;
        },
        getQueryParameter(_query, name) {
            return name === this.QUERY_RESULT_AVAILABLE ? true : timeMs * 1e6;
        },
        deleteQuery() {
            this.deleted++;
        },
        drawArrays() {
            this.draws++;
        },
        drawElements() {
            this.draws++;
        },
        drawArraysInstanced() {
            this.draws++;
        },
        drawElementsInstanced() {
            this.draws++;
        }
    };
    class Canvas {
        getContext(type) {
            return type === "webgl2" ? gl : null;
        }
    }
    const elements = new Map();
    const shadow = {
        querySelector(selector) {
            if (!elements.has(selector))
                elements.set(selector, {
                    textContent: "",
                    disabled: false,
                    handlers: {},
                    addEventListener(name, fn) {
                        this.handlers[name] = fn;
                    }
                });
            return elements.get(selector);
        }
    };
    const host = { attachShadow: () => shadow };
    let now = 10000;
    let update;
    const sandbox = {
        HTMLCanvasElement: Canvas,
        TextEncoder,
        URL,
        BigInt,
        performance: { now: () => now },
        document: {
            baseURI: "http://localhost/",
            createElement: () => host,
            body: { appendChild() {} }
        },
        navigator: { userAgent: "test browser" },
        devicePixelRatio: 1,
        localStorage: {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: (key) => store.delete(key)
        },
        fetch: async (url) => ({
            ok: true,
            text: async () => (url.pathname.endsWith(".vert.glsl") ? vertex : fragment)
        }),
        setInterval: (fn) => {
            update = fn;
            return 1;
        },
        console
    };
    sandbox.window = sandbox;
    runInNewContext(script, sandbox);
    await sandbox.shaderProfilerReady;
    new Canvas().getContext("webgl2");
    function link(v = vertex, f = fragment) {
        const program = {},
            vs = {},
            fs = {};
        gl.shaderSource(vs, v);
        gl.shaderSource(fs, f);
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        return program;
    }
    const text = (selector) => elements.get(`.${selector}`).textContent;
    const advance = (ms = 1000) => {
        now += ms;
        update();
    };
    const click = (selector) => elements.get(`.${selector}`).handlers.click();
    return { gl, link, text, advance, click };
}

test("updates live metrics only for draws using the selected shader pair", async () => {
    const { gl, link, text, advance } = await setup();
    const other = link("different vertex", fragment);
    gl.useProgram(other);
    gl.drawArrays();
    assert.equal(text("status"), "Waiting for shader program");
    const selected = link();
    gl.useProgram(selected);
    gl.drawArrays();
    gl.drawElements();
    advance();
    assert.equal(gl.draws, 3);
    assert.equal(text("median"), "2.000 ms");
    assert.equal(text("p95"), "2.000 ms");
    assert.equal(text("draw-rate"), "2.0");
    assert.equal(text("samples"), "2");
    assert.equal(gl.deleted, 2);
    advance(6000);
    assert.equal(text("median"), "—");
    assert.match(text("status"), /No draws/);
});

test("saves a baseline across reloads and flags incompatible viewports", async () => {
    const store = new Map();
    const first = await setup({ store });
    first.gl.useProgram(first.link());
    first.gl.drawArrays();
    first.advance();
    first.click("save");
    assert.match(first.text("baseline"), /\+0\.0%/);
    const next = await setup({ store, timeMs: 3 });
    next.gl.useProgram(next.link());
    next.gl.drawArrays();
    next.advance();
    assert.match(next.text("baseline"), /\+50\.0%/);
    const resized = await setup({ store, timeMs: 3, width: 400 });
    resized.gl.useProgram(resized.link());
    resized.gl.drawArrays();
    resized.advance();
    assert.match(resized.text("baseline"), /viewport differs/);
    next.click("clear");
    assert.equal(store.size, 0);
});

test("reports unavailable timers and discarded disjoint samples", async () => {
    const unsupported = await setup({ supported: false });
    unsupported.gl.useProgram(unsupported.link());
    unsupported.gl.drawArrays();
    unsupported.advance();
    assert.match(unsupported.text("status"), /GPU timing unavailable/);
    assert.equal(unsupported.text("dropped"), "1");
    const disjoint = await setup({ disjoint: true });
    disjoint.gl.useProgram(disjoint.link());
    disjoint.gl.drawArrays();
    disjoint.advance();
    assert.equal(disjoint.text("samples"), "0");
    assert.equal(disjoint.text("dropped"), "1");
});
