/**
 * Compiles and links a WebGL2 shader program, including cleanup on failure.
 */
export function createProgram(
    gl: WebGL2RenderingContext,
    vertexSource: string,
    fragmentSource: string,
    label: string
): WebGLProgram {
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    let fragmentShader: WebGLShader | undefined;
    let program: WebGLProgram | undefined;
    try {
        fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
        program = gl.createProgram() ?? undefined;
        if (!program) throw new Error("Could not allocate the shader program.");
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) ?? "Unknown shader link error.");
        }
        return program;
    } catch (error) {
        if (program) gl.deleteProgram(program);
        const message = error instanceof Error ? error.message : "Unknown shader error.";
        throw new Error(`Could not create ${label}: ${message}`);
    } finally {
        gl.deleteShader(vertexShader);
        if (fragmentShader) gl.deleteShader(fragmentShader);
    }
}

/**
 * Compiles a WebGL shader and reports compilation errors.
 * @param source - Source data to process.
 */
function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not allocate a shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) ?? "Unknown shader compilation error.";
        gl.deleteShader(shader);
        throw new Error(message);
    }
    return shader;
}
