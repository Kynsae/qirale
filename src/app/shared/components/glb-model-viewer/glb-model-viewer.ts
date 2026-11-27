import {
    AfterViewInit,
    Component,
    ElementRef,
    OnChanges,
    OnDestroy,
    input,
    signal,
    viewChild
} from "@angular/core";
import {
    DEFAULT_LINE_ART_OPTIONS,
    MAX_CREASE_THRESHOLD_DEGREES,
    MIN_CREASE_THRESHOLD_DEGREES
} from "@satview/line-art";
import { GlbLoader } from "@satview/glb-loader";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";
import { OrbitCamera } from "./rendering/orbit-camera";
import { OrbitControls } from "./rendering/orbit-controls";
import { WebGLModelRenderer } from "./rendering/webgl-model-renderer";

@Component({
    selector: "app-glb-model-viewer",
    styleUrl: "./glb-model-viewer.scss",
    templateUrl: "./glb-model-viewer.html"
})
export class GlbModelViewer implements AfterViewInit, OnChanges, OnDestroy {
    readonly src = input.required<string>();

    protected readonly loading = signal(true);
    protected readonly error = signal("");
    protected readonly creaseThresholdDegrees = signal(
        DEFAULT_LINE_ART_OPTIONS.creaseThresholdDegrees
    );
    protected readonly minCreaseThresholdDegrees = MIN_CREASE_THRESHOLD_DEGREES;
    protected readonly maxCreaseThresholdDegrees = MAX_CREASE_THRESHOLD_DEGREES;

    private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>("canvas");
    private readonly loader = new GlbLoader({
        decoderBaseUrl: publicAssetUrl("data/draco/")
    });
    private controls?: OrbitControls;
    private renderer?: WebGLModelRenderer;
    private loadController?: AbortController;
    private loadVersion = 0;
    private isViewReady = false;
    private isDestroyed = false;

    ngAfterViewInit(): void {
        this.isViewReady = true;
        void this.loadModel();
    }

    ngOnChanges(): void {
        if (this.isViewReady) void this.loadModel();
    }

    ngOnDestroy(): void {
        this.isDestroyed = true;
        this.loadVersion += 1;
        this.loadController?.abort();
        this.destroyViewer();
    }

    protected onCreaseThresholdChange(event: Event): void {
        const input = event.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const degrees = Number(input.value);
        this.creaseThresholdDegrees.set(degrees);
        this.renderer?.setCreaseThresholdDegrees(degrees);
    }

    private async loadModel(): Promise<void> {
        const version = ++this.loadVersion;
        this.loadController?.abort();
        this.destroyViewer();
        this.loading.set(true);
        this.error.set("");

        const controller = new AbortController();
        this.loadController = controller;
        try {
            const geometry = await this.loader.load(this.src(), { signal: controller.signal });
            if (this.isStaleLoad(version, controller)) return;

            const camera = new OrbitCamera();
            const renderer = new WebGLModelRenderer(
                this.canvas().nativeElement,
                geometry,
                camera,
                (message) => this.error.set(message)
            );
            renderer.setCreaseThresholdDegrees(this.creaseThresholdDegrees());
            this.renderer = renderer;
            this.controls = new OrbitControls(
                this.canvas().nativeElement,
                camera,
                () => renderer.render(),
                (clientX, clientY) => {
                    const target = renderer.pick(clientX, clientY);
                    if (target) camera.focusOn(target);
                    else camera.reset();
                }
            );
            this.loading.set(false);
        } catch (error: unknown) {
            if (this.isStaleLoad(version, controller)) return;
            this.destroyViewer();
            this.loading.set(false);
            this.error.set(
                error instanceof Error ? error.message : "The model could not be displayed."
            );
        }
    }

    private isStaleLoad(version: number, controller: AbortController): boolean {
        return this.isDestroyed || controller.signal.aborted || version !== this.loadVersion;
    }

    private destroyViewer(): void {
        this.controls?.destroy();
        this.renderer?.destroy();
        this.controls = undefined;
        this.renderer = undefined;
    }
}
