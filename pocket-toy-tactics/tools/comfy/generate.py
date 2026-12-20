#!/usr/bin/env python3
"""Pocket Toy Tactics - regenerate every game image with a local ComfyUI.

Run on the PC where ComfyUI is running (default http://127.0.0.1:8188):

    python pocket-toy-tactics/tools/comfy/generate.py --list            # show what ComfyUI has installed
    python pocket-toy-tactics/tools/comfy/generate.py                   # generate everything, auto-picked model
    python pocket-toy-tactics/tools/comfy/generate.py --only characters # or: keyart, boards, cover
    python pocket-toy-tactics/tools/comfy/generate.py --ckpt sd_xl_base_1.0.safetensors
    python pocket-toy-tactics/tools/comfy/generate.py --unet flux1-krea-dev.safetensors
    python pocket-toy-tactics/tools/comfy/generate.py --workflow my_workflow_api.json

Then rebuild the game:  python pocket-toy-tactics/web/build.py
(and push: GitHub Actions rebuilds the Android APK).

Model selection, in order: --workflow (any ComfyUI workflow exported with "Save (API)", using the placeholders
{{PROMPT}} {{NEGATIVE}} {{WIDTH}} {{HEIGHT}} {{SEED}} {{NAME}}), --unet (FLUX-style diffusion model + text
encoders + VAE), --ckpt (SD 1.5 / SDXL checkpoint), otherwise the first FLUX-style model found, otherwise the
first checkpoint (SDXL preferred).

Outputs: raw images in web/assets/generated/, game-ready files in web/assets/ (characters, keyart, cover)
and web/assets/boards/ (one backdrop per terrain). Needs Pillow for the game-ready files (pip install pillow).
Standard library only otherwise.
"""
import argparse
import json
import os
import random
import sys
import time
import urllib.parse
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.normpath(os.path.join(HERE, "..", "..", "web"))
ASSETS = os.path.join(WEB, "assets")
RAW = os.path.join(ASSETS, "generated")

STYLE = ("premium stylized 3D animated toy look, glossy painted plastic, rounded exaggerated shapes, "
         "hand-painted texture, soft warm studio lighting, original character, no text, no logo, no watermark")
NEGATIVE = "text, letters, logo, watermark, signature, blurry, lowres, deformed, extra limbs, realistic photo of a person, scary, gore"

CHARACTERS = {
    "skully": "Bloup, a tiny cute green jelly alien with a springy antenna, peeking with a huge grin out of an oversized wooden toy crate full of colorful toy pieces, plain flat pastel mint background",
    "captain": "Sergent Ressort, a proud little wind-up tin soldier with a giant golden winding key in his back, a whistle in his mouth, rosy cheeks, pointing forward, plain flat pastel orange background",
    "mastok": "Grizzbloc, a huge chunky brown teddy bear bruiser with tiny legs, enormous shoulders and red boxing gloves, stitched patches, goofy determined frown, plain flat pastel sand beige background",
    "crochet": "Zip-Zap, a cheerful teal frog toy with big bulging eyes and a metal spring coil under its feet, caught mid-jump, plain flat pastel sky blue background",
    "xb42": "Pif-Pof, a small round retro robot of colorful plastic with a transparent water tank on its back and a chunky water pistol arm, mischievous LED eyes, plain flat pastel lavender background",
    "star": "Paillette, a glamorous little toy rocket diva with fins, star-shaped sunglasses and a sparkly pink cape, confident pose, glitter, plain flat pastel pink background",
    "roxy": "Mamie Brique, a sturdy grandmother built from colorful toy construction bricks, grey brick hair bun, round glasses, handbag, fists on hips, warm smile, plain flat pastel tomato red background",
    "kwak": "Cameleo, a mischievous chameleon toy with a big curly spiral tail, rainbow color-shifting skin, one eye winking, plain flat pastel lime green background",
}
CHARACTER_TEMPLATE = ("Collectible miniature toy figurine for a whimsical tabletop game: {}. Front three-quarter view, "
                      "full body centered, standing on a small round plastic base, " + STYLE)

BOARD_TEMPLATE = ("Top-down orthographic view of a handcrafted miniature toy diorama playmat, portrait format: {}. "
                  "Decorative details only along the outer border; the large central area is calm, evenly lit and low-detail "
                  "so game pieces can be placed on top. No roads, no paths, no tiles, no circles, no squares, no characters. " + STYLE)
