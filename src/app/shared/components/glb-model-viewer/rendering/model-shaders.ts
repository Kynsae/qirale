import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";
import modelFragmentShaderSource from "@shaders/model.frag.glsl";
import modelVertexShaderSource from "@shaders/model.vert.glsl";

export const MODEL_VERTEX_SHADER = modelVertexShaderSource.replace(
    "__BASE_ORTHOGRAPHIC_HALF_HEIGHT__",
    BASE_ORTHOGRAPHIC_HALF_HEIGHT.toFixed(1)
);

export const MODEL_FRAGMENT_SHADER = modelFragmentShaderSource;
