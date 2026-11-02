#version 300 es
precision highp float;
precision highp int;

in vec2 a_geo;
uniform vec2 u_center;
uniform vec2 u_mapScale;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out float v_relativeLongitude;

// π radians; used to convert geographic latitude to projected Mercator Y.
const float PI = 3.1415926535897932384626433832795;
// Latitude limit in degrees; prevents Mercator Y from reaching infinity at the poles.
const float MERCATOR_LIMIT_LAT = 85.0511287798066;

void main() {
  float longitude = radians(a_geo.x + u_wrapOffset);
  float latitude = radians(clamp(a_geo.y, -MERCATOR_LIMIT_LAT, MERCATOR_LIMIT_LAT));
  float relativeLongitude = longitude - u_center.x;
  v_relativeLongitude = relativeLongitude;
  float mercator = log(tan(PI * 0.25 + latitude * 0.5));
  gl_Position = vec4(relativeLongitude * u_mapScale.x,
    (mercator - u_centerMercatorY) * u_mapScale.y, 0.0, 1.0);
}
