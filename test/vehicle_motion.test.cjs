const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const context = { window: {} };
vm.runInNewContext(fs.readFileSync("src/vehicle_path_motion_v1.js", "utf8"), context);
const { Polyline, bind } = context.window.TallinnVehicleMotionV1;
const path = new Polyline([[0,0,0],[100,0,0],[100,0,100]]);
assert.equal(path.length, 200);
assert.equal(path.sample(150).position.z, 50);
assert.throws(() => new Polyline([[0,0,0]]));
const root = { visible: true, position: { set(x,y,z) { Object.assign(this,{x,y,z}); } }, rotation: {y:0} };
const motion = bind(root, {
  motionClass: "TRANSIT_PATH", shape: [[0,0,0],[100,0,0]],
  departures: [0], stopTimes: [
    {distance:0,arrivalSec:0,departureSec:2},
    {distance:100,arrivalSec:12,departureSec:14}
  ]
});
assert.equal(motion.update(1,1).dwelling, true);
assert.equal(motion.update(7,6).distance, 50);
assert.equal(root.position.x, 50);
assert.equal(motion.update(20,1).active, false);
assert.equal(root.visible, false);
console.log("Vehicle motion tests passed");
