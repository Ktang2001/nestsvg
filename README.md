# NestSVG (Electron)

NestSVG is a lightweight cross-platform (Windows, macOS, Linux) SVG layout & simple nesting playground built with Electron. It lets you create primitive shapes, import an SVG, group/ungroup, rotate, proportionally scale, arrange parts with spacing and basic nesting heuristics, then export a consolidated SVG.

Requirements
- Node.js 18+ (or a recent LTS)
- For packaging: platform-specific build tools (mac: Xcode command-line tools; win: may need SignTool for signed installers if desired; linux: make and other native deps)

Quick start (Windows PowerShell)

```powershell
# 1. Install dependencies
npm install

# 2. Run in development
npm run start

# 3. Build installers (this will produce artifacts in ./dist)
# NOTE: Packaging requires extra native tools on each platform. Run on the target platform for best results.
npm run dist
```

Notes
- Packaging on each platform should ideally be done on that platform (mac dmg needs macOS; Windows NSIS best on Windows; AppImage built on Linux).
- The default icon (assets/logo.png) is a placeholder; replace with platform-specific icons (.icns for macOS, .ico for Windows) and update build config.

Features
- Create rectangles & circles
- Selection (single, multi, marquee)
- Pan / Zoom
- Rotate (modal or drag handle, Shift snap 15°)
- Proportional Scale (modal or corner handles, Shift snap 5%)
- Group / Ungroup
- Arrange dialog (spacing, optional nesting heuristic & 90° rotation optimization)
- Copy / Cut / Paste / Delete
- SVG import (single image) & export (preserves rotation)

Roadmap / Ideas
- Undo/Redo stack
- Advanced polygon/path nesting
- Multi-select transform handles
- Path editing tools
- Auto-update (electron-updater)
- Continuous integration builds (GitHub Actions)

Git Version Control Setup
```powershell
git init
git add .
git commit -m "feat: initial NestSVG rename and features"
# After creating a GitHub repo (e.g. https://github.com/yourname/nestsvg)
git remote add origin https://github.com/yourname/nestsvg.git
git push -u origin main
```

Release Workflow
1. Update version in package.json (e.g. 0.1.1).
2. Commit & push.
3. Run `npm run dist` on each target OS.
4. Create a GitHub release and attach generated artifacts in `dist/`.
5. Tag with `v0.1.1` (optional): `git tag v0.1.1 && git push origin v0.1.1`.

License
MIT

