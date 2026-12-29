// ZYD Crossfire - built-in ammo and reload time of every test gun.
// mag = rounds in one magazine, reload = seconds,
// reserve = spare rounds the gun carries with it.
const gun = (type, mag, reload, reserve) => ({ type, mag, reload, reserve });

export const AMMO = {
  "zyd:pistol": gun("pistol", 12, 1.8, 48),
  "zyd:burst_pistol": gun("pistol", 18, 1.8, 72),
  "zyd:auto_pistol": gun("pistol", 20, 2, 80),
  "zyd:heavy_pistol": gun("pistol", 7, 2.2, 28),
  "zyd:rifle": gun("rifle", 30, 2.5, 120),
  "zyd:burst_rifle": gun("rifle", 30, 2.5, 120),
  "zyd:scoped_rifle": gun("rifle", 30, 2.5, 90),
  "zyd:marksman_rifle": gun("rifle", 10, 2.8, 30),
  "zyd:sniper": gun("sniper", 5, 3.5, 15),
  "zyd:shotgun": gun("shotgun", 8, 3, 32),
  "zyd:auto_shotgun": gun("shotgun", 8, 3, 32),
  "zyd:slug_shotgun": gun("shotgun", 6, 3, 18),
  "zyd:machine_gun": gun("machine_gun", 100, 5, 200),
  "zyd:smg": gun("smg", 30, 2, 150),
};

export const ammoItem = (type) => `zyd:ammo_${type}`;
