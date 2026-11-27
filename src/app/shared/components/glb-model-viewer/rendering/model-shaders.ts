import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";

export const MODEL_VERTEX_SHADER = `#version 300 es
precision highp float;
in vec3 a_position;
uniform vec3 u_center;
uniform float u_scale;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_distance;
uniform float u_aspect;
uniform float u_zoom;

mat3 rotationX(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}

mat3 rotationY(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

void main() {
  // Transform fixed model vertices into the view of an orbiting camera.
  mat3 rotation = rotationX(-u_pitch) * rotationY(-u_yaw);
  vec3 position = rotation * ((a_position - u_center) * u_scale);
  float nearPlane = 0.01;
  float farPlane = 100.0;
  float fit = min(u_aspect, 1.0);
  float halfHeight = ${BASE_ORTHOGRAPHIC_HALF_HEIGHT.toFixed(1)} * u_zoom;
  float z = position.z - u_distance;
  gl_Position = vec4(
    position.x * fit / (halfHeight * u_aspect),
    position.y * fit / halfHeight,
    (-2.0 * z - (farPlane + nearPlane)) / (farPlane - nearPlane),
    1.0
  );
}`;

export const MODEL_FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 outColor;

const float MODEL_FILL_OPACITY = 0.055;

void main() {
  outColor = vec4(vec3(1.0), MODEL_FILL_OPACITY);
}`;
