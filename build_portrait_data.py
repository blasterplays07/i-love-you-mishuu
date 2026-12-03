import json
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

IMG_PATH = "/working_dir/c_b70c22e8f34dcfdf/user_uploaded_files/ttl=63d/user_uploaded/IMG-20261124-WA0004.jpg"
OUT_JS = "artifacts/file_generation/ttl=63d/intermediate/repo/portrait-data.js"

# Region IDs matching wallpaper.js
R_HAIR  = 1
R_FACE  = 2
R_EYE_L = 3
R_EYE_R = 4
R_BINDI = 5
R_HAND  = 6
R_BODY  = 7
R_ROSE  = 8

bgr = cv2.imread(IMG_PATH)
H, W = bgr.shape[:2]
rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
h_ch, s_ch, v_ch = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]

yy, xx = np.mgrid[0:H, 0:W]
nx = xx / W
ny = yy / H

# -------------------------------------------------------------------------
# 1. CLEAN FOREGROUND SEGMENTATION
# -------------------------------------------------------------------------
gc_mask = np.full((H, W), cv2.GC_PR_BGD, dtype=np.uint8)
orange_wall = (h_ch >= 12) & (h_ch <= 23) & (s_ch >= 112) & (v_ch >= 175)
green_ruler = (ny < 0.30) & (h_ch >= 32) & (h_ch <= 85) & (s_ch >= 55) & (v_ch >= 75)
gc_mask[orange_wall | green_ruler] = cv2.GC_BGD

doodle_tl = (ny < 0.30 - (nx - 0.12) * 0.90) & (nx < 0.42)
doodle_tr_letter = (ny < 0.255) & (nx > 0.725)
doodle_top_gear = (ny < 0.062) & (nx > 0.51)
very_top = ny < 0.045
left_wall_strip = (ny < 0.56) & (nx < 0.22)
bottom_left_black = (ny > 0.895) & (nx < 0.065) & (v_ch < 55)
gc_mask[doodle_tl | doodle_tr_letter | doodle_top_gear | very_top | left_wall_strip | bottom_left_black] = cv2.GC_BGD

pr_fg = (
    ((((nx - 0.50) / 0.29) ** 2 + ((ny - 0.38) / 0.34) ** 2) < 1.0) |
    ((ny >= 0.56) & (nx >= 0.05) & (nx <= 0.995))
)
gc_mask[pr_fg & (gc_mask != cv2.GC_BGD)] = cv2.GC_PR_FGD

face_seed = (((nx - 0.46) / 0.13) ** 2 + ((ny - 0.36) / 0.14) ** 2) < 1.0
ear_seed = (((nx - 0.70) / 0.032) ** 2 + ((ny - 0.315) / 0.055) ** 2) < 1.0
hair_crown_seed = (((nx - 0.49) / 0.145) ** 2 + ((ny - 0.125) / 0.052) ** 2) < 1.0
neck_seed = (nx > 0.42) & (nx < 0.68) & (ny > 0.52) & (ny < 0.66)
saree_seed = (nx > 0.24) & (nx < 0.95) & (ny > 0.74) & (ny < 0.99)
blouse_seed = (nx > 0.14) & (nx < 0.38) & (ny > 0.65) & (ny < 0.98)
rose_seed = (((nx - 0.70) / 0.07) ** 2 + ((ny - 0.86) / 0.05) ** 2) < 1.0
gc_mask[face_seed | ear_seed | hair_crown_seed | neck_seed | saree_seed | blouse_seed | rose_seed] = cv2.GC_FGD

scale = 0.5
sw, sh = int(W * scale), int(H * scale)
bgr_s = cv2.resize(bgr, (sw, sh), interpolation=cv2.INTER_AREA)
mask_s = cv2.resize(gc_mask, (sw, sh), interpolation=cv2.INTER_NEAREST)

bgdModel = np.zeros((1, 65), np.float64)
fgdModel = np.zeros((1, 65), np.float64)
cv2.grabCut(bgr_s, mask_s, None, bgdModel, fgdModel, 7, cv2.GC_INIT_WITH_MASK)

