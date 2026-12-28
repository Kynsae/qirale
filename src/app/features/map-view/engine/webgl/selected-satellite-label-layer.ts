import { createShaderProgram } from "./shader-program";
import type { MapCameraView } from "./map-camera";
import {
    SatelliteNameLabelSprite,
    SATELLITE_NAME_LABEL_OFFSET_CSS_PIXELS,
    SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS
} from "../../../../core/utils/satellite-name-label-sprite";

const LABEL_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
uniform vec2 u_position;
uniform vec2 u_size;
uniform vec2 u_viewportSize;
out vec2 v_textureCoordinate;

void main() {
  vec2 screenPosition = u_position + a_position * u_size;
  vec2 clipPosition = vec2(
    (screenPosition.x / u_viewportSize.x) * 2.0 - 1.0,
    1.0 - (screenPosition.y / u_viewportSize.y) * 2.0
  );
  gl_Position = vec4(clipPosition, 0.0, 1.0);
  v_textureCoordinate = a_position;
}`;

const LABEL_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_textureCoordinate;
uniform sampler2D u_labelTexture;
out vec4 outColor;

void main() {
  outColor = texture(u_labelTexture, v_textureCoordinate);
}`;

/**
 * Rasterizes the selected name to a texture and draws it as a WebGL screen-space label.
 */
export class SelectedSatelliteLabelLayer {
    private readonly program: WebGLProgram;
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly vertexBuffer: WebGLBuffer;
    private readonly texture: WebGLTexture;
    private readonly labelSprite: SatelliteNameLabelSprite;
    private readonly positionLocation: WebGLUniformLocation | null;
    private readonly sizeLocation: WebGLUniformLocation | null;
    private readonly viewportSizeLocation: WebGLUniformLocation | null;
    private readonly textureLocation: WebGLUniformLocation | null;
    private label = "";

    /**
     * Creates a new selected satellite label layer instance.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        styleSource: HTMLElement
    ) {
        this.program = createShaderProgram(gl, LABEL_VERTEX_SHADER, LABEL_FRAGMENT_SHADER);
        this.vertexArray = this.createVertexArray();
        this.vertexBuffer = this.createVertexBuffer();
        const texture = gl.createTexture();
        if (!texture) throw new Error("Could not allocate the selected satellite label texture.");
        this.texture = texture;
        this.labelSprite = new SatelliteNameLabelSprite(styleSource);

        this.positionLocation = gl.getUniformLocation(this.program, "u_position");
        this.sizeLocation = gl.getUniformLocation(this.program, "u_size");
        this.viewportSizeLocation = gl.getUniformLocation(this.program, "u_viewportSize");
        this.textureLocation = gl.getUniformLocation(this.program, "u_labelTexture");

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    /**
     * Updates the selected satellite label.
     */
    public setLabel(label: string): void {
        if (this.label === label) return;
        this.label = label;
    }

    /**
     * Draws the current layer.
     */
    public draw(position: { x: number; y: number } | null, view: MapCameraView): void {
        if (!position || !this.label) return;
        if (
            position.x < 0 ||
            position.x > view.width ||
            position.y < 0 ||
            position.y > view.height
        ) {
            return;
        }
        if (this.labelSprite.update(this.label, view.pixelRatio)) {
            this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
            this.gl.texImage2D(
                this.gl.TEXTURE_2D,
                0,
                this.gl.RGBA,
                this.gl.RGBA,
                this.gl.UNSIGNED_BYTE,
                this.labelSprite.canvas
            );
            this.gl.bindTexture(this.gl.TEXTURE_2D, null);
        }

        const pixelRatio = view.pixelRatio;
        const left = position.x - this.labelSprite.width / 2;
        const top =
            position.y +
            (SATELLITE_NAME_LABEL_OFFSET_CSS_PIXELS - SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS) *
                pixelRatio;

        this.gl.useProgram(this.program);
        this.gl.uniform2f(this.positionLocation, left, top);
        this.gl.uniform2f(this.sizeLocation, this.labelSprite.width, this.labelSprite.height);
        this.gl.uniform2f(this.viewportSizeLocation, view.width, view.height);
        this.gl.uniform1i(this.textureLocation, 0);
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
        this.gl.bindVertexArray(this.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        this.gl.deleteTexture(this.texture);
        this.gl.deleteBuffer(this.vertexBuffer);
        this.gl.deleteVertexArray(this.vertexArray);
        this.gl.deleteProgram(this.program);
    }

    /**
     * Creates vertex array.
     */
    private createVertexArray(): WebGLVertexArrayObject {
        const vertexArray = this.gl.createVertexArray();
        if (!vertexArray) throw new Error("Could not allocate the selected satellite label mesh.");
        return vertexArray;
    }

    /**
     * Creates vertex buffer.
     */
    private createVertexBuffer(): WebGLBuffer {
        const buffer = this.gl.createBuffer();
        if (!buffer) throw new Error("Could not allocate the selected satellite label mesh.");

        this.gl.bindVertexArray(this.vertexArray);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
        this.gl.bufferData(
            this.gl.ARRAY_BUFFER,
            new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
            this.gl.STATIC_DRAW
        );
        this.gl.enableVertexAttribArray(0);
        this.gl.vertexAttribPointer(0, 2, this.gl.FLOAT, false, 0, 0);
        this.gl.bindVertexArray(null);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
        return buffer;
    }
}
