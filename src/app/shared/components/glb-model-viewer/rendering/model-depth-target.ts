import { createProgram } from "./webgl-program";

const COLOR_PRESENT_VERTEX_SHADER = `#version 300 es
precision highp float;
out vec2 v_uv;

void main() {
  vec2 uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = uv;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const COLOR_PRESENT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_colorTexture;
out vec4 outColor;

void main() {
  outColor = vec4(texture(u_colorTexture, v_uv).rgb, 1.0);
}`;

/**
 * Owns the offscreen color/depth buffers used to determine line visibility.
 */
export class ModelDepthTarget {
    private readonly framebuffer: WebGLFramebuffer;
    private readonly colorTexture: WebGLTexture;
    private readonly depthTextureValue: WebGLTexture;
    private multisampleFramebuffer?: WebGLFramebuffer;
    private multisampleColorBuffer?: WebGLRenderbuffer;
    private multisampleDepthBuffer?: WebGLRenderbuffer;
    private multisampleSampleCounts: number[] = [];
    private sampleCount = 0;
    private presentationProgram?: WebGLProgram;
    private presentationVertexArray?: WebGLVertexArrayObject;
    private presentationTextureLocation?: WebGLUniformLocation;
    private width = 0;
    private height = 0;

    /**
     * Creates a new model depth target instance.
     * @param width - Width used by this operation.
     * @param height - Height used by this operation.
     */
    constructor(
        private readonly gl: WebGL2RenderingContext,
        width: number,
        height: number
    ) {
        const framebuffer = gl.createFramebuffer();
        const colorTexture = this.createTexture();
        const depthTexture = this.createTexture();
        if (!framebuffer || !colorTexture || !depthTexture) {
            if (framebuffer) gl.deleteFramebuffer(framebuffer);
            if (colorTexture) gl.deleteTexture(colorTexture);
            if (depthTexture) gl.deleteTexture(depthTexture);
            throw new Error("Could not allocate the model depth target.");
        }
        this.framebuffer = framebuffer;
        this.colorTexture = colorTexture;
        this.depthTextureValue = depthTexture;

        try {
            this.presentationProgram = createProgram(
                gl,
                COLOR_PRESENT_VERTEX_SHADER,
                COLOR_PRESENT_FRAGMENT_SHADER,
                "the model color presentation program"
            );
            this.presentationVertexArray = gl.createVertexArray() ?? undefined;
            if (!this.presentationVertexArray) {
                throw new Error("Could not allocate the model color presentation vertex array.");
            }
            this.presentationTextureLocation =
                gl.getUniformLocation(this.presentationProgram, "u_colorTexture") ?? undefined;
            if (!this.presentationTextureLocation) {
                throw new Error("The model color presentation shader is missing u_colorTexture.");
            }
            this.resize(width, height);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(
                gl.FRAMEBUFFER,
                gl.COLOR_ATTACHMENT0,
                gl.TEXTURE_2D,
                colorTexture,
                0
            );
            gl.framebufferTexture2D(
                gl.FRAMEBUFFER,
                gl.DEPTH_ATTACHMENT,
                gl.TEXTURE_2D,
                depthTexture,
                0
            );
            gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
            const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (status !== gl.FRAMEBUFFER_COMPLETE) {
                throw new Error(
                    `The browser could not create the model depth target (0x${status.toString(16)}).`
                );
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this.createMultisampleTarget(width, height);
        } catch (error) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this.destroy();
            throw error;
        }
    }

    /**
     * Returns the depth texture used for the current render target.
     */
    get depthTexture(): WebGLTexture {
        return this.depthTextureValue;
    }

