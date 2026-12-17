"""Bake selected mesh objects into one mesh and one Base Color atlas.

Run this from Blender's Scripting workspace. The source objects are left alone;
the script makes working copies, applies their modifiers, joins the copies,
creates a new UV atlas, bakes the materials' color into a PNG, and assigns one
new material to the result.
"""

from array import array
import math
import os

import bpy
import bmesh


# -----------------------------------------------------------------------------
# Settings to adjust
# -----------------------------------------------------------------------------

ATLAS_SIZE = 3000
UV_ANGLE_LIMIT = 1.4835299  # 85 degrees; higher values usually create fewer islands.
UV_PACK_MARGIN_PIXELS = 16
BAKE_MARGIN_PIXELS = 16
BAKE_SAMPLES = 16
# BASE_COLOR makes a lighting-independent atlas from the primary color input
# of each material's surface shader. Set to COMBINED to bake the scene-lit
# appearance instead; that mode uses an emission shader for the result, so its
# appearance will not respond to new lighting in the same way as the originals.
BAKE_MODE = "BASE_COLOR"  # "BASE_COLOR" or "COMBINED"

# Group adjacent faces with similar baked colors into larger UV islands, then
# quantize the final colors. Higher levels allow larger color differences and
# sharper bends, which can reduce islands but cause more texture stretching.
# 0 = off; 1 = light; 5 = strongest.
OPTIMIZATION_LEVEL = 4
OPTIMIZATION_COLOR_STEPS = (0, 192, 128, 64, 32, 16)
OPTIMIZATION_COLOR_THRESHOLDS = (0.0, 0.015, 0.03, 0.06, 0.12, 0.24)

# Faces whose Base Color is a constant value can share one small UV patch per
# color. Linked Base Color inputs keep their own UV space so image and
# procedural detail retain atlas resolution.
FLAT_COLOR_PATCH_PIXELS = 32
FLAT_COLOR_PATCH_GAP_PIXELS = 8

# Keep the default out of the drive root when the .blend file is stored there.
# Replace with another absolute path or a Blender // path if preferred.
OUTPUT_IMAGE = os.path.join(os.path.expanduser("~"), "baked_atlas.png")

OUTPUT_OBJECT_NAME = "Baked_Combined_Mesh"
OUTPUT_MATERIAL_NAME = "Baked_Atlas_Material"
OUTPUT_UV_NAME = "BakedAtlasUV"
SOURCE_UV_BASE_NAME = "__BakeSourceUV"


def require_object_mode():
    active = bpy.context.view_layer.objects.active
    if active and active.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")


def select_only(objects):
    """Select exactly these objects, and fail before destructive operators if not possible."""
    for obj in bpy.context.view_layer.objects:
        obj.select_set(False)
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]

    expected = {obj.as_pointer() for obj in objects}
    actual = {obj.as_pointer() for obj in bpy.context.selected_objects}
    if actual != expected:
        raise RuntimeError(
            "Blender did not select only the temporary bake copies; "
            "stopping before conversion or joining to protect the originals."
        )


def make_white_material():
    material = bpy.data.materials.new("Bake_Source_White")
    material.diffuse_color = (1.0, 1.0, 1.0, 1.0)
    nodes = ensure_material_nodes(material).nodes
    principled = nodes.get("Principled BSDF")
    if principled:
        principled.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    return material


def ensure_material_nodes(material):
    """Use an existing node tree, enabling nodes only for legacy materials."""
    if material.node_tree is None:
        material.use_nodes = True
    return material.node_tree


