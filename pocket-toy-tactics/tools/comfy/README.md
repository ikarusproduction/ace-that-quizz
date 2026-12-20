# Régénérer les images du jeu avec ComfyUI (sur votre PC)

Prérequis : ComfyUI lancé sur le PC (adresse par défaut http://127.0.0.1:8188), Python 3 et Pillow (`pip install pillow`).

```bash
git clone https://github.com/ikarusproduction/ace-that-quizz.git
cd ace-that-quizz && git checkout ccr-587f1388-tijnpr
python pocket-toy-tactics/tools/comfy/generate.py --list   # vérifie que ComfyUI répond et liste les modèles
python pocket-toy-tactics/tools/comfy/generate.py          # 8 personnages, illustration d'accueil, 10 décors, couverture
python pocket-toy-tactics/web/build.py                     # intègre les images au jeu (web + Android)
git add -A pocket-toy-tactics && git commit -m "Images ComfyUI" && git push   # GitHub recompile l'APK
```

Le modèle est choisi automatiquement : un modèle FLUX / Krea (dossier `models/diffusion_models`, avec t5xxl, clip_l et ae), sinon un checkpoint SDXL ou SD 1.5. Pour forcer un modèle : `--unet nom.safetensors` ou `--ckpt nom.safetensors`. Pour utiliser votre propre workflow : exportez-le avec « Save (API) » et mettez `{{PROMPT}}`, `{{WIDTH}}`, `{{HEIGHT}}`, `{{SEED}}` à la place des valeurs, puis passez `--workflow fichier.json`.

`--only characters|keyart|boards|cover` ne refait qu'une partie. Les images brutes vont dans `web/assets/generated/` (non versionnées), les versions prêtes pour le jeu dans `web/assets/` et `web/assets/boards/`. Dès qu'un décor peint existe pour un terrain, il remplace le décor vectoriel.
