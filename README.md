# Himalayan Car Race 3D

A 3D car race that runs in the browser, drawn with WebGL2 shaders written from scratch. No game engine, no libraries, no model files, no sound files.

**[Play it here](https://joshiexzz.github.io/computer-graphics-car-race/)**

![Racing in the rain at night](screenshots/night.jpg)

![Sunset](screenshots/sunset.jpg)

## What you can do

* **Race** against three computer drivers on three tracks
* **2 players** on one keyboard with a split screen
* **Time trial** against the ghost of your own best lap
* **Drift** and collect momos to fill your nitro
* Pick morning, sunset or night, dry or rain
* **Draw your own track** and share it with a link
* **How it is drawn**: watch the picture being built in six steps, from triangles to the final image

## Controls

| | Player 1 (or alone) | Player 2 |
| --- | --- | --- |
| Drive | `W` `A` `S` `D` (alone: arrows work too) | Arrow keys |
| Drift | `Space` | `/` |
| Nitro | `F` | `.` |

`C` camera, `P` pause, `R` restart, `M` sound. On a phone, the car drives by itself and buttons steer, brake, drift and use nitro.

## How it works

| Technique | In short | Where |
| --- | --- | --- |
| Smooth track | A Catmull-Rom spline passes through a few points and makes the middle line of the road | `track.js` |
| Road without pictures | A texture stores the distance from each spot to the road. The shader turns that number into asphalt, lines, kerbs and sand, so edges stay sharp up close | `renderer.js` `bakeMap`, `shaders.js` `ground` |
| Light | Diffuse light uses the dot product of the surface normal and the light direction. Highlights use the Cook-Torrance formula with the GGX curve | `shaders.js` `lightFrom` |
| Shadows | The scene is drawn from the sun first, keeping only depth. A spot further away than the stored depth is in shadow | `shaders.js` `shadowAt` |
| Wet road | Screen space reflection: each road pixel follows its mirrored ray through the previous picture | `shaders.js` `mirrorRay` |
| Grass, trees, crowd | Instancing: one draw call draws thousands of copies. The graphics card places the grass by itself | `shaders.js` `grass` |
| Glow | Bright parts are shrunk, blurred and added back at several sizes | `shaders.js` `down`, `up` |
| Motion blur | Each pixel finds where it was in the previous picture and averages along that path | `shaders.js` `finish` |
| Car physics | Speed is split into forward and sideways parts. Grip removes the sideways part, and drifting keeps it | `car.js` |
| Computer drivers | They aim at a point ahead and know the safe speed of every corner. They use the same controls as you | `car.js` `Driver` |
| Fair laps | A lap counts only after passing every point of the track, so reversing over the line gains nothing | `car.js` `finishedLap` |

All files are in the `js` folder. Run the tests with `node tests.js`.

## Run it on your computer

Download the repository and open `index.html` in Chrome, Edge or Firefox. There is nothing to install.

The game picks a picture quality that fits your graphics card, and lowers it if the game runs slowly. You can change it in the menu. If a Windows laptop has two graphics cards, open **Settings > System > Display > Graphics**, choose your browser, select **High performance**, and restart the browser.

## The original 2D version

This started as a group project for our Computer Graphics course: a two player race made with Python and Pygame. It shows scaling, rotation, translation and collision masks. It is still here, unchanged, in `main.py`, `game_important.py` and `imgs`. The Grand Prix and Long Circuit tracks in 3D follow the shapes of its track pictures.

```bash
pip install pygame
python main.py
```

Player 1 drives the red car with `W` `A` `S` `D`. Player 2 drives the green car with the arrow keys. If `pip install pygame` fails on a new Python version, use `pip install pygame-ce`.

**Credits for the 2D version**

* The code builds on the [Pygame car racing tutorial by Tech With Tim](https://github.com/techwithtim/Pygame-Car-Racer). Our group changed it into a two player race with lap counting and different tracks.
* The red, green and white car pictures come from the same tutorial.

**Course project members**

* Abhinav Joshi
* Pranisha Shrestha
* Prashamshya Banepali
* Subidha Manandhar

The 3D browser version was added after the course, with help from Claude, an AI assistant.
