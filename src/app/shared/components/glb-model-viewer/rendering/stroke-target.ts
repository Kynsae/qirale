import { createProgram } from "./webgl-program";
import { FullscreenTriangle, FULLSCREEN_TRIANGLE_VERTEX_SHADER } from "./fullscreen-triangle";

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_strokes;
out vec4 outColor;
void main() {
  outColor = texture(u_strokes, v_uv);
}`;

/** Collects overlapping strokes once before compositing them over the model. */
export class StrokeTarget {
    private readonly framebuffer: WebGLFramebuffer;
    private readonly texture: WebGLTexture;
    private readonly program: WebGLProgram;
    private readonly triangle: FullscreenTriangle;
    private readonly textureLocation: WebGLUniformLocation;
    private width = 0;
    private height = 0;

    public constructor(private readonly gl: WebGL2RenderingContext) {
        const program = createProgram(
            gl,
            FULLSCREEN_TRIANGLE_VERTEX_SHADER,
            FRAGMENT_SHADER,
            "the stroke compositing program"
        );
        const framebuffer = gl.createFramebuffer();
        const texture = gl.createTexture();
        const textureLocation = gl.getUniformLocation(program, "u_strokes");
        if (!framebuffer || !texture || !textureLocation) {
            if (framebuffer) gl.deleteFramebuffer(framebuffer);
            if (texture) gl.deleteTexture(texture);
            gl.deleteProgram(program);
            throw new Error("Could not allocate the stroke compositing target.");
        }
        this.framebuffer = framebuffer;
        this.texture = texture;
        this.program = program;
        this.textureLocation = textureLocation;
        try {
            this.triangle = new FullscreenTriangle(gl);
        } catch (error) {
            gl.deleteFramebuffer(framebuffer);
            gl.deleteTexture(texture);
            gl.deleteProgram(program);
            throw error;
        }
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    public begin(width: number, height: number): void {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
        if (this.width !== width || this.height !== height) {
            this.width = width;
            this.height = height;
            gl.bindTexture(gl.TEXTURE_2D, this.texture);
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
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.framebufferTexture2D(
                gl.FRAMEBUFFER,
                gl.COLOR_ATTACHMENT0,
                gl.TEXTURE_2D,
                this.texture,
                0
            );
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                throw new Error("The browser could not create the stroke compositing target.");
            }
        }
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
    }

    public present(): void {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.uniform1i(this.textureLocation, 0);
        this.triangle.draw();
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    public destroy(): void {
        this.gl.deleteFramebuffer(this.framebuffer);
        this.gl.deleteTexture(this.texture);
        this.gl.deleteProgram(this.program);
        this.triangle.destroy();
    }
}