BOARDS = {
    "castle_plain": "a sunny fairy-tale castle meadow with tiny toy castles, round trees, flower bushes and flags; soft green lawn in the middle",
    "tropical_pool": "a tropical swimming pool with inflatable rings, towels and potted palms on sandy tiles; calm turquoise water in the middle",
    "cloud_city": "a pastel city floating in the clouds with lavender towers, balloons and rainbow bits; fluffy lilac clouds in the middle",
    "volcano_jungle": "a volcanic toy jungle with palm trees, giant leaves, glowing lava pools and a small cartoon volcano; dark green moss in the middle",
    "cursed_graveyard": "a cute spooky graveyard at dusk with cartoon tombstones, glowing pumpkins, twisted toy trees and lanterns; blue-green grass in the middle",
    "pirate_sea": "a pirate archipelago with tiny toy ships, sandy islands with palm trees, treasure chests and rocks; deep blue ocean in the middle",
    "metalx_station": "a retro toy space station with riveted panels, antennas, blinking lights, pipes and a toy rocket; slate grey-blue metal floor in the middle",
    "battlefield": "a sandbox beach with toy buckets and spades, seashells, starfish and little sand castles; smooth warm sand in the middle",
    "toy_train": "a wooden toy train countryside with little wooden houses, round trees, a toy locomotive and tunnels; spring-green felt meadow in the middle",
    "bouncy_fair": "a cheerful toy funfair with striped tents, a tiny carousel, balloons, bouncy castles and candy carts; soft peach ground in the middle",
}
KEYART = ("Key art for an original whimsical tabletop strategy game about living toys: a colorful miniature toy battlefield diorama "
          "seen from above at a three-quarter angle, round bases linked by winding paths, a blue toy fortress at the bottom and a "
          "red toy fortress at the top, cute toy figurines (tin soldier, teddy bear boxer, spring frog, brick grandmother, jelly "
          "alien) facing off playfully, warm sunny lighting, soft shadows, " + STYLE)
COVER = ("Wide cover illustration for an original whimsical tabletop toy strategy game: a colorful miniature toy battlefield diorama "
         "with round bases linked by winding paths, a blue toy fortress on the left and a red toy fortress on the right, cute toy "
         "figurines facing off playfully, warm sunny light, " + STYLE)


# ---------------------------------------------------------------------------------------------- ComfyUI API

class Comfy:
    def __init__(self, url):
        self.url = url.rstrip("/")
        self.client = str(uuid.uuid4())

    def get(self, path):
        with urllib.request.urlopen(self.url + path, timeout=60) as r:
            return r.read()

    def json(self, path):
        return json.loads(self.get(path))

    def choices(self, node, field):
        try:
            info = self.json("/object_info/" + node)[node]["input"]
            spec = info.get("required", {}).get(field) or info.get("optional", {}).get(field)
            values = spec[0] if spec else []
            if isinstance(values, str) and len(spec) > 1 and isinstance(spec[1], dict):  # newer "COMBO" form
                values = spec[1].get("options", [])
            return list(values) if isinstance(values, list) else []
        except Exception:
            return []

    def run(self, graph, timeout=900):
        data = json.dumps({"prompt": graph, "client_id": self.client}).encode()
        req = urllib.request.Request(self.url + "/prompt", data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                pid = json.loads(r.read())["prompt_id"]
        except urllib.error.HTTPError as e:
            raise RuntimeError("ComfyUI refused the workflow: " + e.read().decode(errors="replace")[:1500])
        start = time.time()
        while time.time() - start < timeout:
            hist = self.json("/history/" + pid)
            if pid in hist:
                entry = hist[pid]
                status = entry.get("status", {})
                if status.get("status_str") == "error":
                    raise RuntimeError("ComfyUI error: " + json.dumps(status.get("messages", []))[:1500])
                for out in entry.get("outputs", {}).values():
                    for img in out.get("images", []):
                        q = urllib.parse.urlencode({"filename": img["filename"], "subfolder": img.get("subfolder", ""), "type": img.get("type", "output")})
                        return self.get("/view?" + q)
                if status.get("completed"):
                    raise RuntimeError("Workflow finished without an image output (add a SaveImage node).")
            time.sleep(1.5)
        raise RuntimeError("Timed out waiting for ComfyUI")


def checkpoint_graph(ckpt, prompt, negative, w, h, seed, name, steps, cfg):
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": ckpt}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["1", 1]}},
        "4": {"class_type": "EmptyLatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "5": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": steps, "cfg": cfg, "sampler_name": "dpmpp_2m",
                                                   "scheduler": "karras", "denoise": 1.0, "model": ["1", 0],
                                                   "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0]}},
        "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveImage", "inputs": {"filename_prefix": "ptt_" + name, "images": ["6", 0]}},
    }


