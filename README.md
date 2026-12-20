# Tejas V Gowda — 3D studio portfolio

A portfolio site drawn as a 3D room. Every object in the room is a project or a
job: click it, the camera flies over, and a panel shows the details.

It is plain HTML, CSS and JavaScript. There is nothing to install or build, so
GitHub Pages can serve this folder exactly as it is.

## What is in this folder

| File | What it is |
|---|---|
| `index.html` | The page itself: buttons, panels, and the canvas the room is drawn on |
| `css/style.css` | Colours, fonts and layout of everything around the room |
| `js/content.js` | **All the words on the site. Edit this to change text.** |
| `js/room.js` | Puts the room together from the three files below |
| `js/furniture.js` | Walls, window, curtains, standing desk, chair, lamps, plants, and all the lighting |
| `js/props.js` | The clickable objects, one block per project or job |
| `js/outside.js` | The 3D city seen through the window (buildings, metro train, trees, clouds) |
| `js/kit.js` | Shared helpers, plus `LAYOUT`: the numbers that say where the big pieces sit |
| `js/main.js` | Camera movement, clicking, the side panel, the list view, reflections and visual effects |
| `js/demo.js` | The small traffic-jam game on the monitor |
| `js/sky.js` | The purple evening sky colours (`EVENING`) |
| `js/details.js` | Small non-clickable touches: fairy lights, candle, rug fringe, pen cup, phone |
| `js/quality.js` | Decides how much graphics effort each device gets (low / medium / high) |
| `js/batch.js` | Speeds up drawing by gluing every piece that never moves into a few big pieces |
| `vendor/` | Three.js, the library that draws 3D in the browser (do not edit) |
| `resume.pdf` | The file behind every "Download resume" button |

## Changing things

- **Text, numbers, links:** edit `js/content.js`. Each object has a block there.
- **Resume:** replace `resume.pdf` with a new file of the same name.
- **Accent colour:** change `--accent` at the top of `css/style.css`.
- **Your photo in the frame on the shelf:** add an image (for example
  `assets/me.jpg`) and add the line `photo: 'assets/me.jpg',` inside `profile`
  in `js/content.js`.

## Looking at it on your own computer

Double-clicking `index.html` will show a blank page, because browsers block
JavaScript modules opened straight from disk. Start a tiny local web server
instead. In a terminal, inside this folder:

```
python -m http.server 8000
```

Then open http://localhost:8000 in your browser. Press Ctrl+C to stop it.

Handy address tricks while testing:

- `?simple` opens the plain list view
- `?quality=low`, `?quality=medium` or `?quality=high` forces a graphics level
  (and switches off the automatic adjustment, which is handy for screenshots)
- `#tja`, `#mpc`, `#can`, `#patent` and so on jump straight to an object

## Swapping in Blender models later

Each object is built in its own block in `js/props.js` and registered with a
line like `register('patent', g, …)`. To use a model instead, export it from
Blender as a `.glb` file, load it with Three.js's `GLTFLoader`, add it to the
group `g` in place of the boxes, and keep the `register` line as it is. The
clicking, labels and side panel will keep working.

## Good to know

- With no WebGL (very old devices), the site shows the plain list view instead.
- Speed: `js/quality.js` picks a level before the room is built. Phones,
  tablets and integrated graphics get **low** (no glow or ambient occlusion,
  no soft area lights, shadows from the main light only); most laptops get
  **medium**; dedicated graphics cards get **high** (everything on). While the
  site runs, `keepSmooth` in `js/main.js` watches the frame rate and, if it
  stays under 40 a second, switches off ambient occlusion, then lowers the
  resolution, then turns off the glow.
- Shadows are drawn once and only redrawn while an object is animating
  (except on high), and the monitor picture is refreshed 30 times a second.
- If you add a new object that moves or blinks, nothing else is needed:
  `js/batch.js` runs every animation for a moment before gluing pieces
  together and leaves anything that moved alone.
- Lighting: it is always a purple evening outside. The softbox is the main
  light, the window adds soft lavender sky light, the lamps and shelf strips
  add warmth, and three soft "bounce" lights fake light reflecting off the
  floor and the wood panel. Brightness numbers are in `js/furniture.js`
  (search for `Light(`); the sky colours are `EVENING` in `js/sky.js`.
- To move the camera's resting position, change `VIEW` in `js/main.js`.
- The driving demo is a simplified toy inspired by the Traffic Jam Assist
  project. It is not the Simulink model.
- Three.js is MIT licensed; see `vendor/THREE-LICENSE.txt`.
