# Chore Pool

Private app for a small invited group (not public). Owner: Sodagaming67. All rights reserved.

## Tools (all free & open source)
- [Vite](https://vite.dev): dev server and build tool
- [Three.js](https://threejs.org): 3D graphics
- [GSAP](https://gsap.com): animations (free, including all plugins)

## Run it
```
npm install
npm run dev
```
Then open the link it prints (usually http://localhost:5173).

## Build for later
`npm run build` outputs a static site to `dist/`.

## Family sharing
Chores can be shared between family devices with a free Firebase database.
Setup steps: [SHARING-SETUP.md](SHARING-SETUP.md). Test the sharing code: `node scripts/test-sync.mjs`

## Sync codes (no account needed)
"Copy my sync code" turns this device's chores into a text code; another device pastes it with
"Paste a sync code" and the chores are combined (newest change wins). All the logic is in
`src/synccode.js`. Test: `node scripts/test-synccode.mjs`
