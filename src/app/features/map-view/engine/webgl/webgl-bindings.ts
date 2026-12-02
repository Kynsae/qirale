/**
 * Last uploaded values for one WebGL program uniform.
 */
interface CachedUniformValue {
    type: string;
    values: number[];
}

/**
 * Caches program locations, uniform values, and the active default-VAO mesh binding.
 */
export class WebGLBindings {
    /**
     * LOCATION CACHES
     */
    private readonly uniformLocations = new WeakMap<
        WebGLProgram,
        Map<string, WebGLUniformLocation | null>
    >();
    private readonly attributeLocations = new WeakMap<WebGLProgram, Map<string, number>>();
    private readonly uniformValues = new WeakMap<WebGLProgram, Map<string, CachedUniformValue>>();

    /**
     * ACTIVE MESH BINDING
     */
    private meshBinding?: {
        buffer: WebGLBuffer;
        location: number;
        size: number;
        type: number;
        normalized: boolean;
    };

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new web GL bindings instance.
     */
    constructor(private readonly gl: WebGL2RenderingContext) {}

    /**
     * Binds mesh attributes and indices to the active vertex array.
     */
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

    /**
     * Sets uniform1f.
     * @param value - Value to use for this operation.
     */
    setUniform1f(program: WebGLProgram, name: string, value: number): void {
        if (!this.shouldSetUniform(program, name, "1f", value)) return;
        this.gl.uniform1f(this.getUniformLocation(program, name), value);
    }

    /**
     * Sets uniform1i.
     * @param value - Value to use for this operation.
     */
    setUniform1i(program: WebGLProgram, name: string, value: number): void {
        if (!this.shouldSetUniform(program, name, "1i", value)) return;
        this.gl.uniform1i(this.getUniformLocation(program, name), value);
    }

    /**
     * Sets uniform2f.
     */
    setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
        if (!this.shouldSetUniform(program, name, "2f", x, y)) return;
        this.gl.uniform2f(this.getUniformLocation(program, name), x, y);
    }

    /**
     * Sets uniform3f.
     */
    setUniform3f(program: WebGLProgram, name: string, x: number, y: number, z: number): void {
        if (!this.shouldSetUniform(program, name, "3f", x, y, z)) return;
        this.gl.uniform3f(this.getUniformLocation(program, name), x, y, z);
    }

    /**
     * Sets uniform4f.
     * @param value - Value to use for this operation.
     */
    setUniform4f(
        program: WebGLProgram,
        name: string,
        value: [number, number, number, number]
    ): void {
        this.setUniform4fComponents(program, name, value[0], value[1], value[2], value[3]);
    }

    /**
     * Sets uniform4f components.
     */
    setUniform4fComponents(
        program: WebGLProgram,
        name: string,
        x: number,
        y: number,
        z: number,
        w: number
    ): void {
        if (!this.shouldSetUniform(program, name, "4f", x, y, z, w)) {
            return;
        }
        this.gl.uniform4f(this.getUniformLocation(program, name), x, y, z, w);
    }

    /**
     * Sets uniform matrix3fv.
     * @param value - Value to use for this operation.
     */
    setUniformMatrix3fv(program: WebGLProgram, name: string, value: Float32Array): void {
        if (!this.shouldSetUniformMatrix3fv(program, name, value)) return;
        this.gl.uniformMatrix3fv(this.getUniformLocation(program, name), false, value);
    }

    /**
     * Determines whether set uniform is needed.
     */
    private shouldSetUniform(
        program: WebGLProgram,
        name: string,
        type: string,
        x: number,
        y?: number,
        z?: number,
        w?: number
    ): boolean {
        const programValues = this.getProgramUniformValues(program);
        let cached = programValues.get(name);
        const valueCount = w !== undefined ? 4 : z !== undefined ? 3 : y !== undefined ? 2 : 1;
        if (
            cached?.type === type &&
            cached.values.length === valueCount &&
            Object.is(cached.values[0], x) &&
            (valueCount < 2 || Object.is(cached.values[1], y)) &&
            (valueCount < 3 || Object.is(cached.values[2], z)) &&
            (valueCount < 4 || Object.is(cached.values[3], w))
        ) {
            return false;
        }

        if (!cached) {
            cached = { type, values: new Array<number>(valueCount) };
            programValues.set(name, cached);
        } else {
            cached.type = type;
            cached.values.length = valueCount;
        }
        cached.values[0] = x;
        if (y !== undefined) cached.values[1] = y;
        if (z !== undefined) cached.values[2] = z;
        if (w !== undefined) cached.values[3] = w;
        return true;
    }

    /**
     * Determines whether set uniform matrix3fv is needed.
     */
    private shouldSetUniformMatrix3fv(
        program: WebGLProgram,
        name: string,
        value: Float32Array
    ): boolean {
        const programValues = this.getProgramUniformValues(program);
        let cached = programValues.get(name);
        let unchanged = cached?.type === "matrix3" && cached.values.length === value.length;
        if (unchanged && cached) {
            for (let index = 0; index < value.length; index += 1) {
                if (!Object.is(cached.values[index], value[index])) {
                    unchanged = false;
                    break;
                }
            }
        }
        if (unchanged) return false;

        if (!cached) {
            cached = { type: "matrix3", values: new Array<number>(value.length) };
            programValues.set(name, cached);
        } else {
            cached.type = "matrix3";
            cached.values.length = value.length;
        }
        for (let index = 0; index < value.length; index += 1) {
            cached.values[index] = value[index];
        }
        return true;
    }

    /**
     * Returns program uniform values.
     */
    private getProgramUniformValues(program: WebGLProgram): Map<string, CachedUniformValue> {
        let values = this.uniformValues.get(program);
        if (!values) {
            values = new Map<string, CachedUniformValue>();
            this.uniformValues.set(program, values);
        }
        return values;
    }

    /**
     * Returns attribute location.
     */
    getAttributeLocation(program: WebGLProgram, name: string): number {
        let locations = this.attributeLocations.get(program);
        if (!locations) {
            locations = new Map<string, number>();
            this.attributeLocations.set(program, locations);
        }
        if (!locations.has(name)) locations.set(name, this.gl.getAttribLocation(program, name));
        return locations.get(name) ?? -1;
    }

    /**
     * Returns uniform location.
     */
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