def find_surface_color_input(material):
    """Return the direct surface shader's color socket when it is supported."""
    if material is None:
        return None

    nodes = ensure_material_nodes(material).nodes
    outputs = [
        node for node in nodes
        if node.type == "OUTPUT_MATERIAL" and node.is_active_output
    ]
    if not outputs:
        return None

    surface = outputs[0].inputs.get("Surface")
    linked_shader = surface.links[0].from_node if surface and surface.links else None
    supported = {"BSDF_PRINCIPLED", "BSDF_DIFFUSE", "BSDF_GLOSSY", "EMISSION"}
    if linked_shader and linked_shader.type in supported:
        shader = linked_shader
    else:
        principled_nodes = [node for node in nodes if node.type == "BSDF_PRINCIPLED"]
        if len(principled_nodes) != 1:
            return None
        shader = principled_nodes[0]

    return shader.inputs.get("Base Color") or shader.inputs.get("Color")


def constant_base_color(material):
    """Return a stable color key for a material with an unlinked Base Color."""
    if BAKE_MODE != "BASE_COLOR":
        return None
    color_input = find_surface_color_input(material)
    if color_input is None or color_input.is_linked:
        return None
    return tuple(round(float(value), 7) for value in color_input.default_value)


def find_flat_color_groups(mesh):
    """Map constant-color material slots to shared color keys and face indices."""
    material_colors = {}
    for index, material in enumerate(mesh.materials):
        color = constant_base_color(material)
        if color is not None:
            material_colors[index] = color
    face_groups = {}
    for polygon in mesh.polygons:
        color = material_colors.get(polygon.material_index)
        if color is not None:
            face_groups[polygon.index] = color
    return face_groups


def copy_material_once(source_material, cache):
    if source_material is None:
        return None
    key = source_material.as_pointer()
    if key not in cache:
        cache[key] = source_material.copy()
    return cache[key]


def preserve_active_uv(mesh, destination_name):
    """Copy each object's active UVs into a common layer before joining."""
    source_layer = mesh.uv_layers.active
    copied_layer = mesh.uv_layers.new(name=destination_name)
    if source_layer:
        for index, loop_uv in enumerate(source_layer.data):
            copied_layer.data[index].uv = loop_uv.uv
    mesh.uv_layers.active = copied_layer
    copied_layer.active_render = True


def set_active_uv_layer(mesh, layer_name):
    """Select a UV layer by name and fail clearly if Blender cannot activate it."""
    if not isinstance(layer_name, str) or not layer_name.strip():
        available = ", ".join(layer.name or "<unnamed>" for layer in mesh.uv_layers)
        raise RuntimeError(
            "Cannot activate a UV layer with an empty name. "
            f"Available UV layers: {available or '<none>'}."
        )
    layer_index = mesh.uv_layers.find(layer_name)
    if layer_index < 0:
        raise RuntimeError(f'UV layer "{layer_name}" is missing from the mesh.')
    mesh.uv_layers.active_index = layer_index
    active_layer = mesh.uv_layers.active
    if active_layer is None or active_layer.name != layer_name:
        raise RuntimeError(f'Could not activate UV layer "{layer_name}".')
    return active_layer


def smart_project_uvs():
    """Run the UV operator in a 3D View context when Blender has one open."""
    # Smart UV Project's margin is a fraction of the UV tile in recent Blender
    # versions. Derive it from pixels so an 8K atlas does not get an 82 px gap
    # between every island, as it would with a hard-coded 0.01 fraction.
    kwargs = {
        "angle_limit": UV_ANGLE_LIMIT,
        "island_margin": UV_PACK_MARGIN_PIXELS / ATLAS_SIZE,
        "scale_to_bounds": True,
    }
    if bpy.app.version >= (3, 6, 0):
        kwargs["margin_method"] = "FRACTION"

    def unwrap():
        selected = bpy.ops.mesh.select_all(action="SELECT")
        if "FINISHED" not in selected:
            raise RuntimeError("Could not select faces for the atlas UV unwrap.")
        result = bpy.ops.uv.smart_project(**kwargs)
        if "FINISHED" not in result:
            raise RuntimeError("Blender did not create the atlas UV map.")

    window = bpy.context.window
    if window:
        for area in window.screen.areas:
            if area.type == "VIEW_3D":
                region = next((r for r in area.regions if r.type == "WINDOW"), None)
                if region:
                    with bpy.context.temp_override(
                        window=window,
                        screen=window.screen,
                        area=area,
                        region=region,
                    ):
                        unwrap()
                    return
    unwrap()


