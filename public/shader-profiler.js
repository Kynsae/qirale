// Set the shader to profile. The matching .vert.glsl/.frag.glsl pair is loaded automatically.
const SHADER_FILE = "globe-geometry.frag.glsl";
const WINDOW_SECONDS = 5;

window.shaderProfilerReady = (async () => {
    if (!/^[\w-]+\.(vert|frag)\.glsl$/.test(SHADER_FILE)) {
        throw new Error(`Invalid shader filename: ${SHADER_FILE}`);
    }
    const basename = SHADER_FILE.replace(/\.(vert|frag)\.glsl$/, "");
    const sources = await Promise.all(
        ["vert", "frag"].map(async (stage) => {
            const response = await fetch(
                new URL(`shaders/${basename}.${stage}.glsl`, document.baseURI),
                { cache: "no-cache" }
            );
            if (!response.ok)
                throw new Error(
                    `Could not load ${basename}.${stage}.glsl: HTTP ${response.status}`
                );
            const source = (await response.text()).replace(/^\uFEFF/, "");
            if (!source.trimStart().startsWith("#version 300 es"))
                throw new Error(`Invalid GLSL in ${basename}.${stage}.glsl`);
            return source;
        })
    );

    const selectedSource = sources[SHADER_FILE.endsWith(".vert.glsl") ? 0 : 1];
    let hash = 0xcbf29ce484222325n;
    for (const byte of new TextEncoder().encode(selectedSource)) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    }
    const fingerprint = `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
    const baselineKey = `shader-profiler:${SHADER_FILE}`;
    const contexts = [];
    const instrumented = new WeakSet();
    let samples = [];
    const drawBuckets = new Map();
    let dropped = 0;
    let matched = false;
    let startedAt = 0;
    let lastMetrics = null;
    let baseline = null;
    let storageError = false;
    const getContext = HTMLCanvasElement.prototype.getContext;

    try {
        const saved = JSON.parse(localStorage.getItem(baselineKey) || "null");
        if (saved && Number.isFinite(saved.medianMs) && saved.medianMs > 0 && saved.environment)
            baseline = saved;
    } catch {
        storageError = true;
    }

    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
        <style>
            :host { position: fixed; right: 12px; bottom: 12px; z-index: 2147483000;
                width: min(320px, calc(100vw - 24px)); color: #f5f5f5;
                font: 12px/1.5 "JetBrains-Regular", monospace; }
            * { box-sizing: border-box; }
            details { background: #080808; border: 1px solid #626262; border-radius: 8px;
                max-height: calc(100vh - 24px); overflow: auto; }
            summary { cursor: pointer; padding: 10px 12px; font-weight: bold; }
            summary:focus-visible, button:focus-visible { outline: 2px solid #84c5ff; outline-offset: 2px; }
            .content { padding: 0 12px 12px; }
            .file { overflow-wrap: anywhere; color: #d3d3d3; margin: 0 0 8px; }
            .status { margin: 0 0 8px; color: #d3d3d3; }
            dl { display: grid; grid-template-columns: 1fr auto; gap: 3px 12px; margin: 0; }
            dt, dd { margin: 0; } dd { text-align: right; font-variant-numeric: tabular-nums; }
            .baseline { margin: 8px 0; overflow-wrap: anywhere; }
            .actions { display: flex; gap: 8px; }
            button { min-height: 32px; padding: 4px 8px; font: inherit; color: #f5f5f5;
                background: #252525; border: 1px solid #767676; border-radius: 4px; cursor: pointer; }
            button:disabled { opacity: .55; cursor: default; }
        </style>
        <details open>
            <summary>Shader profiler</summary>
            <div class="content" role="region" aria-label="Shader profiling metrics">
                <p class="file"></p>
                <p class="status" role="status"></p>
                <dl>
                    <dt>GPU median / draw</dt><dd class="median">—</dd>
                    <dt>GPU p95 / draw</dt><dd class="p95">—</dd>
                    <dt>Sampled GPU ms / sec</dt><dd class="gpu-rate">—</dd>
                    <dt>Draws / sec</dt><dd class="draw-rate">—</dd>
                    <dt>Samples (5 sec)</dt><dd class="samples">0</dd>
                    <dt>Dropped samples (total)</dt><dd class="dropped">0</dd>
                </dl>
                <p class="baseline"></p>
                <div class="actions"><button type="button" class="save">Set baseline</button><button type="button" class="clear">Clear baseline</button></div>
            </div>
        </details>`;
    const elements = Object.fromEntries(
        [
            "file",
            "status",
            "median",
            "p95",
            "gpu-rate",
            "draw-rate",
            "samples",
            "dropped",
            "baseline",
            "save",
            "clear"
        ].map((name) => [name, shadow.querySelector(`.${name}`)])
    );
    elements.file.textContent = SHADER_FILE;
    if (document.body) document.body.appendChild(host);
    else
        document.addEventListener("DOMContentLoaded", () => document.body.appendChild(host), {
            once: true
        });

    function environment() {
        const active = contexts.find((context) => context.matched);
        if (!active) return null;
        const { gl } = active;
        const debug = gl.getExtension("WEBGL_debug_renderer_info");
        return {
            renderer: debug
                ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
                : gl.getParameter(gl.RENDERER),
            userAgent: navigator.userAgent,
            width: gl.drawingBufferWidth,
            height: gl.drawingBufferHeight,
            pixelRatio: window.devicePixelRatio
        };
    }

    function discard(context) {
        dropped += context.pending.length;
        for (const item of context.pending) context.gl.deleteQuery(item.query);
        context.pending = [];
    }

    function poll() {
        const now = performance.now();
        const cutoff = now - WINDOW_SECONDS * 1000;
        samples = samples.filter((sample) => sample.time >= cutoff);
        for (const context of contexts) {
            const { gl, ext } = context;
            if (!ext || !context.pending.length) continue;
            if (gl.isContextLost() || gl.getParameter(ext.GPU_DISJOINT_EXT)) {
                discard(context);
                continue;
            }
            context.pending = context.pending.filter((item) => {
                if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)) return true;
                const ms = gl.getQueryParameter(item.query, gl.QUERY_RESULT) / 1e6;
                gl.deleteQuery(item.query);
                if (item.time < cutoff || samples.length >= 8192) dropped++;
                else samples.push({ time: item.time, ms });
                return false;
            });
        }
    }

    function update() {
        poll();
        const now = performance.now();
        const currentSecond = Math.floor(now / 1000);
        for (const second of drawBuckets.keys())
            if (second <= currentSecond - WINDOW_SECONDS) drawBuckets.delete(second);
        const draws = Array.from(drawBuckets.values()).reduce((sum, count) => sum + count, 0);
        const elapsed = matched
            ? Math.max(1, Math.min(WINDOW_SECONDS, (now - startedAt) / 1000))
            : WINDOW_SECONDS;
        const values = samples.map((sample) => sample.ms).sort((a, b) => a - b);
        const median = values.length
            ? (values[Math.floor((values.length - 1) / 2)] +
                  values[Math.floor(values.length / 2)]) /
              2
            : null;
        const p95 = values.length ? values[Math.ceil(values.length * 0.95) - 1] : null;
        const gpuRate = values.length ? values.reduce((sum, ms) => sum + ms, 0) / elapsed : null;
        const active = contexts.filter((context) => context.matched);
        const hasTimer = active.some((context) => context.ext && !context.gl.isContextLost());
        const status = !matched
            ? "Waiting for shader program"
            : !hasTimer
              ? "GPU timing unavailable or context lost"
              : !draws
                ? "No draws in the last 5 seconds"
                : !values.length
                  ? "Waiting for GPU samples"
                  : "Live · last 5 seconds";
        if (elements.status.textContent !== status) elements.status.textContent = status;
        const format = (value, unit) => (value === null ? "—" : `${value.toFixed(3)} ${unit}`);
        elements.median.textContent = format(median, "ms");
        elements.p95.textContent = format(p95, "ms");
        elements["gpu-rate"].textContent = format(gpuRate, "ms/s");
        elements["draw-rate"].textContent = matched ? (draws / elapsed).toFixed(1) : "—";
        elements.samples.textContent = String(values.length);
        elements.dropped.textContent = String(dropped);
        lastMetrics =
            median === null
                ? null
                : { medianMs: median, p95Ms: p95, environment: environment(), fingerprint };
        elements.save.disabled = !lastMetrics || median <= 0;
        elements.clear.disabled = !baseline;
        if (storageError) elements.baseline.textContent = "Baseline storage unavailable.";
        else if (!baseline)
            elements.baseline.textContent = "Set a baseline to compare after an edit.";
        else if (!lastMetrics)
            elements.baseline.textContent = "Baseline saved; waiting for samples.";
        else if (JSON.stringify(baseline.environment) !== JSON.stringify(lastMetrics.environment))
            elements.baseline.textContent = "Baseline: GPU, browser, or viewport differs.";
        else {
            const delta = ((median - baseline.medianMs) / baseline.medianMs) * 100;
            const changed = baseline.fingerprint !== fingerprint ? " · source changed" : "";
            elements.baseline.textContent = `Median vs baseline: ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%${changed}`;
        }
    }

    elements.save.addEventListener("click", () => {
        if (!lastMetrics || lastMetrics.medianMs <= 0) return;
        try {
            localStorage.setItem(baselineKey, JSON.stringify(lastMetrics));
            baseline = lastMetrics;
            storageError = false;
        } catch {
            storageError = true;
        }
        update();
    });
    elements.clear.addEventListener("click", () => {
        try {
            localStorage.removeItem(baselineKey);
            baseline = null;
            storageError = false;
        } catch {
            storageError = true;
        }
        update();
    });

    function instrument(gl) {
        if (instrumented.has(gl)) return;
        instrumented.add(gl);
        const context = { gl, ext: null, pending: [], current: null, matched: false };
        const shaderSources = new WeakMap();
        const programSources = new WeakMap();
        const matchedPrograms = new WeakSet();
        function wrap(name, makeWrapper) {
            gl[name] = makeWrapper(gl[name]);
        }
        wrap(
            "shaderSource",
            (original) =>
                function (shader, source) {
                    shaderSources.set(shader, source);
                    return original.call(this, shader, source);
                }
        );
        wrap(
            "attachShader",
            (original) =>
                function (program, shader) {
                    const result = original.call(this, program, shader);
                    const attached = programSources.get(program) ?? [];
                    attached.push(shaderSources.get(shader));
                    programSources.set(program, attached);
                    return result;
                }
        );
        wrap(
            "linkProgram",
            (original) =>
                function (program) {
                    const result = original.call(this, program);
                    const attached = programSources.get(program) ?? [];
                    if (
                        sources.every((source) => attached.includes(source)) &&
                        gl.getProgramParameter(program, gl.LINK_STATUS)
                    ) {
                        matchedPrograms.add(program);
                        if (!context.matched) {
                            context.matched = true;
                            contexts.push(context);
                        }
                        context.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
                        if (!matched) {
                            matched = true;
                            startedAt = performance.now();
                        }
                        update();
                    }
                    return result;
                }
        );
        wrap(
            "useProgram",
            (original) =>
                function (program) {
                    const result = original.call(this, program);
                    context.current = program;
                    return result;
                }
        );
        for (const name of [
            "drawArrays",
            "drawElements",
            "drawArraysInstanced",
            "drawElementsInstanced"
        ]) {
            wrap(
                name,
                (original) =>
                    function (...args) {
                        if (!context.current || !matchedPrograms.has(context.current))
                            return original.apply(this, args);
                        const time = performance.now();
                        const second = Math.floor(time / 1000);
                        drawBuckets.set(second, (drawBuckets.get(second) ?? 0) + 1);
                        const { ext } = context;
                        if (
                            !ext ||
                            gl.isContextLost() ||
                            context.pending.length >= 128 ||
                            gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)
                        ) {
                            dropped++;
                            return original.apply(this, args);
                        }
                        const query = gl.createQuery();
                        if (!query) {
                            dropped++;
                            return original.apply(this, args);
                        }
                        gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
                        try {
                            return original.apply(this, args);
                        } finally {
                            gl.endQuery(ext.TIME_ELAPSED_EXT);
                            context.pending.push({ query, time });
                        }
                    }
            );
        }
    }

    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        const result = getContext.call(this, type, ...args);
        if (type === "webgl2" && result) instrument(result);
        return result;
    };
    update();
    setInterval(update, 1000);
})().catch((error) => console.error("Shader profiler could not start:", error));
