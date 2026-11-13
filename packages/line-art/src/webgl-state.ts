/** Captures the WebGL state changed by the line-art pass and returns a restore function. */
export function captureWebGLState(gl: WebGL2RenderingContext): () => void {
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    gl.activeTexture(gl.TEXTURE0);
    const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.activeTexture(activeTexture);

    const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const vertexArray = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const arrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const depthTest = gl.isEnabled(gl.DEPTH_TEST);
    const depthWriteMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
    const depthFunction = gl.getParameter(gl.DEPTH_FUNC) as number;
    const blend = gl.isEnabled(gl.BLEND);
    const blendSourceRgb = gl.getParameter(gl.BLEND_SRC_RGB) as number;
    const blendDestinationRgb = gl.getParameter(gl.BLEND_DST_RGB) as number;
    const blendSourceAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA) as number;
    const blendDestinationAlpha = gl.getParameter(gl.BLEND_DST_ALPHA) as number;
    const blendEquationRgb = gl.getParameter(gl.BLEND_EQUATION_RGB) as number;
    const blendEquationAlpha = gl.getParameter(gl.BLEND_EQUATION_ALPHA) as number;

    return () => {
        gl.useProgram(program);
        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, arrayBuffer);
        gl.viewport(viewport[0] ?? 0, viewport[1] ?? 0, viewport[2] ?? 0, viewport[3] ?? 0);

        if (depthTest) gl.enable(gl.DEPTH_TEST);
        else gl.disable(gl.DEPTH_TEST);
        gl.depthMask(depthWriteMask);
        gl.depthFunc(depthFunction);

        if (blend) gl.enable(gl.BLEND);
        else gl.disable(gl.BLEND);
        gl.blendFuncSeparate(
            blendSourceRgb,
            blendDestinationRgb,
            blendSourceAlpha,
            blendDestinationAlpha
        );
        gl.blendEquationSeparate(blendEquationRgb, blendEquationAlpha);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture0);
        gl.activeTexture(activeTexture);
    };
}