def prepare_material_for_base_color_bake(material):
    """Temporarily emit a surface shader's color input so metallic shaders bake."""
    node_tree = ensure_material_nodes(material)
    nodes = node_tree.nodes
    links = node_tree.links
    outputs = [
        node for node in nodes
        if node.type == "OUTPUT_MATERIAL" and node.is_active_output
    ]
    if not outputs:
        raise RuntimeError(
            f'Material "{material.name}" has no active Material Output node.'
        )

    output = outputs[0]
    surface = output.inputs.get("Surface")
    color_input = find_surface_color_input(material)
    if color_input is None:
        raise RuntimeError(
            f'Material "{material.name}" does not connect a single supported '
            "Principled, Diffuse, Glossy, or Emission shader directly to its "
            "output. Use BAKE_MODE = 'COMBINED' for this material."
        )

    emission = nodes.new("ShaderNodeEmission")
    emission.name = "__BaseColorBakeEmission"
    emission.label = "Temporary Base Color Bake"
    color_links = list(color_input.links)
    if color_links:
        links.new(color_links[0].from_socket, emission.inputs["Color"])
    else:
        emission.inputs["Color"].default_value = color_input.default_value

    for link in list(surface.links):
        links.remove(link)
    links.new(emission.outputs["Emission"], surface)


def make_bake_target_active(material, image):
    nodes = ensure_material_nodes(material).nodes
    for node in nodes:
        node.select = False

    image_node = nodes.new("ShaderNodeTexImage")
    image_node.name = "__BakeTarget"
    image_node.label = "Bake target"
    image_node.image = image
    image_node.select = True
    nodes.active = image_node


def make_output_material(image, combined_appearance=False):
    material = bpy.data.materials.new(OUTPUT_MATERIAL_NAME)
    node_tree = ensure_material_nodes(material)
    nodes = node_tree.nodes
    nodes.clear()

    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (300, 0)
    texture = nodes.new("ShaderNodeTexImage")
    texture.location = (-300, 0)
    texture.image = image

    if combined_appearance:
        shader = nodes.new("ShaderNodeEmission")
        shader.location = (0, 0)
        texture.label = "Combined Baked Appearance"
        node_tree.links.new(texture.outputs["Color"], shader.inputs["Color"])
        node_tree.links.new(shader.outputs["Emission"], output.inputs["Surface"])
    else:
        shader = nodes.new("ShaderNodeBsdfPrincipled")
        shader.location = (0, 0)
        texture.label = "Baked Base Color Atlas"
        node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
        node_tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    return material


def linear_to_srgb(value):
    if value <= 0.0031308:
        return 12.92 * value
    return 1.055 * (value ** (1.0 / 2.4)) - 0.055


def srgb_to_linear(value):
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def sample_face_colors(image, mesh, uv_layer):
    """Estimate each face's color from the first atlas bake in sRGB space."""
    width, height = image.size
    pixels = array("f", [0.0]) * (width * height * 4)
    image.pixels.foreach_get(pixels)
    face_colors = array("f", [0.0]) * (len(mesh.polygons) * 3)

    def sample_uv(uv):
        x = min(width - 1, max(0, int(uv.x * width)))
        y = min(height - 1, max(0, int(uv.y * height)))
        offset = (y * width + x) * 4
        return tuple(
            linear_to_srgb(max(0.0, min(1.0, pixels[offset + channel])))
            for channel in range(3)
        )

    uv_data = uv_layer.data
    for polygon in mesh.polygons:
        coordinates = [uv_data[index].uv.copy() for index in polygon.loop_indices]
        if not coordinates:
            continue
        center = sum(coordinates[1:], coordinates[0].copy()) / len(coordinates)
        samples = [sample_uv(center)]
        for coordinate in coordinates:
            # Sample inside the face to avoid reading neighboring atlas pixels
            # from the edge of an island.
            samples.append(sample_uv((center + coordinate) * 0.5))

        offset = polygon.index * 3
        sample_count = len(samples)
        for channel in range(3):
            face_colors[offset + channel] = sum(
                sample[channel] for sample in samples
            ) / sample_count

    return face_colors