fg_s = np.where((mask_s == cv2.GC_FGD) | (mask_s == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
bg_strip = cv2.resize((orange_wall | green_ruler).astype(np.uint8) * 255, (sw, sh), interpolation=cv2.INTER_NEAREST) > 127
fg_s[bg_strip] = 0

num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(fg_s, connectivity=8)
if num_labels > 1:
    largest = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
    fg_s = np.where(labels == largest, 255, 0).astype(np.uint8)

kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
fg_s = cv2.morphologyEx(fg_s, cv2.MORPH_CLOSE, kernel)

fg_mask = cv2.resize(fg_s, (W, H), interpolation=cv2.INTER_LINEAR)
fg_mask = cv2.GaussianBlur(fg_mask, (5, 5), 0)
fg_bin = fg_mask > 110

# -------------------------------------------------------------------------
# 2. SHARP COLOR ENHANCEMENT FOR CRYSTAL-CLEAR RECOGNITION ON BLACK
# -------------------------------------------------------------------------
# Gentle unsharp mask on RGB so glasses, eyelashes, brows, lips & teeth are razor sharp
rgb_f = rgb.astype(np.float32)
blur_rgb = cv2.GaussianBlur(rgb_f, (0, 0), 2.5)
sharp_rgb = np.clip(rgb_f * 1.42 - blur_rgb * 0.42, 0, 255).astype(np.uint8)

# Slight saturation & vibrancy lift so colors glow beautifully on #000000 black
hsv_s = cv2.cvtColor(sharp_rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
hsv_s[:, :, 1] = np.clip(hsv_s[:, :, 1] * 1.18, 0, 255)
hsv_s[:, :, 2] = np.clip(hsv_s[:, :, 2] * 1.06, 0, 255)
vivid_rgb = cv2.cvtColor(hsv_s.astype(np.uint8), cv2.COLOR_HSV2RGB).astype(np.float32)

# -------------------------------------------------------------------------
# 3. REGION CLASSIFICATION & LANDMARKS
# -------------------------------------------------------------------------
FACE_CENTER = [0.475, 0.365]
EYE_ANGLE_DEG = -18.5
EYE_ANGLE_RAD = math.radians(EYE_ANGLE_DEG)
COS_A = math.cos(-EYE_ANGLE_RAD)
SIN_A = math.sin(-EYE_ANGLE_RAD)

EYE_L = {"cx": 0.368, "cy": 0.346, "rx": 0.036, "ry": 0.020, "angle": EYE_ANGLE_DEG}
EYE_R = {"cx": 0.493, "cy": 0.298, "rx": 0.038, "ry": 0.020, "angle": EYE_ANGLE_DEG}
BINDI = (0.396, 0.276)

rose_mask = (
    fg_bin &
    (ny > 0.77) & (ny < 0.96) & (nx > 0.59) & (nx < 0.81) &
    ((rgb[:, :, 0].astype(np.int16) - rgb[:, :, 1].astype(np.int16)) > 48) &
    (rgb[:, :, 0] > 85)
)
rose_mask = cv2.dilate(rose_mask.astype(np.uint8), np.ones((7, 7), np.uint8), iterations=1) > 0

dx_f = nx - 0.475
dy_f = ny - 0.365
fx_rot = dx_f * COS_A - dy_f * SIN_A
fy_rot = dx_f * SIN_A + dy_f * COS_A
face_oval = ((fx_rot / 0.165) ** 2 + (fy_rot / 0.195) ** 2) < 1.0
ear_oval = (((nx - 0.702) / 0.038) ** 2 + ((ny - 0.325) / 0.075) ** 2) < 1.0

forehead_hair = (fy_rot < -0.145) & (ny < 0.25)
hair_mask = fg_bin & (ny < 0.73) & (v_ch < 98) & ((~face_oval) | forehead_hair) & (~ear_oval)
hair_mask |= fg_bin & (ny < 0.20) & (v_ch < 130) & (~face_oval)
hair_mask = cv2.morphologyEx(hair_mask.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8)) > 0

hair_eroded = cv2.erode(hair_mask.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
hair_edge_mask = hair_mask & (~hair_eroded)

# -------------------------------------------------------------------------
# 4. HIGH-DETAIL SHARP GRID (224 x 142) + 80-COLOR TRUE-COLOR PALETTE
# -------------------------------------------------------------------------
SRC_W = 800
SRC_H = 848
COLS = 224
ROWS = 142
PHRASE = "ILOVEYOU"  # Zero blank spaces -> 100% solid sharp pixel coverage!

raw_cells = []
cell_colors = []

for row in range(ROWS):
    y0 = int(row * H / ROWS)
    y1 = max(y0 + 1, int((row + 1) * H / ROWS))
    cy_n = (row + 0.5) / ROWS

    for col in range(COLS):
        x0 = int(col * W / COLS)
        x1 = max(x0 + 1, int((col + 1) * W / COLS))
        cx_n = (col + 0.5) / COLS

        alpha_cell = fg_mask[y0:y1, x0:x1].mean() / 255.0
        if alpha_cell < 0.35:
            continue

        c_rgb = vivid_rgb[y0:y1, x0:x1].mean(axis=(0, 1))

        reg = R_BODY
        hw_int = 0
        hs_int = 0
        hz_int = 0
        u_or_edge = 0
        v_int = 0

        dlx = cx_n - EYE_L["cx"]
        dly = cy_n - EYE_L["cy"]
        lu = (dlx * COS_A - dly * SIN_A) / EYE_L["rx"]
        lv = (dlx * SIN_A + dly * COS_A) / EYE_L["ry"]

        drx = cx_n - EYE_R["cx"]
        dry = cy_n - EYE_R["cy"]
        ru = (drx * COS_A - dry * SIN_A) / EYE_R["rx"]
        rv = (drx * SIN_A + dry * COS_A) / EYE_R["ry"]

        d_bindi = math.hypot((cx_n - BINDI[0]) / 0.0075, (cy_n - BINDI[1]) / 0.0075)

        if (lu * lu + lv * lv) <= 1.0:
            reg = R_EYE_L
            u_or_edge = int(np.clip(lu * 100, -100, 100))
            v_int = int(np.clip(lv * 100, -100, 100))
        elif (ru * ru + rv * rv) <= 1.0:
            reg = R_EYE_R
            u_or_edge = int(np.clip(ru * 100, -100, 100))
            v_int = int(np.clip(rv * 100, -100, 100))
        elif d_bindi <= 1.0:
            reg = R_BINDI
        elif rose_mask[y0:y1, x0:x1].mean() > 0.28:
            reg = R_ROSE
        elif hair_mask[y0:y1, x0:x1].mean() > 0.45:
            reg = R_HAIR
            dist_from_crown = max(0.0, (cy_n - 0.11) / 0.55)
            hw_val = np.clip(0.14 + 0.86 * (dist_from_crown ** 1.15), 0.12, 1.0)
            hw_int = int(round(hw_val * 100))
            hs_int = int((col // 6) % 16)
            if cy_n < 0.24:
                hz_int = 0
            elif cx_n < 0.48:
                hz_int = 3 if cy_n > 0.50 else 1
            else:
                hz_int = 4 if cy_n > 0.50 else 2
            u_or_edge = 1 if hair_edge_mask[y0:y1, x0:x1].mean() > 0.25 else 0
        elif face_oval[y0:y1, x0:x1].mean() > 0.40 or ear_oval[y0:y1, x0:x1].mean() > 0.40:
            reg = R_FACE
        elif cy_n > 0.90 and 0.50 < cx_n < 0.65:
            reg = R_HAND
        else:
            reg = R_BODY

        # Gentle lift on very dark hair so rich dark-brown/charcoal strands stay visible on black
        if reg == R_HAIR:
            c_rgb = np.clip(c_rgb * 1.15 + np.array([26.0, 22.0, 24.0]), 0, 255)
        elif reg == R_ROSE:
            # Make the red rose extra lush & vibrant
            c_rgb = np.clip(c_rgb * np.array([1.22, 0.92, 0.96]) + np.array([22.0, 4.0, 8.0]), 0, 255)
        elif reg == R_FACE:
            # Crisp warm natural skin clarity
            c_rgb = np.clip(c_rgb * 1.05, 0, 255)

        # Smooth edge feather
        c_rgb = c_rgb * min(1.0, alpha_cell * 1.2)
        lum_int = int(round(0.299 * c_rgb[0] + 0.587 * c_rgb[1] + 0.114 * c_rgb[2]))
        if lum_int < 8:
            lum_int = 8

        raw_cells.append([col, row, 0, lum_int, reg, hw_int, hs_int, hz_int, u_or_edge, v_int])
        cell_colors.append(c_rgb)

# K-Means color quantization into 80 rich palette colors for fast batched 60 FPS rendering
K = 80
Z = np.array(cell_colors, dtype=np.float32)
criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 25, 1.0)
_, labels_k, centers = cv2.kmeans(Z, K, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
centers = np.clip(np.round(centers), 0, 255).astype(int)
palette_hex = [f"#{c[0]:02x}{c[1]:02x}{c[2]:02x}" for c in centers]

for i, lbl in enumerate(labels_k.flatten()):
    raw_cells[i][2] = int(lbl)

print(f"Generated {len(raw_cells)} color cells across {COLS}x{ROWS} grid with {K}-color palette.")

os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
data = {
    "cols": COLS,
    "rows": ROWS,
    "srcW": SRC_W,
    "srcH": SRC_H,
    "phrase": PHRASE,
    "palette": palette_hex,
    "faceCenter": FACE_CENTER,
    "eyes": {"left": EYE_L, "right": EYE_R},
    "cells": raw_cells,
}
with open(OUT_JS, "w", encoding="utf-8") as f:
    f.write("// Auto-generated Living Color ASCII Portrait data (I LOVE YOU edition)\n")
    f.write("window.PORTRAIT_DATA = " + json.dumps(data, separators=(",", ":")) + ";\n")
print("Wrote:", OUT_JS, f"({os.path.getsize(OUT_JS)/1024:.1f} KB)")

# -------------------------------------------------------------------------
# 5. RENDER VISUAL PREVIEW WITH GLOWING "I LOVE YOU SO MUCH" BACKGROUND
# -------------------------------------------------------------------------
vw, vh = 1280, 800
canvas_img = Image.new("RGB", (vw, vh), (0, 0, 0))

# Glowing "I LOVE YOU SO MUCH" background text
glow_layer = Image.new("RGB", (vw, vh), (0, 0, 0))
gdraw = ImageDraw.Draw(glow_layer)
bold_font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
mono_font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
bg_font1 = ImageFont.truetype(bold_font_path, 155)
bg_font2 = ImageFont.truetype(bold_font_path, 140)

# Draw soft wide pink/magenta neon glow behind portrait
for text, fnt, y_pos in [("I LOVE YOU", bg_font1, 140), ("SO MUCH", bg_font2, 490)]:
    bbox = gdraw.textbbox((0, 0), text, font=fnt)
    tw = bbox[2] - bbox[0]
    gdraw.text(((vw - tw) / 2, y_pos), text, fill=(255, 38, 108), font=fnt)

glow_big = glow_layer.filter(ImageFilter.GaussianBlur(28))
glow_mid = glow_layer.filter(ImageFilter.GaussianBlur(10))
bg_arr = np.clip(
    np.array(glow_big, dtype=np.float32) * 0.95 +
    np.array(glow_mid, dtype=np.float32) * 0.70 +
    np.array(glow_layer, dtype=np.float32) * 0.45,
    0, 255
).astype(np.uint8)
canvas_img = Image.fromarray(bg_arr)
draw = ImageDraw.Draw(canvas_img)

# Place centered portrait over the glowing text
p_scale = (vh * 0.96) / SRC_H
ox = (vw - SRC_W * p_scale) * 0.5
oy = vh - SRC_H * p_scale
cell_w = (SRC_W / COLS) * p_scale
cell_h = (SRC_H / ROWS) * p_scale
font_ascii = ImageFont.truetype(mono_font_path, max(5, int(round(cell_h * 1.18))))

for c in raw_cells:
    col, row, cidx = c[0], c[1], c[2]
    ch = PHRASE[(col + row * 3) % len(PHRASE)]
    color = tuple(int(v) for v in centers[cidx])
    draw.text((ox + col * cell_w, oy + row * cell_h), ch, fill=color, font=font_ascii)

# Zoomed face crop to inspect sharpness & "ILOVEYOU" legibility
zoom_box = (int(ox + SRC_W * p_scale * 0.16), int(oy + SRC_H * p_scale * 0.12),
            int(ox + SRC_W * p_scale * 0.80), int(oy + SRC_H * p_scale * 0.62))
zoom_img = canvas_img.crop(zoom_box).resize((640, 500), Image.LANCZOS)

preview_full = "/working_dir/c_b70c22e8f34dcfdf/artifacts/file_generation/ttl=63d/intermediate/color_preview_full.png"
preview_zoom = "/working_dir/c_b70c22e8f34dcfdf/artifacts/file_generation/ttl=63d/intermediate/color_preview_zoom.png"
canvas_img.save(preview_full)
zoom_img.save(preview_zoom)
print("Saved previews:", preview_full, preview_zoom)
