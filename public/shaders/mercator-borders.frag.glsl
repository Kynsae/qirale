#version 300 es
precision highp float;
precision highp int;

in float v_relativeLongitude;
uniform vec4 u_color;
out vec4 outColor;

// π radians; bounds border fragments to one visible 360-degree world copy.
const float PI = 3.1415926535897932384626433832795;

void main() {
  if (abs(v_relativeLongitude) > PI + 0.000001) discard;
  outColor = u_color;
}