def mark_color_similarity_seams(mesh, face_colors, optimization_level):
    """Keep shared edges inside similar-color regions and cut the rest."""
    angle_limit = UV_ANGLE_LIMIT + (
        math.pi - UV_ANGLE_LIMIT
    ) * optimization_level / 5
    color_threshold = OPTIMIZATION_COLOR_THRESHOLDS[optimization_level]
    edge_to_polygons = {}
    edge_lookup = {
        tuple(sorted(edge.vertices)): edge
        for edge in mesh.edges
    }

    for polygon in mesh.polygons:
        for edge_key in polygon.edge_keys:
            key = tuple(sorted(edge_key))
            edge_to_polygons.setdefault(key, []).append(polygon.index)

    for edge in mesh.edges:
        edge.use_seam = False

    for key, polygon_indices in edge_to_polygons.items():
        if len(polygon_indices) < 2:
            continue

        should_cut = False
        for first_index in range(len(polygon_indices)):
            first = mesh.polygons[polygon_indices[first_index]]
            first_color_offset = first.index * 3
            for second_index in range(first_index + 1, len(polygon_indices)):
                second = mesh.polygons[polygon_indices[second_index]]
                if first.normal.angle(second.normal) > angle_limit:
                    should_cut = True
                    break

                second_color_offset = second.index * 3
                color_distance_squared = sum(
                    (
                        face_colors[first_color_offset + channel]
                        - face_colors[second_color_offset + channel]
                    ) ** 2
                    for channel in range(3)
                )
                if color_distance_squared > 3 * color_threshold ** 2:
                    should_cut = True
                    break

            if should_cut:
                break

        if should_cut:
            edge_lookup[key].use_seam = True


