import { bootstrapApplication } from "@angular/platform-browser";
import { appConfig } from "./app/app.config";
import { App } from "./app/app";

function bootstrap(): void {
    bootstrapApplication(App, appConfig).catch((err) => console.error(err));
}

const profiler = document.createElement("script");
profiler.src = new URL("shader-profiler.js", document.baseURI).href;
profiler.onload = () => {
    const ready = (window as typeof window & { shaderProfilerReady?: Promise<void> })
        .shaderProfilerReady;
    void (ready ?? Promise.resolve()).then(bootstrap, bootstrap);
};
profiler.onerror = () => {
    console.error("Could not load the shader profiler.");
    bootstrap();
};
document.head.appendChild(profiler);
