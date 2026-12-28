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
import { GlbLoader } from "@qirale/glb-loader";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";
import { BarLoader } from "../bar-loader/bar-loader";
import { OrbitCamera } from "./rendering/orbit-camera";
import { OrbitControls } from "./rendering/orbit-controls";
import { loadModelShaderSources } from "./rendering/model-shaders";
import { WebGLModelRenderer } from "./rendering/webgl-model-renderer";

/**
 * Defines the GLB model viewer class.
 */
@Component({
    imports: [BarLoader],
    selector: "app-glb-model-viewer",
    styleUrl: "./glb-model-viewer.scss",
    templateUrl: "./glb-model-viewer.html"
})
export class GlbModelViewer implements AfterViewInit, OnChanges, OnDestroy {
    public readonly src = input.required<string>();

    protected readonly loading = signal(true);
    protected readonly error = signal("");

    private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>("canvas");
    private readonly loader = new GlbLoader({
        decoderBaseUrl: publicAssetUrl("assets/draco/")
    });
    private controls?: OrbitControls;
    private renderer?: WebGLModelRenderer;
    private loadController?: AbortController;
    private loadVersion = 0;
    private isViewReady = false;
    private isDestroyed = false;

    /**
     * Initializes behavior that depends on the component view.
     */
    public ngAfterViewInit(): void {
        this.isViewReady = true;
        void this.loadModel();
    }

    /**
     * Updates the component when its inputs change.
     */
    public ngOnChanges(): void {
        if (this.isViewReady) void this.loadModel();
    }

    /**
     * Releases resources when the component is destroyed.
     */
    public ngOnDestroy(): void {
        this.isDestroyed = true;
        this.loadVersion += 1;
        this.loadController?.abort();
        this.destroyViewer();
    }

    /**
     * Loads model.
     */
    private async loadModel(): Promise<void> {
        const version = ++this.loadVersion;
        this.loadController?.abort();
        this.destroyViewer();
        this.loading.set(true);
        this.error.set("");

        const controller = new AbortController();
        this.loadController = controller;
        try {
            const [geometry, shaders] = await Promise.all([
                this.loader.load(this.src(), { signal: controller.signal }),
                loadModelShaderSources(controller.signal)
            ]);
            if (this.isStaleLoad(version, controller)) return;

            const camera = new OrbitCamera();
            const renderer = new WebGLModelRenderer(
                this.canvas().nativeElement,
                geometry,
                shaders,
                camera,
                (message) => this.error.set(message)
            );
            this.renderer = renderer;
            await renderer.revealWhenReady();
            if (this.isStaleLoad(version, controller)) return;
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
            controller.abort();
            this.destroyViewer();
            this.loading.set(false);
            this.error.set(
                error instanceof Error ? error.message : "The model could not be displayed."
            );
        }
    }

    /**
     * Checks whether a newer model load has superseded this request.
     */
    private isStaleLoad(version: number, controller: AbortController): boolean {
        return this.isDestroyed || controller.signal.aborted || version !== this.loadVersion;
    }

    /**
     * Releases viewer resources and detaches its event handlers.
     */
    private destroyViewer(): void {
        this.controls?.destroy();
        this.renderer?.destroy();
        this.controls = undefined;
        this.renderer = undefined;
    }
}