def unwrap_and_pack_by_color(
    obj,
    atlas_uv_name,
    source_uv_name,
    face_colors,
    optimization_level,
    flat_face_groups=None,
):
    """Pack detailed faces and stack constant-color faces into shared patches."""
    mesh = obj.data
    flat_face_groups = flat_face_groups or {}
    flat_face_indices = set(flat_face_groups)
    color_keys = sorted(set(flat_face_groups.values()))

    if optimization_level > 0 and face_colors is not None:
        mark_color_similarity_seams(mesh, face_colors, optimization_level)
        mesh.update()

    patch_pitch = max(
        2 * BAKE_MARGIN_PIXELS
        + FLAT_COLOR_PATCH_PIXELS
        + FLAT_COLOR_PATCH_GAP_PIXELS,
        1,
    )
    patch_columns = max(1, ATLAS_SIZE // patch_pitch)
    patch_rows = math.ceil(len(color_keys) / patch_columns) if color_keys else 0
    reserved_pixels = patch_rows * patch_pitch
    detail_scale = 1.0
    if color_keys:
        # Leave a padding row between flat patches and detailed UVs so bake
        # margin extension cannot bleed one region into the other.
        detail_scale = 1.0 - (
            reserved_pixels + BAKE_MARGIN_PIXELS
        ) / ATLAS_SIZE
        if detail_scale < 0.5:
            print(
                "Too many distinct constant colors for safe UV stacking; "
                "packing all faces without shared patches."
            )
            flat_face_groups = {}
            flat_face_indices.clear()
            color_keys = []
            patch_rows = 0
            detail_scale = 1.0

    set_active_uv_layer(mesh, atlas_uv_name)
    select_only([obj])
    bpy.ops.object.mode_set(mode="EDIT")
    edit_mesh = bpy.context.edit_object.data
    set_active_uv_layer(edit_mesh, atlas_uv_name)
    if flat_face_indices:
        bpy.ops.mesh.select_mode(type="FACE")
    bpy.ops.mesh.select_all(action="SELECT")

    if flat_face_indices:
        edit_bmesh = bmesh.from_edit_mesh(edit_mesh)
        edit_bmesh.faces.ensure_lookup_table()
        edit_bmesh.faces.index_update()
        for face in edit_bmesh.faces:
            face.select_set(face.index not in flat_face_indices)
        edit_bmesh.select_flush_mode()
        bmesh.update_edit_mesh(edit_mesh, loop_triangles=False, destructive=False)

    def unwrap_and_pack():
        margin = UV_PACK_MARGIN_PIXELS / ATLAS_SIZE
        result = bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=margin)
        if "FINISHED" not in result:
            raise RuntimeError("Could not unwrap the color-grouped UV regions.")
        result = bpy.ops.uv.pack_islands(margin=margin)
        if "FINISHED" not in result:
            raise RuntimeError("Could not pack the color-grouped UV islands.")

    try:
        if len(flat_face_indices) < len(mesh.polygons):
            window = bpy.context.window
            if window:
                view_area = next(
                    (area for area in window.screen.areas if area.type == "VIEW_3D"),
                    None,
                )
                if view_area:
                    region = next(
                        (region for region in view_area.regions if region.type == "WINDOW"),
                        None,
                    )
                    if region:
                        with bpy.context.temp_override(
                            window=window,
                            screen=window.screen,
                            area=view_area,
                            region=region,
                        ):
                            unwrap_and_pack()
                    else:
                        unwrap_and_pack()
                else:
                    unwrap_and_pack()
            else:
                unwrap_and_pack()
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")

    if color_keys:
        uv_layer = mesh.uv_layers.get(atlas_uv_name)
        color_indices = {color: index for index, color in enumerate(color_keys)}
        patch_radius = (FLAT_COLOR_PATCH_PIXELS * 0.5) / ATLAS_SIZE
        for polygon in mesh.polygons:
            if polygon.index in flat_face_indices:
                patch_index = color_indices[flat_face_groups[polygon.index]]
                column = patch_index % patch_columns
                row = patch_index // patch_columns
                center_x = (column + 0.5) * patch_pitch / ATLAS_SIZE
                center_y = 1.0 - (row + 0.5) * patch_pitch / ATLAS_SIZE
                loop_count = len(polygon.loop_indices)
                for loop_number, loop_index in enumerate(polygon.loop_indices):
                    angle = 2.0 * math.pi * loop_number / loop_count
                    uv_layer.data[loop_index].uv = (
                        center_x + math.cos(angle) * patch_radius,
                        center_y + math.sin(angle) * patch_radius,
                    )
            else:
                for loop_index in polygon.loop_indices:
                    uv = uv_layer.data[loop_index].uv
                    uv.x *= detail_scale
                    uv.y *= detail_scale

    set_active_uv_layer(mesh, source_uv_name)


def make_color_quantization_lut(color_steps):
    """Map each 8-bit linear channel value to a quantized sRGB color."""
    lut = array("f")
    for sample in range(256):
        linear_value = sample / 255.0
        srgb_value = linear_to_srgb(linear_value)
        quantized_srgb = round(srgb_value * (color_steps - 1)) / (color_steps - 1)
        lut.append(srgb_to_linear(quantized_srgb))
    return lut


def optimize_atlas_image(image, level):
    """Quantize baked RGB channels in chunks while preserving alpha."""
    color_steps = OPTIMIZATION_COLOR_STEPS[level]
    lut = make_color_quantization_lut(color_steps)
    width, height = image.size
    pixels = array("f", [0.0]) * (width * height * 4)
    image.pixels.foreach_get(pixels)

    rows_per_chunk = 64
    for first_row in range(0, height, rows_per_chunk):
        last_row = min(first_row + rows_per_chunk, height)
        first_pixel = first_row * width
        last_pixel = last_row * width
        for pixel in range(first_pixel, last_pixel):
            offset = pixel * 4
            for channel in range(3):
                value = max(0.0, min(1.0, pixels[offset + channel]))
                lut_index = int(value * 255.0 + 0.5)
                pixels[offset + channel] = lut[lut_index]

        progress = 90 + int(4 * last_row / height)
        yield progress, f"Merging similar colors ({last_row}/{height} rows)"

    image.pixels.foreach_set(pixels)
    image.update()


