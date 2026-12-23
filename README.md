# Virtual City vehicle motion

A standalone extraction of the vehicle path motion module from the Virtual City / Tallinn Twin prototype. This repository contains the motion module only, not the full city scene or transit dataset.

## What is included

- Polyline distance sampling and tangent interpolation
- Scheduled vehicle movement and stop dwell
- Optional door, wheel, bogie and articulation node animation
- A browser example using entirely synthetic route coordinates
- Node tests for interpolation, dwell and service completion

## Run

Install Node.js, then run `npm test` from the repository root. Open `examples/route.html` in a browser to view the synthetic route.

## API

The browser script exposes `window.TallinnVehicleMotionV1`. Call `bind(vehicleRoot, config)` and then `update(clockSeconds, deltaSeconds)`. The root should provide a Three.js-compatible position and rotation. The configuration supplies a motion class, a shape in local coordinates, departures and optional stop times and node names.

## Provenance and scope

The source module was extracted from my own Virtual City prototype and
published here by me under the MIT license. Virtual City is my personal
project. I am the sole author and copyright holder and created it on my
own time using my own equipment. No employer, client or third party holds
rights to the code. The example uses synthetic coordinates. The original
city geometry, OSM extracts, GTFS feeds, 3D models and my own server
deployment files are excluded. The geodata carries its own license terms,
and the deployment files contain infrastructure configuration and host
details. This extraction does not implement a full traffic simulation,
pedestrian decision engine or deterministic rewind.
