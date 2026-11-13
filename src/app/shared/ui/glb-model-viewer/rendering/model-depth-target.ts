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

/** Owns the offscreen color/depth buffers used to test line visibility. */
export class ModelDepthTarget {
    private readonly framebuffer: WebGLFramebuffer;
    private readonly colorTexture: WebGLTexture;
    private readonly depthTextureValue: WebGLTexture;
    private presentationProgram?: WebGLProgram;
    private presentationVertexArray?: WebGLVertexArrayObject;
    private presentationTextureLocation?: WebGLUniformLocation;
    private width = 0;
    private height = 0;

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
        } catch (error) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this.destroy();
            throw error;
        }
    }

    get depthTexture(): WebGLTexture {
        return this.depthTextureValue;
    }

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
    }

    begin(width: number, height: number): void {
        this.resize(width, height);
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.framebuffer);
        this.gl.viewport(0, 0, width, height);
        this.gl.clearColor(0, 0, 0, 1);
        this.gl.clearDepth(1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
    }

    present(): void {
        const gl = this.gl;
        const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
        gl.activeTexture(gl.TEXTURE0);
        const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
        const vertexArray = gl.getParameter(
            gl.VERTEX_ARRAY_BINDING
        ) as WebGLVertexArrayObject | null;
        const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
        const depthTest = gl.isEnabled(gl.DEPTH_TEST);
        const depthWriteMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
        const blend = gl.isEnabled(gl.BLEND);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.width, this.height);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.BLEND);
        gl.useProgram(this.presentationProgram ?? null);
        gl.bindVertexArray(this.presentationVertexArray ?? null);
        gl.bindTexture(gl.TEXTURE_2D, this.colorTexture);
        gl.uniform1i(this.presentationTextureLocation ?? null, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.useProgram(program);
        gl.bindVertexArray(vertexArray);
        gl.bindTexture(gl.TEXTURE_2D, texture0);
        gl.activeTexture(activeTexture);
        gl.viewport(viewport[0] ?? 0, viewport[1] ?? 0, viewport[2] ?? 0, viewport[3] ?? 0);
        if (depthTest) gl.enable(gl.DEPTH_TEST);
        else gl.disable(gl.DEPTH_TEST);
        gl.depthMask(depthWriteMask);
        if (blend) gl.enable(gl.BLEND);
        else gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    destroy(): void {
        this.gl.deleteTexture(this.colorTexture);
        this.gl.deleteTexture(this.depthTextureValue);
        this.gl.deleteFramebuffer(this.framebuffer);
        if (this.presentationProgram) this.gl.deleteProgram(this.presentationProgram);
        if (this.presentationVertexArray) this.gl.deleteVertexArray(this.presentationVertexArray);
    }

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