def save_atlas_image(image):
    """Save the baked PNG and report its resolved path if writing fails."""
    output_path = os.path.abspath(
        os.path.expanduser(bpy.path.abspath(OUTPUT_IMAGE))
    )
    try:
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        image.filepath_raw = output_path
        image.file_format = "PNG"
        image.save()
    except (OSError, RuntimeError) as error:
        raise RuntimeError(
            f'Could not save the atlas PNG to "{output_path}". '
            "Change OUTPUT_IMAGE near the top of the script to a writable path. "
            f"Blender reported: {error}"
        ) from error


def bake_job():
    require_object_mode()

    if BAKE_MODE not in {"BASE_COLOR", "COMBINED"}:
        raise RuntimeError('BAKE_MODE must be "BASE_COLOR" or "COMBINED".')
    if (
        not isinstance(OPTIMIZATION_LEVEL, int)
        or OPTIMIZATION_LEVEL < 0
        or OPTIMIZATION_LEVEL > 5
    ):
        raise RuntimeError("OPTIMIZATION_LEVEL must be an integer from 0 to 5.")

    source_objects = [
        obj for obj in bpy.context.selected_objects
        if (
            obj.type == "MESH"
            and obj.visible_get()
            and not obj.get("_bake_atlas_generated", False)
            and not obj.name.startswith(OUTPUT_OBJECT_NAME)
            and not obj.name.endswith("_BakeCopy")
        )
    ]
    if not source_objects:
        raise RuntimeError("Select at least one visible mesh object, then run the script again.")

    yield 5, f"Found {len(source_objects)} source mesh(es)"

    # Keep the original objects and their materials intact while creating a
    # separate working copy for conversion and baking.
    material_cache = {}
    white_material = make_white_material()
    working_objects = []

    # Pick a name not already used by any input UV map, so explicit UV Map
    # nodes in source materials keep referring to their original layers.
    existing_uv_names = {
        layer.name
        for obj in source_objects
        for layer in obj.data.uv_layers
    }
    source_uv_name = SOURCE_UV_BASE_NAME
    while source_uv_name in existing_uv_names:
        source_uv_name += "_"

    for index, source in enumerate(source_objects):
        duplicate = source.copy()
        duplicate.data = source.data.copy()
        duplicate.name = source.name + "_BakeCopy"
        duplicate["_bake_atlas_generated"] = True
        bpy.context.scene.collection.objects.link(duplicate)
        preserve_active_uv(duplicate.data, source_uv_name)

        for slot in duplicate.material_slots:
            original_material = slot.material
            slot.material = copy_material_once(original_material, material_cache)
            if slot.material is None:
                slot.material = white_material

        if len(duplicate.material_slots) == 0:
            duplicate.data.materials.append(white_material)

        working_objects.append(duplicate)
        yield 5 + int(15 * (index + 1) / len(source_objects)), (
            f"Preparing mesh copies ({index + 1}/{len(source_objects)})"
        )

    # Realize modifiers on the copies so the output represents the visible
    # evaluated geometry. The source objects are not changed.
    yield 25, "Applying modifiers to temporary copies"
    select_only(working_objects)
    bpy.ops.object.convert(target="MESH")

    yield 38, "Joining temporary copies"
    select_only(working_objects)
    if len(working_objects) > 1:
        bpy.ops.object.join()
    combined = bpy.context.view_layer.objects.active
    combined.name = OUTPUT_OBJECT_NAME
    combined.data.name = OUTPUT_OBJECT_NAME + "_Mesh"
    combined["_bake_atlas_generated"] = True
    flat_face_groups = find_flat_color_groups(combined.data)

    # Bake in world space and leave the output object with identity transforms.
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Create an initial atlas for the first bake. Face colors guide the optional
    # color grouping, while constant-color faces can later share small patches.
    yield 48, "Creating initial atlas UVs"
    atlas_uv_name = OUTPUT_UV_NAME
    existing_combined_uv_names = {
        layer.name for layer in combined.data.uv_layers
    }
    while atlas_uv_name in existing_combined_uv_names:
        atlas_uv_name += "_"
    atlas_uv = combined.data.uv_layers.new(name=atlas_uv_name, do_init=False)
    combined.data.uv_layers.active = atlas_uv

    bpy.ops.object.mode_set(mode="EDIT")
    set_active_uv_layer(bpy.context.edit_object.data, atlas_uv_name)
    smart_project_uvs()
    bpy.ops.object.mode_set(mode="OBJECT")

    atlas_uv = combined.data.uv_layers.get(atlas_uv_name)
    if atlas_uv is None or not atlas_uv.data:
        raise RuntimeError("The atlas UV map is missing or empty; no bake was saved.")
    if max((abs(item.uv.x) + abs(item.uv.y) for item in atlas_uv.data), default=0.0) < 1e-8:
        raise RuntimeError("The atlas UV map contains only zero coordinates; no bake was saved.")

    # Shader nodes that use the default UV output should still see the source
    # UVs while baking. The bake operator uses atlas_uv_name for its target.
    source_uv_layer = combined.data.uv_layers.get(source_uv_name)
    if source_uv_layer is None:
        raise RuntimeError("The original UV layer copy was lost while joining the meshes.")
    combined.data.uv_layers.active = source_uv_layer
    source_uv_layer.active_render = True

    image = bpy.data.images.new(
        name="Baked_BaseColor_Atlas",
        width=ATLAS_SIZE,
        height=ATLAS_SIZE,
        alpha=True,
        float_buffer=False,
    )

    # Every source material points its active image node at the same target.
    for material in combined.data.materials:
        if material is not None:
            if BAKE_MODE == "BASE_COLOR":
                prepare_material_for_base_color_bake(material)
            make_bake_target_active(material, image)

    yield 60, "Preparing Cycles bake targets"

    scene = bpy.context.scene
    previous_engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.samples = BAKE_SAMPLES

    bake = scene.render.bake
    # In Base Color mode the copied materials now emit their color inputs, so
    # this works for metallic materials without lighting. Combined mode needs
    # an explicit filter in Blender 5.x.
    bake_pass_filter = (
        None
        if BAKE_MODE == "BASE_COLOR"
        else {"COLOR", "DIFFUSE", "DIRECT", "INDIRECT", "EMIT", "GLOSSY", "TRANSMISSION"}
    )

    def perform_bake():
        bake_kwargs = {
            "type": "EMIT" if BAKE_MODE == "BASE_COLOR" else "COMBINED",
            "target": "IMAGE_TEXTURES",
            "use_clear": True,
            "margin": BAKE_MARGIN_PIXELS,
            "margin_type": "EXTEND",
            "uv_layer": atlas_uv_name,
        }
        if bake_pass_filter is not None:
            bake_kwargs["pass_filter"] = bake_pass_filter
        bake_result = bpy.ops.object.bake(**bake_kwargs)
        if "FINISHED" not in bake_result:
            raise RuntimeError(
                "Blender cancelled the bake. The source objects are intact; "
                "check the active UV map and material image targets."
            )

    try:
        yield 68, "Baking with Cycles (this stage can take a while)"
        perform_bake()

        if OPTIMIZATION_LEVEL > 0 or flat_face_groups:
            face_colors = None
            if OPTIMIZATION_LEVEL > 0:
                yield 73, "Sampling face colors to find similar regions"
                face_colors = sample_face_colors(image, combined.data, atlas_uv)
            yield 78, "Packing detail and stacking constant-color regions"
            unwrap_and_pack_by_color(
                combined,
                atlas_uv_name,
                source_uv_name,
                face_colors,
                OPTIMIZATION_LEVEL,
                flat_face_groups,
            )
            del face_colors
            yield 84, "Rebaking the grouped UV atlas with Cycles"
            perform_bake()
    finally:
        scene.render.engine = previous_engine

    if OPTIMIZATION_LEVEL > 0 and len(flat_face_groups) == len(combined.data.polygons):
        yield 90, f"Optimizing baked colors (level {OPTIMIZATION_LEVEL}/5)"
        for progress, message in optimize_atlas_image(image, OPTIMIZATION_LEVEL):
            yield progress, message
    elif OPTIMIZATION_LEVEL > 0:
        yield 90, "Preserving non-constant material detail without quantization"

    yield 95, "Saving optimized PNG" if OPTIMIZATION_LEVEL else "Saving baked PNG"
    save_atlas_image(image)

    # Replace the copied source materials with one portable Base Color material.
    output_material = make_output_material(
        image,
        combined_appearance=(BAKE_MODE == "COMBINED"),
    )
    combined.data.materials.clear()
    combined.data.materials.append(output_material)
    atlas_uv = combined.data.uv_layers.get(atlas_uv_name)
    combined.data.uv_layers.active = atlas_uv
    atlas_uv.active_render = True
    for polygon in combined.data.polygons:
        polygon.material_index = 0

    yield 97, "Finishing combined mesh"
    bpy.ops.object.select_all(action="DESELECT")
    combined.select_set(True)
    bpy.context.view_layer.objects.active = combined

    print("Bake complete:", combined.name)
    print("Atlas image:", image.filepath_raw)
    print("Export the selected mesh with the PNG beside it.")
    yield 100, "Bake complete"


