/* Tallinn Twin vehicle transit motion v1
 * Motion classes: TRANSIT_PATH (bus/trolleybus) and RAIL_PATH (tram).
 * Coordinates are Three.js world coordinates: X east, Y up, Z south.
 * Vehicle model local forward axis is +Z; all pivots must be authored accordingly.
 * No THREE import required: use the math and node APIs supplied by the scene graph.
 */
(function (global) {
  "use strict";

  const DAY = 86400;
  const mod = (n, m) => ((n % m) + m) % m;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  class Polyline {
    constructor(points) {
      if (!Array.isArray(points) || points.length < 2) throw new Error("route needs at least two points");
      this.points = points.map(p => ({ x: +p[0], y: +(p[1] || 0), z: +p[2] }));
      this.cumulative = [0];
      for (let i = 1; i < this.points.length; i++) {
        const a = this.points[i - 1], b = this.points[i];
        this.cumulative.push(this.cumulative[i - 1] + Math.hypot(b.x-a.x, b.y-a.y, b.z-a.z));
      }
      this.length = this.cumulative[this.cumulative.length - 1];
      if (!(this.length > 0)) throw new Error("route has zero length");
    }
    sample(distance) {
      const d = clamp(distance, 0, this.length);
      let i = 1;
      while (i < this.cumulative.length - 1 && this.cumulative[i] < d) i++;
      const a = this.points[i - 1], b = this.points[i];
      const span = this.cumulative[i] - this.cumulative[i - 1];
      const t = span ? (d - this.cumulative[i - 1]) / span : 0;
      const dx = b.x-a.x, dy = b.y-a.y, dz = b.z-a.z;
      const mag = Math.hypot(dx, dy, dz) || 1;
      return {
        position: { x: a.x+dx*t, y: a.y+dy*t, z: a.z+dz*t },
        tangent: { x: dx/mag, y: dy/mag, z: dz/mag }
      };
    }
  }

  function findNode(root, name) {
    let found = null;
    if (root && root.traverse) root.traverse(n => { if (!found && n.name === name) found = n; });
    return found;
  }

  function writeRotation(node, axis, value) {
    if (!node || !node.rotation) return;
    node.rotation[axis] = value;
  }

  class TransitPathMotion {
    constructor(vehicleRoot, config) {
      this.root = vehicleRoot;
      this.config = config || {};
      this.motionClass = this.config.motionClass;
      if (this.motionClass !== "TRANSIT_PATH" && this.motionClass !== "RAIL_PATH")
        throw new Error("motionClass must be TRANSIT_PATH or RAIL_PATH");
      this.path = new Polyline(this.config.shape);
      this.speedMps = Math.max(0.1, +(this.config.speedMps || 8));
      this.daySeconds = +(this.config.daySeconds || DAY);
      this.serviceStartSec = +(this.config.serviceStartSec || 0);
      this.departures = (this.config.departures || [0]).map(Number).sort((a,b)=>a-b);
      this.stopTimes = (this.config.stopTimes || [
        { distance: 0, arrivalSec: 0, departureSec: 0 },
        { distance: this.path.length, arrivalSec: this.path.length/this.speedMps, departureSec: this.path.length/this.speedMps }
      ]).map(s => ({
        distance: clamp(+s.distance, 0, this.path.length),
        arrivalSec: +s.arrivalSec,
        departureSec: +s.departureSec
      }));
      this.doorAnimSec = Math.max(0.1, +(this.config.doorAnimSec || 1.2));
      this.wheelRadius = Math.max(0.05, +(this.config.wheelRadius || 0.42));
      this.wheelNodes = (this.config.wheelNodes || []).map(n => typeof n === "string" ? findNode(vehicleRoot, n) : n).filter(Boolean);
      // Articulated RAIL_PATH support (name-agnostic; activates only if configured).
      this.bogies = (this.config.bogies || []).map(b => {
        const node = typeof b.node === "string" ? findNode(vehicleRoot, b.node) : b.node;
        return node ? { node, offset: +(b.offset || 0), base: (node.rotation ? node.rotation.y : 0) } : null;
      }).filter(Boolean);
      const art = this.config.articulation;
      this.artic = null;
      if (art) {
        const pn = art.pivot || art.node;
        const node = typeof pn === "string" ? findNode(vehicleRoot, pn) : pn;
        if (node) this.artic = { node, rearOffset: +(art.rearOffset || 0), gain: art.gain === undefined ? 1 : +art.gain, base: (node.rotation ? node.rotation.y : 0) };
      }
      this.doorNodes = (this.config.doors || []).map(d => {
        const node = typeof d.node === "string" ? findNode(vehicleRoot, d.node) : d.node;
        if (!node) return null;
        const type = d.type === "slide" ? "slide" : "hinge";
        const axis = d.axis || "y";
        const base = type === "slide" ? (node.position ? node.position[axis] : 0) : (node.rotation ? node.rotation[axis] : 0);
        return { node, type, axis,
          side: d.side === undefined ? 1 : +d.side,
          openAngle: d.openAngle === undefined ? 1.0 : +d.openAngle,
          travel: d.travel === undefined ? 0.29 : +d.travel,
          base, stopIndex: d.stopIndex === undefined ? null : +d.stopIndex };
      }).filter(Boolean);
      this.lastDistance = null;
      this.distance = 0;
      this._active = false;
    }

    _tripAt(clockSeconds) {
      const local = mod(clockSeconds - this.serviceStartSec, this.daySeconds);
      let departure = null;
      for (const d of this.departures) if (d <= local) departure = d;
      if (departure === null) return null;
      const t = local - departure;
      const end = this.stopTimes[this.stopTimes.length - 1].departureSec;
      if (t > end) return null;
      return { t, departure };
    }

    _stateAtTripTime(t) {
      const stops = this.stopTimes;
      if (t <= stops[0].departureSec) return { distance: stops[0].distance, dwell: t >= stops[0].arrivalSec, stopIndex: 0, dwellT: 0 };
      for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i], b = stops[i + 1];
        if (t <= a.departureSec) return { distance: a.distance, dwell: true, stopIndex: i, dwellT: t - a.arrivalSec, dwellDuration: a.departureSec-a.arrivalSec };
        if (t < b.arrivalSec) {
          const span = Math.max(0.001, b.arrivalSec-a.departureSec);
          const u = clamp((t-a.departureSec)/span, 0, 1);
          return { distance: a.distance+(b.distance-a.distance)*u, dwell: false, stopIndex: i, travelT: u };
        }
        if (t <= b.departureSec) return { distance: b.distance, dwell: true, stopIndex: i+1, dwellT: t-b.arrivalSec, dwellDuration: b.departureSec-b.arrivalSec };
      }
      const last = stops[stops.length - 1];
      return { distance: last.distance, dwell: false, stopIndex: stops.length-1 };
    }

    _doors(state, tripT) {
      for (const d of this.doorNodes) {
        const stop = d.stopIndex === null ? state.stopIndex : d.stopIndex;
        const s = this.stopTimes[stop];
        let open = 0;
        if (s && tripT >= s.arrivalSec && tripT <= s.departureSec && s.departureSec > s.arrivalSec) {
          const inT = smooth((tripT-s.arrivalSec)/this.doorAnimSec);
          const outT = smooth((s.departureSec-tripT)/this.doorAnimSec);
          open = Math.min(inT, outT);
        }
        if (d.type === "slide") { if (d.node.position) d.node.position[d.axis] = d.base + d.side*d.travel*open; }
        else writeRotation(d.node, d.axis, d.base + d.side*d.openAngle*open);
      }
    }

    update(clockSeconds, deltaSeconds) {
      const trip = this._tripAt(+clockSeconds);
      if (!trip) {
        this.root.visible = false;
        this.doorNodes.forEach(d => { if (d.type === "slide") { if (d.node.position) d.node.position[d.axis] = d.base; } else writeRotation(d.node, d.axis, d.base); });
        this._active = false;
        this.lastDistance = null;
        return { active: false, distance: this.distance, motionClass: this.motionClass };
      }
      this.root.visible = true;
      const state = this._stateAtTripTime(trip.t);
      const sample = this.path.sample(state.distance);
      this.root.position.set(sample.position.x, sample.position.y, sample.position.z);
      // Model forward is local +Z; yaw aligns that axis to the route tangent.
      this.root.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);
      const ds = this.lastDistance === null ? 0 : state.distance-this.lastDistance;
      const spin = ds/this.wheelRadius;
      for (const wheel of this.wheelNodes) wheel.rotation.x += spin;
      // Bogies swivel to the local rail tangent; articulation pivot bends the trailing section.
      for (const b of this.bogies) {
        const bs = this.path.sample(state.distance - b.offset);
        b.node.rotation.y = Math.atan2(bs.tangent.x, bs.tangent.z) - this.root.rotation.y + b.base;
      }
      if (this.artic) {
        const as = this.path.sample(state.distance - this.artic.rearOffset);
        this.artic.node.rotation.y = (Math.atan2(as.tangent.x, as.tangent.z) - this.root.rotation.y) * this.artic.gain + this.artic.base;
      }
      this.lastDistance = state.distance;
      this.distance = state.distance;
      this._doors(state, trip.t);
      this._active = true;
      return {
        active: true, motionClass: this.motionClass, distance: state.distance,
        routeLength: this.path.length, stopIndex: state.stopIndex,
        dwelling: !!state.dwell, speedMps: deltaSeconds > 0 ? Math.max(0, ds/deltaSeconds) : 0
      };
    }
  }

  global.TallinnVehicleMotionV1 = {
    Polyline,
    TransitPathMotion,
    bind: (vehicleRoot, config) => new TransitPathMotion(vehicleRoot, config)
  };
})(window);