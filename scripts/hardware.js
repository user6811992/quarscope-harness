#!/usr/bin/env node
// scripts/hardware.js
// Show detected GPUs, llama.cpp devices, the selected profile and recommendation.
const hw = require('../src/hardware');
const profile = require('../src/hardware_profile');
const h = hw.detect();
console.log(JSON.stringify({
  hardware: h,
  devices: hw.listDevices(),
  profile: profile.detect(),
  recommend: hw.recommend(h),
}, null, 2));
