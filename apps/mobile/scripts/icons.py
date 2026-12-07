"""Copies the DOSE launcher icons (Capsule logo, pre-rendered in assets/icons) into the generated Android project (run after `cap add android`)."""
import sys, os, shutil
res = sys.argv[1]
src = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'icons')
for d in sorted(os.listdir(src)):
    out = os.path.join(res, d); os.makedirs(out, exist_ok=True)
    for f in os.listdir(os.path.join(src, d)):
        shutil.copyfile(os.path.join(src, d, f), os.path.join(out, f))
# the generated project ships adaptive-icon xml that points at its own foreground/background; remove so the PNGs above are used
shutil.rmtree(os.path.join(res, 'mipmap-anydpi-v26'), ignore_errors=True)
