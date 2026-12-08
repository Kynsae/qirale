"""Bake selected mesh objects into one mesh and one Base Color atlas.

Run this from Blender's Scripting workspace. The source objects are left alone;
the script makes working copies, applies their modifiers, joins the copies,
creates a new UV atlas, bakes the materials' color into a PNG, and assigns one
new material to the result.
"""

import bpy


# -----------------------------------------------------------------------------
# Settings to adjust
# -----------------------------------------------------------------------------

ATLAS_SIZE = 4096
UV_ANGLE_LIMIT = 1.4835299  # 85 degrees; higher values usually create fewer islands.
UV_PACK_MARGIN_PIXELS = 16
BAKE_MARGIN_PIXELS = 16
BAKE_SAMPLES = 16
# BASE_COLOR makes a lighting-independent atlas from the primary color input
# of each material's surface shader. Set to COMBINED to bake the scene-lit
# appearance instead; that mode uses an emission shader for the result, so its
# appearance will not respond to new lighting in the same way as the originals.
BAKE_MODE = "BASE_COLOR"  # "BASE_COLOR" or "COMBINED"

# Blender's // path is relative to the current .blend file. Save the .blend
# first, or replace this with an absolute path such as r"C:\\exports\\atlas.png".
OUTPUT_IMAGE = "//baked_atlas.png"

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
    linked_shader = surface.links[0].from_node if surface.links else None
    supported = {"BSDF_PRINCIPLED", "BSDF_DIFFUSE", "BSDF_GLOSSY", "EMISSION"}

    if linked_shader and linked_shader.type in supported:
        shader = linked_shader
    else:
        principled_nodes = [node for node in nodes if node.type == "BSDF_PRINCIPLED"]
        if len(principled_nodes) == 1:
            shader = principled_nodes[0]
        else:
            raise RuntimeError(
                f'Material "{material.name}" does not connect a single supported '
                "Principled, Diffuse, Glossy, or Emission shader directly to its "
                "output. Use BAKE_MODE = 'COMBINED' for this material."
            )

    color_input = shader.inputs.get("Base Color") or shader.inputs.get("Color")
    if color_input is None:
        raise RuntimeError(
            f'Could not find a color input on the surface shader in "{material.name}".'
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


def bake_job():
    require_object_mode()

    if BAKE_MODE not in {"BASE_COLOR", "COMBINED"}:
        raise RuntimeError('BAKE_MODE must be "BASE_COLOR" or "COMBINED".')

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
    bpy.ops.object.join()
    combined = bpy.context.view_layer.objects.active
    combined.name = OUTPUT_OBJECT_NAME
    combined.data.name = OUTPUT_OBJECT_NAME + "_Mesh"
    combined["_bake_atlas_generated"] = True

    # Bake in world space and leave the output object with identity transforms.
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Smart UV Project creates a non-overlapping atlas for the joined mesh.
    # Keep the common copy of the original active UVs for evaluating materials.
    yield 48, "Creating atlas UVs"
    atlas_uv = combined.data.uv_layers.new(name=OUTPUT_UV_NAME, do_init=False)
    combined.data.uv_layers.active = atlas_uv

    bpy.ops.object.mode_set(mode="EDIT")
    smart_project_uvs()
    bpy.ops.object.mode_set(mode="OBJECT")

    atlas_uv = combined.data.uv_layers.get(OUTPUT_UV_NAME)
    if atlas_uv is None or not atlas_uv.data:
        raise RuntimeError("The atlas UV map is missing or empty; no bake was saved.")
    if max((abs(item.uv.x) + abs(item.uv.y) for item in atlas_uv.data), default=0.0) < 1e-8:
        raise RuntimeError("The atlas UV map contains only zero coordinates; no bake was saved.")

    # Shader nodes that use the default UV output should still see the source
    # UVs while baking. The bake operator uses OUTPUT_UV_NAME for its target.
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

    try:
        yield 68, "Baking with Cycles (this stage can take a while)"
        bake_kwargs = {
            "type": "EMIT" if BAKE_MODE == "BASE_COLOR" else "COMBINED",
            "target": "IMAGE_TEXTURES",
            "use_clear": True,
            "margin": BAKE_MARGIN_PIXELS,
            "margin_type": "EXTEND",
            "uv_layer": OUTPUT_UV_NAME,
        }
        if bake_pass_filter is not None:
            bake_kwargs["pass_filter"] = bake_pass_filter
        bake_result = bpy.ops.object.bake(**bake_kwargs)
        if "FINISHED" not in bake_result:
            raise RuntimeError(
                "Blender cancelled the bake. The source objects are intact; "
                "check the active UV map and material image targets."
            )
    finally:
        scene.render.engine = previous_engine

    image.filepath_raw = bpy.path.abspath(OUTPUT_IMAGE)
    image.file_format = "PNG"
    yield 92, "Saving baked PNG"
    image.save()

    # Replace the copied source materials with one portable Base Color material.
    output_material = make_output_material(
        image,
        combined_appearance=(BAKE_MODE == "COMBINED"),
    )
    combined.data.materials.clear()
    combined.data.materials.append(output_material)
    atlas_uv = combined.data.uv_layers.get(OUTPUT_UV_NAME)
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
