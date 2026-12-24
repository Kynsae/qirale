#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform vec3 u_materialColor;
uniform sampler2D u_baseColorTexture;
uniform bool u_hasBaseColorTexture;
uniform float u_surfaceOpacity;
out vec4 outColor;

void main() {
  vec3 faceColor = u_materialColor;
  if (u_hasBaseColorTexture) {
    faceColor *= texture(u_baseColorTexture, v_texCoord).rgb;
  }
  // Apply surface opacity once against the viewer's black background. Image alpha is ignored.
  outColor = vec4(faceColor * u_surfaceOpacity, u_surfaceOpacity);
}
