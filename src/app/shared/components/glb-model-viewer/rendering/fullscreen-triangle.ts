export const FULLSCREEN_TRIANGLE_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

/** A fullscreen triangle with an enabled per-vertex attribute at location zero. */
export class FullscreenTriangle {
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly buffer: WebGLBuffer;

    public constructor(private readonly gl: WebGL2RenderingContext) {
        const vertexArray = gl.createVertexArray();
        const buffer = gl.createBuffer();
        if (!vertexArray || !buffer) {
            if (vertexArray) gl.deleteVertexArray(vertexArray);
            if (buffer) gl.deleteBuffer(buffer);
            throw new Error("Could not allocate fullscreen triangle geometry.");
        }
        this.vertexArray = vertexArray;
        this.buffer = buffer;
        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }

    public draw(): void {
        this.gl.bindVertexArray(this.vertexArray);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
        this.gl.bindVertexArray(null);
    }

    public destroy(): void {
        this.gl.deleteBuffer(this.buffer);
        this.gl.deleteVertexArray(this.vertexArray);
    }
}
