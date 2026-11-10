/** Caches WebGL program locations and the active default-VAO mesh binding. */
export class WebGLBindings {
    /** LOCATION CACHES */
    private readonly uniformLocations = new WeakMap<
        WebGLProgram,
        Map<string, WebGLUniformLocation | null>
    >();
    private readonly attributeLocations = new WeakMap<WebGLProgram, Map<string, number>>();

    /** ACTIVE MESH BINDING */
    private meshBinding?: {
        buffer: WebGLBuffer;
        location: number;
        size: number;
        type: number;
        normalized: boolean;
    };

    /** DEPENDENCIES */
    constructor(private readonly gl: WebGL2RenderingContext) {}

    bindMesh(
        program: WebGLProgram,
        buffer: WebGLBuffer,
        attribute: string,
        size: number,
        type: number = this.gl.FLOAT,
        normalized = false
    ): void {
        const location = this.getAttributeLocation(program, attribute);
        const current = this.meshBinding;
        if (
            current?.buffer === buffer &&
            current.location === location &&
            current.size === size &&
            current.type === type &&
            current.normalized === normalized
        ) {
            return;
        }

        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
        this.gl.enableVertexAttribArray(location);
        this.gl.vertexAttribPointer(location, size, type, normalized, 0, 0);
        this.meshBinding = { buffer, location, size, type, normalized };
    }

    setUniform1f(program: WebGLProgram, name: string, value: number): void {
        this.gl.uniform1f(this.getUniformLocation(program, name), value);
    }

    setUniform1i(program: WebGLProgram, name: string, value: number): void {
        this.gl.uniform1i(this.getUniformLocation(program, name), value);
    }

    setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
        this.gl.uniform2f(this.getUniformLocation(program, name), x, y);
    }

    setUniform3f(program: WebGLProgram, name: string, x: number, y: number, z: number): void {
        this.gl.uniform3f(this.getUniformLocation(program, name), x, y, z);
    }

    setUniform4f(
        program: WebGLProgram,
        name: string,
        value: [number, number, number, number]
    ): void {
        this.gl.uniform4f(
            this.getUniformLocation(program, name),
            value[0],
            value[1],
            value[2],
            value[3]
        );
    }

    setUniformMatrix3fv(program: WebGLProgram, name: string, value: Float32Array): void {
        this.gl.uniformMatrix3fv(this.getUniformLocation(program, name), false, value);
    }

    getAttributeLocation(program: WebGLProgram, name: string): number {
        let locations = this.attributeLocations.get(program);
        if (!locations) {
            locations = new Map<string, number>();
            this.attributeLocations.set(program, locations);
        }
        if (!locations.has(name)) locations.set(name, this.gl.getAttribLocation(program, name));
        return locations.get(name) ?? -1;
    }

    private getUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null {
        let locations = this.uniformLocations.get(program);
        if (!locations) {
            locations = new Map<string, WebGLUniformLocation | null>();
            this.uniformLocations.set(program, locations);
        }
        if (!locations.has(name)) locations.set(name, this.gl.getUniformLocation(program, name));
        return locations.get(name) ?? null;
    }
}
