# Wildeburg moving head tracker

30 moving heads hang on a truss above the floor. Cameras follow the people below, and the lights follow the people.

**The rule, per head:** look at the people inside the radius of that head on the floor.

- **Exactly one person** in reach: the head locks on them. A person alone gets several beams crossing on them, but **never more than 4 heads on one person** (`allocation.maxPerPerson`, `null` for no limit). The nearest heads keep them; the other heads in reach are free and go dark.
- **Several people** in reach: the head picks one of them, and the heads divide themselves over the people so everybody gets about the same number of beams, and nobody is left dark while another gets ten.
- **Nobody** in reach: the head goes dark and tilts up (parked). `idle.mode` in the config can bring back the old dim sweep under the head. A head that wakes up from park stays dark until its beam is near the person, so you do not see it swing through the room.

**Show mode:** `show.mode` is `follow` (people), `show` (scenes, people are ignored) or `auto` (show while the floor is empty, follow as soon as somebody walks in). Scenes: wave, circle chase, curtain, rotating cross, cathedral (beams up and out, best with haze) and a breathing ring. `playlist` goes through all of them with a short blackout in between. The default in `config/venue.json` is `auto` with the cathedral scene: it plays when the floor is empty and the heads follow people as soon as somebody walks in. Same on the server: `node server/index.js --mode auto --scene wave`. In the simulator people dance when they stop (three dance styles; the slider decides at once how many dance), a slider switches between night and day, the ground can be sand (default), grass or dark, all with a texture, the number of people is a row of 30 coloured figures (press one, drag across them, or use − and +), the Play button under Reach (it starts by itself, with 12 people) sweeps the most heads per person and, slowly, the colours by itself, a Night/Day button in the top bar glides between night and day, and some people walk out of the space and others walk in (tick box under People); when you change the number of people, new ones walk in from the edges one by one and the surplus walks out at the nearest edge, so you see the change from show to following and back. The scenario buttons (Nobody, One, Two, Group, Crowd) walk the same way: the surplus leaves, newcomers walk in and walk to the spots of the scenario. The 3D view slowly sways round the scene by itself (the Moving button next to the view buttons switches that off; it waits while you drag, zoom or pick a view, and carries on 3 seconds after you let go, from the view you left it in). On a computer or a wide tablet they are five big buttons in one strip over both columns of settings; on a phone they stay small, in the People block.

Open `index.html` (or the GitHub Pages link of this repo) to try it without any hardware:
- add people, drag them around, let a crowd walk, change the radius;
- **cameras and tracker:** the four cameras and what they see are drawn in the room, and a map shows what the tracker makes of the people (misses, noise, delay, track numbers that swap). The lights follow the tracked people by default, so you see the real pipeline and not the perfect truth; untick the box to compare;
- a fixed haze (50%) for the look of the beams, and a **heatmap** on the floor: how many heads reach a spot, the light on the floor right now, or how many cameras see a spot (good for placing truss and cameras);
- a live **DMX panel**: pan, tilt and dimmer per head, the 16 channels that go out for the head you click, and the whole universe at a glance;
- **show mode** with the scenes above.

## What is in here

| Folder | What |
| --- | --- |
| `src/core/` | The allocation, the pan/tilt calculation for hanging fixtures, the DMX packing and the Art-Net packet. Plain JavaScript, used by the simulator and by the server. |
| `sim/` | The 3D simulator. `node sim/build.mjs` builds it into one `index.html`. |
| `server/index.js` | Takes people over UDP, runs the engine at 40 fps and sends Art-Net. |
| `tracker/` | Python: people in camera images to people on the floor (YOLO, homography, merging cameras, tracking). |
| `config/venue.json` | Everything that is specific to the venue and the fixture. |
| `src/core/show.js`, `src/core/tracker.js` | The show scenes, and the camera model and tracker used by the simulator (same algorithm as `tracker/fusion.py`). People get one of 30 strong colours (the first 10 are far apart on the colour wheel, then they fill in; with more than 30 people colours are used twice); a new person gets the colour least used by the people who are there, so everybody on the floor looks different, and keeps it while they stay. Two people who walk into each other keep their own numbers: the cameras are matched person by person (not greedily), a pair that merges into one blob moves along with it and keeps its offsets, and an unseen person next to another waits up to 6 s. |
| `test/`, `tracker/test_fusion.py` | Tests (they include people walking into, through and past each other, and a crowd of 16). `npm test` and `python3 tracker/test_fusion.py`. |

```
cameras --> tracker/run_tracker.py --UDP JSON--> server/index.js --Art-Net--> node --DMX--> 30 heads
                                                      ^
                                                      same engine as the simulator
```

## Quick start

```bash
npm install
npm test
node sim/build.mjs                 # builds index.html
node server/index.js --sim-people 12 --dry        # 12 walking people, nothing is sent
node server/index.js --sim-people 12              # the same, with Art-Net on the network
```

With cameras:

```bash
pip install -r tracker/requirements.txt
cp tracker/cameras.example.json tracker/cameras.json     # fill in the camera addresses
python3 tracker/calibrate.py --camera A --source rtsp://... --marks "-6,-4 6,-4 6,4 -6,4"   # once per camera
python3 tracker/run_tracker.py                            # sends people to the server
node server/index.js
```

Without cameras you can test the whole chain: `python3 tracker/run_tracker.py --demo 8`.

## Setting it up for the real venue

Everything is in `config/venue.json`.