    /**
     * Resizes the current view.
     * @param width - Width used by this operation.
     * @param height - Height used by this operation.
     */
    resize(width: number, height: number): void {
        if (this.width === width && this.height === height) return;
        this.width = width;
        this.height = height;

        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, this.colorTexture);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null
        );
        gl.bindTexture(gl.TEXTURE_2D, this.depthTextureValue);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.DEPTH_COMPONENT24,
            width,
            height,
            0,
            gl.DEPTH_COMPONENT,
            gl.UNSIGNED_INT,
            null
        );
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.resizeMultisampleTarget(width, height);
    }

    /**
     * Begins the requested operation.
     * @param width - Width used by this operation.
     * @param height - Height used by this operation.
     */
    begin(width: number, height: number): void {
        this.resize(width, height);
        this.gl.bindFramebuffer(
            this.gl.FRAMEBUFFER,
            this.sampleCount > 0 ? this.multisampleFramebuffer! : this.framebuffer
        );
        this.gl.viewport(0, 0, width, height);
        this.gl.clearColor(0, 0, 0, 1);
        this.gl.clearDepth(1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
    }

    /**
     * Displays the active view.
     */
    present(): void {
        const gl = this.gl;
        if (this.sampleCount > 0 && this.multisampleFramebuffer) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.multisampleFramebuffer);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.framebuffer);
            gl.blitFramebuffer(
                0,
                0,
                this.width,
                this.height,
                0,
                0,
                this.width,
                this.height,
                gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
                gl.NEAREST
            );
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.width, this.height);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.BLEND);
        gl.useProgram(this.presentationProgram!);
        gl.bindVertexArray(this.presentationVertexArray!);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.colorTexture);
        gl.uniform1i(this.presentationTextureLocation!, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.gl.deleteTexture(this.colorTexture);
        this.gl.deleteTexture(this.depthTextureValue);
        this.gl.deleteFramebuffer(this.framebuffer);
        this.destroyMultisampleTarget();
        if (this.presentationProgram) this.gl.deleteProgram(this.presentationProgram);
        if (this.presentationVertexArray) this.gl.deleteVertexArray(this.presentationVertexArray);
    }

    /**
     * Creates multisample target.
     */
    private createMultisampleTarget(width: number, height: number): void {
        const colorSampleCounts = this.gl.getInternalformatParameter(
            this.gl.RENDERBUFFER,
            this.gl.RGBA8,
            this.gl.SAMPLES
        ) as Int32Array;
        const depthSampleCounts = this.gl.getInternalformatParameter(
            this.gl.RENDERBUFFER,
            this.gl.DEPTH_COMPONENT24,
            this.gl.SAMPLES
        ) as Int32Array;
        const supportedDepthSamples = new Set(Array.from(depthSampleCounts ?? []));
        this.multisampleSampleCounts = Array.from(colorSampleCounts ?? [])
            .filter(
                (sampleCount) =>
                    sampleCount >= 2 && sampleCount <= 4 && supportedDepthSamples.has(sampleCount)
            )
            .sort((first, second) => second - first);
        if (this.multisampleSampleCounts.length === 0) return;

        const framebuffer = this.gl.createFramebuffer();
        const colorBuffer = this.gl.createRenderbuffer();
        const depthBuffer = this.gl.createRenderbuffer();
        if (!framebuffer || !colorBuffer || !depthBuffer) {
            if (framebuffer) this.gl.deleteFramebuffer(framebuffer);
            if (colorBuffer) this.gl.deleteRenderbuffer(colorBuffer);
            if (depthBuffer) this.gl.deleteRenderbuffer(depthBuffer);
            this.multisampleSampleCounts = [];
            return;
        }

        this.multisampleFramebuffer = framebuffer;
        this.multisampleColorBuffer = colorBuffer;
        this.multisampleDepthBuffer = depthBuffer;
        this.resizeMultisampleTarget(width, height);
    }

    /**
     * Resizes the multisample render target.
     */
    private resizeMultisampleTarget(width: number, height: number): void {
        const framebuffer = this.multisampleFramebuffer;
        const colorBuffer = this.multisampleColorBuffer;
        const depthBuffer = this.multisampleDepthBuffer;
        if (!framebuffer || !colorBuffer || !depthBuffer) return;

        this.sampleCount = 0;
        for (const sampleCount of this.multisampleSampleCounts) {
            this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, colorBuffer);
            this.gl.renderbufferStorageMultisample(
                this.gl.RENDERBUFFER,
                sampleCount,
                this.gl.RGBA8,
                width,
                height
            );
            this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, depthBuffer);
            this.gl.renderbufferStorageMultisample(
                this.gl.RENDERBUFFER,
                sampleCount,
                this.gl.DEPTH_COMPONENT24,
                width,
                height
            );

            const allocatedWidth = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_WIDTH
            ) as number;
            const allocatedHeight = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_HEIGHT
            ) as number;
            const allocatedSampleCount = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_SAMPLES
            ) as number;
            if (
                allocatedWidth !== width ||
                allocatedHeight !== height ||
                allocatedSampleCount !== sampleCount
            ) {
                continue;
            }

            this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, framebuffer);
            this.gl.framebufferRenderbuffer(
                this.gl.FRAMEBUFFER,
                this.gl.COLOR_ATTACHMENT0,
                this.gl.RENDERBUFFER,
                colorBuffer
            );
            this.gl.framebufferRenderbuffer(
                this.gl.FRAMEBUFFER,
                this.gl.DEPTH_ATTACHMENT,
                this.gl.RENDERBUFFER,
                depthBuffer
            );
            this.gl.drawBuffers([this.gl.COLOR_ATTACHMENT0]);
            if (
                this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER) === this.gl.FRAMEBUFFER_COMPLETE
            ) {
                this.sampleCount = sampleCount;
                this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
                this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, null);
                return;
            }
        }

        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, null);
        this.destroyMultisampleTarget();
    }

    /**
     * Releases the multisample render target.
     */
    private destroyMultisampleTarget(): void {
        if (this.multisampleFramebuffer) {
            this.gl.deleteFramebuffer(this.multisampleFramebuffer);
            this.multisampleFramebuffer = undefined;
        }
        if (this.multisampleColorBuffer) {
            this.gl.deleteRenderbuffer(this.multisampleColorBuffer);
            this.multisampleColorBuffer = undefined;
        }
        if (this.multisampleDepthBuffer) {
            this.gl.deleteRenderbuffer(this.multisampleDepthBuffer);
            this.multisampleDepthBuffer = undefined;
        }
        this.multisampleSampleCounts = [];
        this.sampleCount = 0;
    }

    /**
     * Creates texture.
     */
    private createTexture(): WebGLTexture | undefined {
        const texture = this.gl.createTexture() ?? undefined;
        if (!texture) return undefined;
        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.NEAREST);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.NEAREST);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
        return texture;
    }
}
