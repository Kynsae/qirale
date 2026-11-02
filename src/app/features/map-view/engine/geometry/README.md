Map geometry is split into three responsibilities:

- `projection.ts` contains coordinate transforms used by both the geometry builder and map view.
- `polygon-topology.ts` contains ring operations shared by parsing and triangulation.
- `land-mesh-builder.ts` converts parsed land polygons into GPU-ready mesh data.
