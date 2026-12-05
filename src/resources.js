// Hardcoded map: Better Stack status page resource ID -> the real City Metro thing it watches.
//
// Open https://maintenance.citymetro.xyz/resources?key=YOUR_KEY to see every Better Stack
// monitor and status page resource with its ID. Rows not listed here show "Not mapped yet".
//
// Only status page resources are mapped. Monitors and third-party services (Cloudflare,
// Docker, GitHub, Google Cloud) are left out on purpose.

export const RESOURCES = {
  "9034816": { name: "City Metro Transit website", host: "citymetro.xyz" },
  "9034894": { name: "Service Alerts", host: "alerts.citymetro.xyz" },
  "9034895": { name: "City Metro Single Sign-On", host: "auth.citymetro.xyz" },
  "9034896": { name: "Trip Planner", host: "trip-planner.citymetro.xyz" },
  "9034897": { name: "Transit Police", host: "police.citymetro.xyz" },
  "9034898": { name: "Transit Museum", host: "museum.citymetro.xyz" },
  "9034899": { name: "System Map", host: "map.citymetro.xyz" },
  "9038353": { name: "Mobile App", host: "mobile.citymetro.xyz" },
};
