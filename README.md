# Catch AR

AR-style catch-ball web app built with OSS libraries.

## Play

Open the GitHub Pages URL after deployment.

## Local

```powershell
python -m http.server 5173 --bind 127.0.0.1 -d outputs
```

Then open:

```text
http://127.0.0.1:5173/
```

Do not open `outputs/index.html` directly with `file://`; browser module security blocks the app.

## OSS

- Three.js for 3D rendering
- MediaPipe Hand Landmarker for hand tracking