def flux_graph(unet, clip_t5, clip_l, vae, prompt, w, h, seed, name, steps, guidance):
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": unet, "weight_dtype": "default"}},
        "2": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": clip_t5, "clip_name2": clip_l, "type": "flux"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": vae}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["2", 0]}},
        "5": {"class_type": "FluxGuidance", "inputs": {"guidance": guidance, "conditioning": ["4", 0]}},
        "6": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["4", 0]}},
        "7": {"class_type": "EmptySD3LatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "8": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": steps, "cfg": 1.0, "sampler_name": "euler",
                                                   "scheduler": "simple", "denoise": 1.0, "model": ["1", 0],
                                                   "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["7", 0]}},
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["3", 0]}},
        "10": {"class_type": "SaveImage", "inputs": {"filename_prefix": "ptt_" + name, "images": ["9", 0]}},
    }


def template_graph(path, prompt, negative, w, h, seed, name):
    text = open(path, encoding="utf-8").read()
    for key, val in (("{{PROMPT}}", prompt), ("{{NEGATIVE}}", negative), ("{{NAME}}", "ptt_" + name)):
        text = text.replace(key, json.dumps(val)[1:-1])
    for key, val in (("{{WIDTH}}", w), ("{{HEIGHT}}", h), ("{{SEED}}", seed)):
        text = text.replace('"' + key + '"', str(val)).replace(key, str(val))
    return json.loads(text)


def pick(options, *needles, exclude=()):
    for n in needles:
        for o in options:
            low = o.lower()
            if n in low and not any(x in low for x in exclude):
                return o
    return None


class Generator:
    def __init__(self, comfy, args):
        self.c, self.a = comfy, args
        self.mode = None
        if args.workflow:
            self.mode = "workflow"
            return
        unets = comfy.choices("UNETLoader", "unet_name")
        ckpts = comfy.choices("CheckpointLoaderSimple", "ckpt_name")
        unet = args.unet or (None if args.ckpt else pick(unets, "krea", "flux", "schnell"))
        if unet:
            clips = comfy.choices("DualCLIPLoader", "clip_name1")
            vaes = comfy.choices("VAELoader", "vae_name")
            self.flux = (unet, args.t5 or pick(clips, "t5xxl", "t5"), args.clip_l or pick(clips, "clip_l"), args.vae or pick(vaes, "ae.", "flux", "ae"))
            if None in self.flux:
                sys.exit("FLUX-style model %s found but missing text encoders/VAE (t5xxl, clip_l, ae). Found: clips=%s vaes=%s" % (unet, clips, vaes))
            self.mode = "flux"
            self.steps = args.steps or (4 if "schnell" in unet.lower() else 24)
        else:
            ckpt = args.ckpt or pick(ckpts, "xl", "sdxl", "pony", "illustrious") or (ckpts[0] if ckpts else None)
            if not ckpt:
                sys.exit("No model found in ComfyUI (models/checkpoints or models/diffusion_models). Install one, or pass --workflow.")
            self.ckpt = ckpt
            self.mode = "ckpt"
            self.steps = args.steps or 28
        print("Model:", self.describe())

    def describe(self):
        if self.mode == "workflow":
            return "custom workflow " + self.a.workflow
        if self.mode == "flux":
            return "%s (+ %s, %s, %s)" % self.flux
        return "checkpoint " + self.ckpt

    def image(self, name, prompt, w, h):
        seed = self.a.seed + sum(ord(ch) for ch in name) * 7919
        if self.mode == "workflow":
            g = template_graph(self.a.workflow, prompt, NEGATIVE, w, h, seed, name)
        elif self.mode == "flux":
            g = flux_graph(*self.flux, prompt, w, h, seed, name, self.steps, self.a.guidance)
        else:
            g = checkpoint_graph(self.ckpt, prompt, NEGATIVE, w, h, seed, name, self.steps, self.a.cfg)
        t0 = time.time()
        data = self.c.run(g)
        os.makedirs(RAW, exist_ok=True)
        path = os.path.join(RAW, name + ".png")
        with open(path, "wb") as f:
            f.write(data)
        print("  %-28s %4.0fs  %s" % (name, time.time() - t0, os.path.relpath(path)))
        return path


# ---------------------------------------------------------------------------------------------- post-processing

