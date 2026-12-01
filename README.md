# EverTrail · Long-range forest simulator

[![Open the interactive forest expedition. Preview recorded in the browser.](forest-expedition-preview.gif)](https://yansongw.github.io/evertrail-visualization/)

**[Drive the long route](https://yansongw.github.io/evertrail-visualization/)** · [Generate another map](https://yansongw.github.io/evertrail-visualization/?terrain=expedition&generator=1) · [Original seeded forest](https://yansongw.github.io/evertrail-visualization/?terrain=seeded&seed=林区-001&size=giant) · [Curb-free pedestrian crossing](https://yansongw.github.io/evertrail-visualization/?terrain=campsite) · [Surveyed elevation tiles](https://yansongw.github.io/evertrail-visualization/?terrain=woraksan)

The default map spans 8.192 × 8.192 km. Press **启动浏览器演示** to set off. Switch between the vehicle view, the full operator map and the map observed by the vehicle. Route length and actual distance driven are shown separately. Starting in another section starts a new trip at zero. Change the seed or choose a map edge of 1.024, 3.072 or 8.192 km to generate another landscape.

The campsite pavement, flush gravel shoulders and camping furniture take their visual cues from field footage. The long routes, gradients and station coordinates are generated. The separate 64 × 64 m campsite scenario lets you introduce a crossing pedestrian, watch the model brake and observe the same delivery restart. Its two road widths come from simulation experiments.

The browser uses one idealized front-mounted 180° LiDAR model, a known starting pose and simplified vehicle dynamics. End-to-end field delivery on the designated curb-free path with front stereo, a LiDAR and an IMU requires independent verification. The [separate 40-second Isaac recording](https://yansongw.github.io/evertrail-visualization/replay.html) documents an earlier local goal with the former roof-mounted scanner. The runtime file hashes and recording frame index are in [release.json](release.json).

[Download a recorded full-vehicle ROS 2 run with IMU, point clouds and paired stereo frames](https://yansongw.github.io/evertrail-visualization/runs.html). Each browser run can be downloaded via **本机运行包** in the browser that ran it.