**Truss.** `truss` generates lines of heads: 5 lines of 6 heads, 3 m apart, at 6.5 m, centred on `[0, 0]`. For an irregular rig give an explicit `heads` list instead, with a position per head. Coordinates are metres, x and y along the floor, z up. Floor size is under `floor`. The people the tracker sends must use the same coordinates, so choose where 0,0 is (the centre under the truss is easiest) and measure the calibration marks from there.

**DMX.** The default fixture has 16 channels, so 30 heads fit in one universe (480 channels). Head 1 starts on address 1, head 2 on 17, and so on. Set the same start addresses on the fixtures. Pan and tilt are 16 bit. Under `fixture.channels` you give the channel numbers of your own fixture, and under `fixture.fixed` the channels that must always have one value (shutter open, speed fastest). **Check this against the manual of the actual moving head before anything is switched on.**

**Pan and tilt zero.** This is the one thing that has to be calibrated on the real fixtures. `panZero` and `tiltZero` say at which DMX angle the head looks straight down, `panDir` and `tiltDir` (1 or -1) say whether a higher value turns it the way the maths expects, and `mountYaw` is how a head is turned on the truss. Calibrate with one head: point it straight down and read off the angles, then point it at a floor mark and check the beam lands on it. In the simulator you see what the numbers do, but not what the real head does.

**Network.** `artnet.host` is the broadcast address by default. For one node use its address, or `--host 192.168.x.x`. `universeBase` shifts the universe numbers. QLC+ or any Art-Net monitor shows what is sent.

## Cameras

- Mount them high and from several sides, so people hide behind each other for one camera but not for all. Four in the corners is a good start for this floor. Every spot on the floor should be seen by at least two.
- A dark venue with moving lights is the hard case for ordinary cameras. Use **infrared cameras** with IR lamps (the lights hardly emit IR, and a person is well lit for them), or cameras with a good low-light sensor.
- Calibration: lay out four or more marks per camera on the floor, measure them, click them in the image (`calibrate.py`). The error it prints should be under 0.1 m.
- The foot point (bottom middle of the box around a person) is mapped to the floor. A person who is partly hidden gives a foot point that is too far away, which is why detections of nearer cameras count for more, and why more cameras help.
- YOLO (`ultralytics`) is the detector. A CPU is enough for a few cameras at a few frames per second with `yolov8n`. A GPU makes it smooth. Without ultralytics it falls back on the OpenCV HOG detector, which is poor.

## Tuning (`zone` and `allocation`)

| Setting | Effect |
| --- | --- |
| `zone.radius` | How far a head looks, on the floor. Bigger: more beams on lone people and more sharing. |
| `zone.leaveFactor` | A person who is just out of the radius stays counted a bit longer, so heads do not flicker at the edge. |
| `zone.aimHeight` | Height of the point the beam aims at (about chest). |
| `allocation.maxPerPerson` | The most heads on one person (4). Applies to a lone person and to everybody in a group. |
| `allocation.loadWeight` | How strongly heads spread over people. Higher: more even. Lower: heads prefer the nearest person. |
| `allocation.stickiness`, `minDwell` | A head stays on a person for at least `minDwell` seconds, unless something is clearly wrong. Higher: calmer lights. |
| `allocation.fairness` | Pulls attention towards people who got little. With more people than heads it makes the attention rotate. |
| `allocation.convergeSpread` | When several heads aim at one person they aim at a small circle around them, so there is a crown of beams and not one dot. |
| `allocation.lead` | Seconds the heads look ahead of a walking person. |
| `idle.mode`, `idle.parkNadir` | What a head does with nobody in reach: `park` (dark, tilted up; `parkNadir` is the angle from straight down, 90 is level, 135 is the most the fixture can do) or `dim`. |
| `motion.calm` | 0 to 1, how relaxed the heads move (0.7). Higher: heads hold on to a person longer instead of hopping to a slightly better one, lower top speed, soft starts and stops, and the light dips while a head swings far to somebody else. 0 is as fast as the fixture can go. |
| `fixture.panSpeed`, `tiltSpeed` | The fastest the heads may turn (degrees per second). Set them to what your fixture can do. |

## How it works in a few lines

1. The tracker gives every person a position and a speed. The server ignores input older than `input.timeoutMs`: the heads go to ambient when the tracker is quiet.
2. A head counts the people inside its radius (with hysteresis). One: locked. Several: it takes part in sharing. None: ambient.
3. For all sharing heads together the best assignment of heads to people is solved with the Hungarian algorithm, where every extra beam on the same person costs more than the one before. That gives an even division and is fast for 30 heads.
4. The aim point goes through a pan/tilt calculation for a hanging fixture. Of the possible solutions (the head can also flip over) the one that is quickest to reach is taken, and turning is limited to the real speed of the head.

## What is tested, what is not

Tested (`npm test`, 36 tests, including parking and waking, every show scene within the fixture's range and speed, auto mode, and the simulated camera pipeline, and `tracker/test_fusion.py`): the allocation (lone person, two people sharing, crowds, edge flicker), the pan/tilt maths, speed limits, the DMX channel layout, the Art-Net packets and the server end to end over UDP, calibration, merging cameras and keeping person numbers while people walk.

**Not tested: real cameras, real moving heads and real DMX hardware.** The fixture defaults are assumptions. Expect to spend the first session calibrating pan/tilt zero and the camera marks.

## Safety

Moving heads on a truss over people: use a proper rig with safeties on every fixture, and have it checked by someone who is allowed to. Do not run the lights at people's eyes at close range; the aim point is at chest height on purpose. Keep a way to blackout that does not depend on this software (the server sends zero dimmers when it is stopped, but a crashed computer sends nothing).

&copy; 2026 Pim Brueren, [pimbrueren.com](https://pimbrueren.com)