def finish(kind, name, path):
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        print("    (Pillow missing: pip install pillow, then rerun with --finish-only)")
        return
    im = Image.open(path).convert("RGB")
    if kind == "character":
        w, h = im.size
        c = int(min(w, h) * 0.86)
        l, t = (w - c) // 2, (h - c) // 2 + int(h * 0.02)
        im.crop((l, max(0, t), l + c, max(0, t) + c)).resize((256, 256), Image.LANCZOS).save(os.path.join(ASSETS, name + ".webp"), "WEBP", quality=82)
    elif kind == "keyart":
        im.thumbnail((720, 1280))
        im.save(os.path.join(ASSETS, "keyart.webp"), "WEBP", quality=78)
    elif kind == "board":
        os.makedirs(os.path.join(ASSETS, "boards"), exist_ok=True)
        im = im.resize((640, int(640 * im.height / im.width)), Image.LANCZOS)
        im.save(os.path.join(ASSETS, "boards", name + ".webp"), "WEBP", quality=74)
    elif kind == "cover":
        W, H = 1200, 630
        im = im.resize((W, int(W * im.height / im.width)), Image.LANCZOS)
        top = max(0, (im.height - H) // 2)
        im = im.crop((0, top, W, top + H))
        shade = Image.new("RGB", (W, H), (43, 34, 64))
        mask = Image.new("L", (W, H))
        md = ImageDraw.Draw(mask)
        for y in range(H):
            md.line([(0, y), (W, y)], fill=int(max(0, (y - H * 0.45) / (H * 0.55)) * 190))
        im = Image.composite(shade, im, mask)
        d = ImageDraw.Draw(im)
        font = None
        for f in ("arialbd.ttf", "C:/Windows/Fonts/arialbd.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
            try:
                font = ImageFont.truetype(f, 76)
                break
            except Exception:
                pass
        font = font or ImageFont.load_default()
        title = "Pocket Toy Tactics"
        tw = d.textlength(title, font=font)
        d.text(((W - tw) / 2 + 3, 474), title, font=font, fill=(43, 34, 64))
        d.text(((W - tw) / 2, 470), title, font=font, fill=(255, 255, 255))
        im.save(os.path.join(ASSETS, "thumb.jpg"), quality=86, optimize=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=os.environ.get("COMFY_URL", "http://127.0.0.1:8188"))
    ap.add_argument("--list", action="store_true", help="list installed models and exit")
    ap.add_argument("--only", choices=["characters", "keyart", "boards", "cover"], action="append")
    ap.add_argument("--ckpt"), ap.add_argument("--unet"), ap.add_argument("--t5"), ap.add_argument("--clip-l", dest="clip_l"), ap.add_argument("--vae")
    ap.add_argument("--workflow", help="ComfyUI workflow in API format with {{PROMPT}} {{WIDTH}} {{HEIGHT}} {{SEED}} placeholders")
    ap.add_argument("--steps", type=int)
    ap.add_argument("--cfg", type=float, default=6.0)
    ap.add_argument("--guidance", type=float, default=3.5)
    ap.add_argument("--seed", type=int, default=20261220)
    ap.add_argument("--finish-only", action="store_true", help="only re-run post-processing on web/assets/generated")
    a = ap.parse_args()

    jobs = []
    want = set(a.only or ["characters", "keyart", "boards", "cover"])
    if "characters" in want:
        jobs += [("character", k, CHARACTER_TEMPLATE.format(v), 1024, 1024) for k, v in CHARACTERS.items()]
    if "keyart" in want:
        jobs.append(("keyart", "keyart", KEYART, 832, 1216))
    if "boards" in want:
        jobs += [("board", k, BOARD_TEMPLATE.format(v), 832, 1216) for k, v in BOARDS.items()]
    if "cover" in want:
        jobs.append(("cover", "cover", COVER, 1216, 640))

    if a.finish_only:
        for kind, name, _, _, _ in jobs:
            p = os.path.join(RAW, name + ".png")
            if os.path.exists(p):
                finish(kind, name, p)
        return

    comfy = Comfy(a.url)
    try:
        comfy.json("/system_stats")
    except Exception as e:
        sys.exit("ComfyUI not reachable at %s (%s). Start ComfyUI, or pass --url." % (a.url, e))
    if a.list:
        print("checkpoints:", comfy.choices("CheckpointLoaderSimple", "ckpt_name"))
        print("diffusion models:", comfy.choices("UNETLoader", "unet_name"))
        print("text encoders:", comfy.choices("DualCLIPLoader", "clip_name1"))
        print("vae:", comfy.choices("VAELoader", "vae_name"))
        return
    gen = Generator(comfy, a)
    print("Generating %d images…" % len(jobs))
    for kind, name, prompt, w, h in jobs:
        path = gen.image(name, prompt, w, h)
        finish(kind, name, path)
    print("Done. Now run: python %s" % os.path.relpath(os.path.join(WEB, "build.py")))


if __name__ == "__main__":
    main()
