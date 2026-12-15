"""Codex Moyu — original clay character rig and offline Cycles renderer.

Developer tool, never invoked by the desktop app. Python 3.13 + bpy 5.1.2.
python render-fish.py frames --device OPTIX --samples 48 --size 576 --frames 72
Use --device CPU for a machine without an NVIDIA GPU, --only 0 18 36 for previews.
"""
import argparse
import math
from math import cos, sin, pi, radians, copysign
from pathlib import Path

import bpy
from mathutils import Vector


def arguments():
    opts = argparse.ArgumentParser()
    opts.add_argument("folder", type=Path)
    opts.add_argument("--device", default="CPU", choices=["CPU", "CUDA", "OPTIX"])
    opts.add_argument("--samples", type=int, default=48)
    opts.add_argument("--size", type=int, default=432)
    opts.add_argument("--frames", type=int, default=72)
    opts.add_argument("--only", type=int, nargs="+")
    return opts.parse_args()


args = arguments()
args.folder.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.resolution_x = args.size
scene.render.resolution_y = args.size * 3 // 4
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.film_transparent = True
scene.render.use_persistent_data = True
scene.render.fps = 24
scene.render.use_file_extension = True
scene.cycles.samples = args.samples
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 3
scene.cycles.glossy_bounces = 3
scene.cycles.seed = 12
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -0.24
if args.device != "CPU":
    preferences = bpy.context.preferences.addons["cycles"].preferences
    preferences.compute_device_type = args.device
    preferences.get_devices()
    for dev in preferences.devices:
        dev.use = dev.type == args.device
    names = [d.name for d in preferences.devices if d.use]
    if not names:
        raise RuntimeError("No GPU was available for " + args.device)
    print("Device", args.device, names)
    scene.cycles.device = 'GPU'


def color(hexcode):
    def linear(v):
        return v / 12.92 if v < 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return [linear(int(hexcode[i:i+2], 16) / 255) for i in (0, 2, 4)] + [1.0]


