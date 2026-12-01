# EverTrail interactive navigation

[Open the public browser simulator](https://yansongw.github.io/evertrail-visualization/) · [Play the recorded Isaac Sim run](https://yansongw.github.io/evertrail-visualization/replay.html)

Choose A and B on the map or enter a Chinese landmark or displacement command, then start the run. The browser computes each motion and builds an observed grid from one idealized front-mounted 180° LiDAR. Its front-panel marker and mounting coordinates are illustrative pending a vehicle survey. The rear half-plane is unobserved by each scan. The map shows the simulated trajectory and its pose estimate. The model starts from a known pose, uses a simplified footprint and can stop on an obstacle. The separate 40-second Isaac recording used the earlier roof-mounted omnidirectional configuration. Its local-goal result applies to that historical setup.

EverTrail’s vehicle milestone is curb-free campsite delivery using one forward LiDAR, an IMU and front stereo. The whole Ranger must stay on the designated paved path, stop for a pedestrian and autonomously resume the same goal after confirming clearance. This browser model illustrates local planning. Validation of stereo perception, vehicle braking, pedestrian clearance and delivery requires full-vehicle trials.