class OBJECT_OT_bake_selected_meshes_to_atlas(bpy.types.Operator):
    """Bake selected meshes while updating Blender's status bar progress."""

    bl_idname = "object.bake_selected_meshes_to_atlas"
    bl_label = "Bake Selected Meshes to Atlas"
    bl_options = {"REGISTER", "UNDO"}

    def invoke(self, context, event):
        self._window_manager = context.window_manager
        self._workspace = context.workspace
        self._job = bake_job()
        self._window_manager.progress_begin(0, 100)
        self._timer = self._window_manager.event_timer_add(0.1, window=context.window)
        self._window_manager.modal_handler_add(self)
        self._set_progress(0, "Starting")
        return {"RUNNING_MODAL"}

    def _set_progress(self, value, message):
        self._window_manager.progress_update(value)
        if self._workspace:
            self._workspace.status_text_set(f"Texture atlas: {value}% — {message}")
        print(f"[Texture atlas {value:3d}%] {message}", flush=True)

    def _finish(self, context):
        self._window_manager.progress_end()
        if self._workspace:
            self._workspace.status_text_set(None)
        if self._timer:
            self._window_manager.event_timer_remove(self._timer)
            self._timer = None

    def modal(self, context, event):
        if event.type != "TIMER":
            return {"PASS_THROUGH"}

        try:
            value, message = next(self._job)
            self._set_progress(value, message)
            return {"RUNNING_MODAL"}
        except StopIteration:
            self._finish(context)
            return {"FINISHED"}
        except Exception as error:
            self._finish(context)
            self.report({"ERROR"}, str(error))
            print("[Texture atlas ERROR]", error, flush=True)
            return {"CANCELLED"}


def register_and_start():
    operator_name = "OBJECT_OT_bake_selected_meshes_to_atlas"
    existing_operator = getattr(bpy.types, operator_name, None)
    if existing_operator is not None:
        bpy.utils.unregister_class(existing_operator)
    bpy.utils.register_class(OBJECT_OT_bake_selected_meshes_to_atlas)
    bpy.ops.object.bake_selected_meshes_to_atlas("INVOKE_DEFAULT")


register_and_start()
