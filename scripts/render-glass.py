"""Offline glass studio for Codex Moyu. Requires bpy 5.1.2 (Python 3.13).

python scripts/render-glass.py art --device OPTIX --samples 128 --scale 2
The interface supplies the fish, bubbles, lighting response and typography.
No image inputs, application files or network access are needed to render.
"""
import argparse
from math import cos, exp, pi, sin
from pathlib import Path

import bpy
from mathutils import Vector


def arguments():
    cmd = argparse.ArgumentParser()
    cmd.add_argument("folder", type=Path)
    cmd.add_argument("--device", default="CPU", choices=["CPU", "CUDA", "OPTIX"])
    cmd.add_argument("--samples", type=int, default=128)
    cmd.add_argument("--scale", type=int, default=2)
    return cmd.parse_args()


def color(code):
    def channel(a):
        return a / 12.92 if a <= 0.04045 else ((a + 0.055) / 1.055) ** 2.4
    return [channel(int(code[i:i + 2], 16) / 255) for i in (0, 2, 4)] + [1.0]


def studio(dark):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = 688 * args.scale
    scene.render.resolution_y = 250 * args.scale
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 100
    scene.render.dither_intensity = 0
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 16
    scene.cycles.diffuse_bounces = 1
    scene.cycles.transmission_bounces = 12
    scene.cycles.glossy_bounces = 8
    scene.cycles.seed = 47
    scene.view_settings.view_transform = "Standard"
    if args.device != "CPU":
        devices = bpy.context.preferences.addons["cycles"].preferences
        devices.compute_device_type = args.device
        devices.get_devices()
        for device in devices.devices:
            device.use = device.type == args.device
        enabled = [d.name for d in devices.devices if d.use]
        if not enabled:
            raise RuntimeError("No GPU for " + args.device)
        print("Device", args.device, enabled, flush=True)
        scene.cycles.device = 'GPU'
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = color("45332F" if dark else "F6CEB2")
    cam = bpy.data.objects.new("Ortho", bpy.data.cameras.new("Ortho"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.type, cam.data.ortho_scale = "ORTHO", 688
    cam.data.clip_end = 3500
    cam.location = (115, -1100, 0)
    cam.rotation_euler = (pi / 2, 0, 0)
    return scene


def material(name, kind):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    node = tree.nodes.new(kind)
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(node.outputs[0], out.inputs["Surface"])
    return mat, node


def card(name, center, size, tint, energy=1.0, target=(250, 0, 0)):
    """Large luminous cards make long reflections rather than pin lights."""
    mat, node = material(name, "ShaderNodeEmission")
    node.inputs["Color"].default_value = color(tint)
    node.inputs["Strength"].default_value = energy
    bpy.ops.mesh.primitive_plane_add(size=2, location=center)
    plane = bpy.context.object
    plane.name = name
    plane.visible_camera = name == "Silk"
    plane.scale = (*[x / 2 for x in size], 1)
    plane.rotation_euler = (Vector(target) - plane.location).to_track_quat('Z', 'Y').to_euler()
    plane.data.materials.append(mat)
    return mat, node


def backdrop(dark):
    mat, emission = card("Silk", (224, 440, 0), (1380, 660), "FFFFFF", target=(224, 0, 0))
    tree = mat.node_tree
    coord = tree.nodes.new("ShaderNodeTexCoord")
    dist = tree.nodes.new("ShaderNodeVectorMath")
    dist.operation = "DISTANCE"
    dist.inputs[1].default_value = (.58, .39, 0)
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    colors = ramp.color_ramp
    colors.interpolation = "B_SPLINE"
    colors.elements[0].color = color("98553D" if dark else "EDA67D")
    colors.elements[1].color = color("372A25" if dark else "F9EFE6")
    for t, light, shade in [(.14, "FAC4A2", "6F422F"), (.26, "FFF4E7", "49362B"),
                            (.41, "F4E6D9", "49372D"), (.62, "FFFCF9", "352827")]:
        colors.elements.new(t).color = color(shade if dark else light)
    tree.links.new(coord.outputs["UV"], dist.inputs[0])
    tree.links.new(dist.outputs["Value"], ramp.inputs[0])
    tree.links.new(ramp.outputs["Color"], emission.inputs["Color"])
    power = .55 if dark else 1
    card("Key", (-60, -350, 270), (1200, 58), "FFF9F2", 4 * power)
    card("Rim", (346, 275, 215), (1070, 31), "FFFDFC", 5 * power)
    card("Soft top", (250, 0, 330), (940, 195), "FFF9EE", 1.7 * power)
    card("Lower bounce", (140, -212, -253), (900, 128), "F09A63", 1.25 * power)
    card("Strip", (400, 128, -282), (850, 19), "FFF3E9", 4 * power)
    card("Left strip", (-438, 40, 148), (42, 640), "FFF8F4", 1.65 * power)
    card("Right bounce", (620, 30, 0), (350, 870), "F9AA7F", .95 * power)
    card("Front", (234, -540, 0), (1400, 300), "574136" if dark else "FFE5CF", target=(234, 0, 0))


def wave(name, center, thickness, height, crest, tint, twist):
    # Sweep a closed, gently twisted, elliptical meniscus through the scene.
    # Orthographic camera space is in design points. Cycles traces both faces.
    mat, glass = material(name, "ShaderNodeBsdfGlass")
    glass.inputs["Color"].default_value = color(tint)
    glass.inputs["IOR"].default_value = 1.405
    glass.inputs["Roughness"].default_value = .052
    points, faces = [], []
    rings, steps = 480, 128
    for i in range(rings + 1):
        x = -465 + i * 1230 / rings
        t = twist + x / 77
        size = thickness * (1 + .24 * cos(t))
        lip = crest(x)
        h = height * (1 + .19 * sin(t))
        for j in range(steps):
            a = 2 * pi * j / steps
            y = center + size * sin(a) + 15 * sin(t)
            z = 113 - lip - h * (1 - cos(a)) + 14 * sin(2 * a) * sin(t)
            points.append((x, y, z))
            if i:
                p, q = i * steps + j, i * steps + (j + 1) % steps
                faces.append((p - steps, p, q, q - steps))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    mesh.materials.append(mat)


def render(dark):
    scene = studio(dark)
    backdrop(dark)
    wave("Honey", 134, 69, 144,
         lambda x: 223 - 100 * exp(-((x + 295) / 169)**2) - 49 * exp(-((x + 51) / 78)**2)
         - 89 * exp(-((x - 166) / 116)**2) - 207 * exp(-((x - 521) / 180)**2),
         "FFFBF8" if dark else "FFF9F2", 1.2)
    wave("Apricot", -100, 74, 106,
         lambda x: 252 - 105 * exp(-((x + 306) / 176)**2) - 43 * exp(-((x + 16) / 91)**2)
         - 61 * exp(-((x - 136) / 130)**2) - 144 * exp(-((x - 493) / 182)**2),
         "FFFDF7" if dark else "FFF7EE", 4.5)
    name = "tide-night.png" if dark else "tide.png"
    scene.render.filepath = str((args.folder / name).resolve())
    bpy.ops.render.render(write_still=True)
    print("Rendered", name, flush=True)


args = arguments()
args.folder.mkdir(parents=True, exist_ok=True)
render(False)
render(True)