def material(name, hexcode, rough=0.47, metal=0.0, coat=0.0, clay=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    for prop, value in [("Base Color", color(hexcode)), ("Roughness", rough), ("Metallic", metal),
                        ("Coat Weight", coat), ("Coat Roughness", 0.27)]:
        bsdf.inputs[prop].default_value = value
    if clay:
        # Subtle unglazed ceramic grain in object space, stable between frames.
        coord = tree.nodes.new('ShaderNodeTexCoord')
        noise = tree.nodes.new('ShaderNodeTexNoise')
        noise.inputs["Scale"].default_value = 86
        noise.inputs["Detail"].default_value = 2.0
        bump = tree.nodes.new('ShaderNodeBump')
        bump.inputs["Strength"].default_value = 0.14
        bump.inputs["Distance"].default_value = 0.008
        tree.links.new(coord.outputs['Generated'], noise.inputs['Vector'])
        tree.links.new(noise.outputs['Fac'], bump.inputs['Height'])
        tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


apricot = material("Burnished apricot", "E47C42", .45, clay=True)
tangerine = material("Fired sienna", "C15832", .53, clay=True)
cream = material("Oat milk", "FFE3B9", .53, clay=True)
ochre = material("Fin accent", "F8AC68", .47)
blush = material("Warm cheeks", "D85432", .61)
coffee = material("Espresso", "39271F", .40)
frames = material("Tortoiseshell", "472A20", .31, coat=.16)
cushion = material("Suede", "684736", .64, clay=True)
leather = material("Ear band", "513A2F", .48)
lens = material("Smoked glass", "251E22", .19, .14, .36)
champagne = material("Brushed bronze", "CE915B", .30, .61)
shell = material("Headset ceramic", "F0D4B0", .35, coat=.11)
light = material("Porcelain seam", "FFE6CA", .40)
pin = material("Bronze pin", "F4CA8A", .27, .55)


def empty(name, parent=None, loc=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    obj.location, obj.parent = loc, parent
    return obj


def obj_mesh(name, verts, faces, mat, parent, loc=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location, obj.parent = loc, parent
    obj.data.materials.append(mat)
    for f in mesh.polygons:
        f.use_smooth = True
    return obj


def oval(name, loc, radius, mat, parent, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=56, ring_count=28, radius=1)
    obj = bpy.context.object
    obj.name, obj.parent = name, parent
    obj.location, obj.scale, obj.rotation_euler = loc, radius, rot
    obj.data.materials.append(mat)
    for face in obj.data.polygons:
        face.use_smooth = True
    return obj


def tube(name, points, radius, mat, parent, caps=True):
    spline = bpy.data.curves.new(name, "CURVE")
    spline.dimensions = "3D"
    spline.resolution_u = 12
    spline.bevel_depth = radius
    spline.bevel_resolution = 5
    spline.use_fill_caps = True
    bezier = spline.splines.new('BEZIER')
    bezier.bezier_points.add(len(points)-1)
    for point, pos in zip(bezier.bezier_points, points):
        point.co = pos
        point.handle_left_type = 'AUTO'
        point.handle_right_type = 'AUTO'
    obj = bpy.data.objects.new(name, spline)
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.data.materials.append(mat)
    if caps:
        for pos in [points[0], points[-1]]:
            oval(name+" end", pos, (radius,)*3, mat, parent)
    return obj


def disc(name, loc, r, length, mat, parent, bevel=.03):
    bpy.ops.mesh.primitive_cylinder_add(vertices=80, radius=r, depth=length)
    obj = bpy.context.object
    obj.name, obj.parent, obj.location = name, parent, loc
    obj.rotation_euler = (0, pi/2, 0)
    obj.data.materials.append(mat)
    for face in obj.data.polygons:
        face.use_smooth = len(face.vertices) == 4
    modifier = obj.modifiers.new(name="Rounded edge", type='BEVEL')
    modifier.width = bevel
    modifier.segments = 6
    modifier.harden_normals = True
    obj.modifiers.new(name="Polished normals", type='WEIGHTED_NORMAL')
    return obj


def glasses(name, coords, width, height, depth, mat, parent):
    # Superelliptic sections make a gently beveled, rounded acetate frame.
    verts, faces = [], []
    n = 80
    power = lambda a: copysign(abs(a)**.63, a)
    for scale, y in ((.01,-.57),(.68,-.55),(.91,-.5),(.97,-.41),(1,-.16),(1,.16),(.97,.41),(.91,.5),(.01,.55)):
        for i in range(n):
            a = 2*pi*i/n
            h = power(sin(a))
            x = scale*power(cos(a))*(1 + h*.087)
            verts.append((width*x*.5, y*depth, height*h*scale*.5))
    for i in range(len(verts)-n):
        right = (i//n)*n + (i+1)%n
        faces.append((i, i+n, right+n, right))
    faces.extend([tuple(range(n)), tuple(reversed(range(len(verts)-n, len(verts))))])
    return obj_mesh(name, verts, faces, mat, parent, coords)


def body(parent):
    verts, faces = [], []
    n, steps, seam = 128, 72, 25
    for j in range(steps+1):
        for i in range(n):
            a = 2*pi*i/n
            cutoff = -.42 + .065*cos(a) + .022*sin(4*a)
            b = -pi/2 + (cutoff+pi/2)*j/seam if j <= seam else cutoff + (pi/2-cutoff)*(j-seam)/(steps-seam)
            x, y, z = sin(a)*cos(b), -cos(a)*cos(b), sin(b)
            taper = 1 - .17*y - .06*y*y
            verts.append((x*.91*taper, y*1.23, z*.87*taper + .015*y))
    for i in range(n*steps):
        right = (i//n)*n + (i+1)%n
        faces.append((i, right, right+n, i+n))
    obj = obj_mesh("Moyu body", verts, faces, apricot, parent)
    obj.data.materials.append(cream)
    for face in obj.data.polygons:
        if face.index < seam*n:
            face.material_index = 1


def tail_blade(parent):
    # A forked, rounded outline with a soft convex section across the thickness.
    curve = [(.03, .153), (.31, .217), (.61, .45), (.84, .554), (.978, .486),
             (.961, .279), (.862, .092), (.854, 0), (.862, -.092), (.961, -.279),
             (.978, -.486), (.84, -.554), (.61, -.45), (.31, -.217), (.03, -.153), (-.09, 0)]
    p = [Vector(x) for x in curve]
    edge = []
    for i in range(len(p)):
        p0, p1, p2, p3 = [p[j % len(p)] for j in [i-1,i,i+1,i+2]]
        for k in range(6):
            t = k/6
            edge.append(.5*((2*p1) + (p2-p0)*t + (2*p0-5*p1+4*p2-p3)*t**2 + (3*p1-p0-3*p2+p3)*t**3))
    n, rings = len(edge), 56
    verts, faces = [], []
    for j in range(rings+1):
        a = pi*j/rings
        for y,z in edge:
            verts.append((.18*cos(a), .47+(y-.47)*sin(a), z*sin(a)))
    for i in range(n*rings):
        right = (i//n)*n+(i+1)%n
        faces.append((i, right, right+n, i+n))
    return obj_mesh("Fluted tail", verts, faces, tangerine, parent)


fish = empty("Moyu")
body(fish)
tail = empty("Fan tail", fish, (0, 1.047, 0))
fins = []
tail_blade(tail)
for sign in [-1, 1]:
    tube("Soft tail ray", [(.168, .51, sign*.106), (.154, .652, sign*.189), (.124, .784, sign*.293)],
         .020, ochre, tail)
    fin = empty("Pectoral", fish, (.70*sign, .27, -.27))
    fins.append(fin)
    oval("Pectoral fin", (.105*sign, .18, 0), (.157, .34, .164), tangerine, fin, (-.21, 0, -.33*sign))
    oval("Ventral fin", (.24*sign, .47, -.67), (.089, .24, .127), ochre, fish, (-.42, 0, 0))
    if sign > 0:
        oval("Cheek", (.55, -1.009, -.235), (.136, .024, .061), blush, fish, (.18, 0, .71))
    eye = empty("Sunglasses", fish, (.436*sign, -1.137, .118))
    eye.rotation_euler = (-.055, 0, sign*.33)
    glasses("Acetate", (0, 0, 0), .795, .552, .17, frames, eye)
    glasses("Lens", (0, -.074, .005), .673, .437, .091, lens, eye)
    oval("Rivet", (.342*sign, -.081, .136), (.026,.02,.026), pin, eye)
    tube("Temple", [(.81*sign,-.98,.20), (.885*sign,-.65,.195), (.884*sign,-.25,.16)], .052, frames, fish)
    disc("Padding", (.901*sign,-.02,.068), .384, .19, cushion, fish, .079)
    disc("Bronze trim", (.991*sign,-.02,.068), .373, .075, champagne, fish, .032)
    disc("Earpiece", (1.065*sign,-.02,.068), .343, .17, shell, fish, .082)
    disc("Inset", (1.155*sign,-.02,.068), .223, .019, champagne, fish, .009)
    disc("Inlay", (1.163*sign,-.02,.068), .202, .022, apricot, fish, .01)
    for idx in [-1,0,1]:
        v = .08 if idx == 0 else .04
        tube("Equalizer", [(1.178*sign, -.02+idx*.064, .068-v), (1.178*sign, -.02+idx*.064, .068+v)], .019, light, fish)
tube("Bridge", [(-.125,-1.234,.183),(0,-1.255,.201),(.125,-1.234,.183)], .055, frames, fish)
tube("Smile", [(-.139,-1.194,-.212),(-.08,-1.184,-.264),(0,-1.18,-.279),
              (.08,-1.184,-.264),(.139,-1.194,-.212)], .026, coffee, fish)
oval("Dorsal fin", (0,.658,.705), (.165,.411,.257), tangerine, fish, (-.16,0,0))
for radius, thickness, mat, off in [(1.00,.106,leather,0),(1.05,.042,champagne,-.072)]:
    tube("Headband", [(radius*cos(a*pi/16), -.03+off, .082+radius*sin(a*pi/16)) for a in range(17)], thickness, mat, fish, False)

scene.world = bpy.data.worlds.new('Warm studio')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = color("FFF5ED")
scene.world.node_tree.nodes['Background'].inputs[1].default_value = .55


def area(name, loc, width, height, energy, tint="FFF9F5"):
    source = bpy.data.lights.new(name, 'AREA')
    source.energy = energy
    source.shape = 'RECTANGLE'
    source.size, source.size_y = width, height
    source.color = color(tint)[:3]
    obj = bpy.data.objects.new(name, source)
    scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


area("Softbox", (-3.5,-4.0,5.5), 4, 4, 610)
area("Sand bounce", (3,-4,1.2), 3.5, 4.5, 255, "FFE5C9")
area("Rim", (1.5,3.0,4.0), 3.1, 3.5, 685, "FFDBB3")
area("Strip", (-4,-2,2.1), .55, 4.8, 130)
camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
scene.collection.objects.link(camera)
camera.location = (0,-12,1.88)
camera.rotation_euler = (Vector((0,0,.13))-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.type = 'ORTHO'
camera.data.ortho_scale = 3.84
scene.camera = camera


def pose(index):
    a = 2*pi*index/args.frames
    # Pitch leads the vertical displacement. The tail and paired fins lag the
    # body, so the silhouette and reflections genuinely change in three dimensions.
    fish.location = (-.153 + .034*sin(a-.42), 0, .098*sin(a))
    fish.rotation_euler = (radians(-3.2-3.1*cos(a)), radians(2.8*sin(a+.34)), radians(-44.2+3.1*sin(a-.74)))
    tail.rotation_euler = (radians(4*sin(a+.65)), radians(5.5*cos(2*a)), radians(8.5*sin(2*a-.85)))
    for i, fin in enumerate(fins):
        side = i*2-1
        fin.rotation_euler = (radians(10.2*cos(2*a+.38)), radians(9*sin(a)*side), radians(11*sin(2*a+.19)*side))


for frame in (args.only or range(args.frames)):
    pose(frame)
    scene.render.filepath = str((args.folder / ("fish-%03d.png" % frame)).resolve())
    bpy.ops.render.render(write_still=True)
    print("Rendered", frame, flush=True)
