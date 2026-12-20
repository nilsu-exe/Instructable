"""
Generates clean two-tone reference PNGs (what each finished step looks like)
for Dog Face, Heart, and Whale into images/<model>/stepN.png.
"""

from pathlib import Path
import cv2
import numpy as np

BASE = Path(__file__).resolve().parent / "images"
W, H = 400, 400
BG = (248, 249, 252)        # clean light card background (BGR)
WHITE = (255, 255, 255)
ORANGE = (55, 95, 225)      # crisp origami orange-red (BGR)
INK = (35, 38, 45)
CREASE = (160, 175, 200)


def canvas(title: str) -> np.ndarray:
    img = np.full((H, W, 3), BG, dtype=np.uint8)
    cv2.putText(img, title, (16, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (90, 95, 110), 2, cv2.LINE_AA)
    return img


def poly(img: np.ndarray, pts: list[tuple[int, int]], fill, outline=INK, lw: int = 3) -> None:
    arr = np.array(pts, dtype=np.int32)
    if fill is not None:
        cv2.fillPoly(img, [arr], fill, cv2.LINE_AA)
    cv2.polylines(img, [arr], True, outline, lw, cv2.LINE_AA)


def line(img: np.ndarray, p1: tuple[int, int], p2: tuple[int, int], col=INK, lw: int = 2) -> None:
    cv2.line(img, p1, p2, col, lw, cv2.LINE_AA)


def save(rel: str, img: np.ndarray) -> None:
    out = BASE / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), img)


def make_dog() -> None:
    # Step 1 done: upside-down orange triangle
    im = canvas("Dog - Step 1 done")
    poly(im, [(60, 130), (340, 130), (200, 290)], ORANGE)
    save("dog/step1.png", im)

    # Step 2 done: left ear folded down
    im = canvas("Dog - Step 2 done")
    poly(im, [(125, 130), (340, 130), (200, 290), (105, 210)], ORANGE)
    poly(im, [(125, 130), (65, 210), (110, 260)], ORANGE)
    save("dog/step2.png", im)

    # Step 3 done: both ears folded down
    im = canvas("Dog - Step 3 done")
    poly(im, [(125, 130), (275, 130), (295, 210), (200, 300), (105, 210)], ORANGE)
    poly(im, [(125, 130), (65, 210), (110, 265)], ORANGE)
    poly(im, [(275, 130), (335, 210), (290, 265)], ORANGE)
    save("dog/step3.png", im)

    # Step 4 done: front bottom tip folded up (white snout)
    im = canvas("Dog - Step 4 done")
    poly(im, [(125, 130), (275, 130), (295, 210), (200, 305), (105, 210)], ORANGE)
    poly(im, [(125, 130), (65, 210), (110, 265)], ORANGE)
    poly(im, [(275, 130), (335, 210), (290, 265)], ORANGE)
    poly(im, [(155, 260), (245, 260), (200, 305)], WHITE)
    poly(im, [(155, 260), (245, 260), (200, 215)], WHITE)
    save("dog/step4.png", im)

    # Step 5 done: top edge folded behind (rounded head) + face hint
    im = canvas("Dog - Done")
    poly(im, [(135, 145), (265, 145), (295, 210), (200, 305), (105, 210)], ORANGE)
    poly(im, [(135, 145), (65, 210), (110, 265)], ORANGE)
    poly(im, [(265, 145), (335, 210), (290, 265)], ORANGE)
    poly(im, [(155, 260), (245, 260), (200, 305)], WHITE)
    poly(im, [(155, 260), (245, 260), (200, 215)], WHITE)
    cv2.circle(im, (170, 178), 8, INK, -1, cv2.LINE_AA)
    cv2.circle(im, (230, 178), 8, INK, -1, cv2.LINE_AA)
    cv2.circle(im, (200, 224), 10, INK, -1, cv2.LINE_AA)
    save("dog/step5.png", im)


