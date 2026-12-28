import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";
import { loadShaderSource } from "../../../../core/utils/load-shader-source";

export interface ModelShaderSources {
    modelVertex: string;
    modelFragment: string;
    orbitGuideVertex: string;
    orbitGuideFragment: string;
}

export async function loadModelShaderSources(signal?: AbortSignal): Promise<ModelShaderSources> {
    const [modelVertex, modelFragment, orbitGuideVertex, orbitGuideFragment] = await Promise.all([
        loadShaderSource("model.vert.glsl", signal),
        loadShaderSource("model.frag.glsl", signal),
        loadShaderSource("orbit-guide.vert.glsl", signal),
        loadShaderSource("orbit-guide.frag.glsl", signal)
    ]);

    const baseOrthographicHalfHeight = BASE_ORTHOGRAPHIC_HALF_HEIGHT.toFixed(1);
    return {
        modelVertex: modelVertex.replace(
            "__BASE_ORTHOGRAPHIC_HALF_HEIGHT__",
            baseOrthographicHalfHeight
        ),
        modelFragment,
        orbitGuideVertex: orbitGuideVertex.replace(
            "__BASE_ORTHOGRAPHIC_HALF_HEIGHT__",
            baseOrthographicHalfHeight
        ),
        orbitGuideFragment
    };
}
