// Hardcoded map: Better Stack resource ID -> the real City Metro thing it watches.
//
// Open https://maintenance.citymetro.xyz/resources?key=YOUR_KEY to see every Better Stack
// monitor and status page resource with its ID. Copy each ID here and give it a City Metro name.
// Rows you haven't mapped show "Not mapped yet" in that table.
//
// The key is the Better Stack ID as a string. Monitors and status page resources have
// different ID spaces, so list both if you use both.
//
//   "1234567": { name: "Trip Planner", host: "trip-planner.citymetro.xyz" },

export const RESOURCES = {
  // "0000000": { name: "City Metro Transit website", host: "citymetro.xyz" },
  // "0000001": { name: "Trip Planner", host: "trip-planner.citymetro.xyz" },
  // "0000002": { name: "Service Alerts", host: "alerts.citymetro.xyz" },
  // "0000003": { name: "MyBrickPass", host: "mybrickpass.citymetro.xyz" },
  // "0000004": { name: "System Map", host: "map.citymetro.xyz" },
};