def make_heart() -> None:
    # Step 1 done: white diamond with top corner folded to centre
    im = canvas("Heart - Step 1 done")
    poly(im, [(135, 135), (265, 135), (330, 200), (200, 330), (70, 200)], WHITE)
    poly(im, [(135, 135), (265, 135), (200, 200)], ORANGE)
    save("heart/step1.png", im)

    # Step 2 done: bottom corner folded up to top edge
    im = canvas("Heart - Step 2 done")
    poly(im, [(135, 160), (265, 160), (330, 225), (290, 265), (110, 265), (70, 225)], WHITE)
    poly(im, [(135, 160), (265, 160), (200, 225)], ORANGE)
    poly(im, [(110, 265), (290, 265), (200, 160)], ORANGE)
    save("heart/step2.png", im)

    # Step 3 done: lower left folded up diagonally
    im = canvas("Heart - Step 3 done")
    poly(im, [(200, 170), (265, 170), (330, 235), (290, 275), (200, 275)], WHITE)
    poly(im, [(200, 170), (265, 170), (200, 235)], ORANGE)
    poly(im, [(200, 275), (290, 275), (200, 170)], ORANGE)
    poly(im, [(200, 275), (90, 180), (145, 125), (200, 175)], ORANGE)
    save("heart/step3.png", im)

    # Step 4 done: both sides folded up (sharp coloured heart with centre seam)
    im = canvas("Heart - Step 4 done")
    poly(im, [(200, 310), (75, 185), (140, 120), (200, 180), (260, 120), (325, 185)], ORANGE)
    line(im, (200, 180), (200, 310), INK, 2)
    save("heart/step4.png", im)

    # Step 5 done: turned over (smooth heart, small white peaks at top)
    im = canvas("Heart - Step 5 done")
    poly(im, [(200, 310), (75, 185), (140, 120), (200, 180), (260, 120), (325, 185)], ORANGE)
    poly(im, [(95, 165), (140, 120), (185, 165)], WHITE)
    poly(im, [(215, 165), (260, 120), (305, 165)], WHITE)
    save("heart/step5.png", im)

    # Step 6 done: top points folded behind (flattened top lobes)
    im = canvas("Heart - Step 6 done")
    poly(im, [(200, 310), (75, 185), (120, 140), (160, 140), (200, 180), (240, 140), (280, 140), (325, 185)], ORANGE)
    poly(im, [(95, 165), (120, 140), (160, 140), (185, 165)], WHITE)
    poly(im, [(215, 165), (240, 140), (280, 140), (305, 165)], WHITE)
    save("heart/step6.png", im)

    # Step 7 done: left side point folded behind
    im = canvas("Heart - Step 7 done")
    poly(im, [(200, 310), (92, 202), (92, 168), (120, 140), (160, 140), (200, 180), (240, 140), (280, 140), (325, 185)], ORANGE)
    poly(im, [(95, 165), (120, 140), (160, 140), (185, 165)], WHITE)
    poly(im, [(215, 165), (240, 140), (280, 140), (305, 165)], WHITE)
    save("heart/step7.png", im)

    # Step 8 done: right side point folded behind (finished heart)
    im = canvas("Heart - Done")
    poly(im, [(200, 310), (92, 202), (92, 168), (120, 140), (160, 140), (200, 180), (240, 140), (280, 140), (308, 168), (308, 202)], ORANGE)
    poly(im, [(95, 165), (120, 140), (160, 140), (185, 165)], WHITE)
    poly(im, [(215, 165), (240, 140), (280, 140), (305, 165)], WHITE)
    save("heart/step8.png", im)


def make_whale() -> None:
    # Step 1 done: white diamond with horizontal centre crease
    im = canvas("Whale - Step 1 done")
    poly(im, [(200, 75), (325, 200), (200, 325), (75, 200)], WHITE)
    line(im, (75, 200), (325, 200), CREASE, 2)
    save("whale/step1.png", im)

    # Step 2 done: upper left edge folded to horizontal centre line
    im = canvas("Whale - Step 2 done")
    poly(im, [(75, 200), (260, 130), (325, 200), (200, 325)], WHITE)
    poly(im, [(75, 200), (260, 130), (260, 200)], ORANGE)
    save("whale/step2.png", im)

    # Step 3 done: sideways kite base (orange left, white blunt right)
    im = canvas("Whale - Step 3 done")
    poly(im, [(65, 200), (265, 125), (335, 200), (265, 275)], WHITE)
    poly(im, [(65, 200), (265, 125), (265, 200)], ORANGE)
    poly(im, [(65, 200), (265, 275), (265, 200)], ORANGE)
    save("whale/step3.png", im)

    # Step 4 done: blunt right point folded inward for head
    im = canvas("Whale - Step 4 done")
    poly(im, [(65, 200), (265, 125), (305, 165), (305, 235), (265, 275)], WHITE)
    poly(im, [(65, 200), (265, 125), (265, 200)], ORANGE)
    poly(im, [(65, 200), (265, 275), (265, 200)], ORANGE)
    poly(im, [(305, 165), (305, 235), (265, 200)], ORANGE)
    save("whale/step4.png", im)

    # Step 5 done: folded in half (bottom half behind)
    im = canvas("Whale - Step 5 done")
    poly(im, [(65, 260), (270, 175), (325, 215), (325, 260)], WHITE)
    poly(im, [(65, 260), (270, 175), (270, 260)], ORANGE)
    poly(im, [(325, 215), (325, 260), (270, 260)], ORANGE)
    save("whale/step5.png", im)

    # Step 6 done: pointed left end folded up for tail
    im = canvas("Whale - Done")
    poly(im, [(185, 260), (275, 175), (335, 215), (335, 260)], WHITE)
    poly(im, [(185, 260), (275, 175), (275, 260)], ORANGE)
    poly(im, [(335, 215), (335, 260), (275, 260)], ORANGE)
    poly(im, [(185, 260), (110, 230), (68, 168), (135, 212)], ORANGE)
    cv2.circle(im, (295, 232), 6, INK, -1, cv2.LINE_AA)
    save("whale/step6.png", im)


if __name__ == "__main__":
    make_dog()
    make_heart()
    make_whale()
    print("Generated 19 reference PNGs under images/{dog,heart,whale}/")
