/* `npm run demo` on any system (Windows included): the invented account on
   port 8090, data in ./data-demo. */
process.env.DEMO = "1";
process.env.DATA_DIR ||= "./data-demo";
process.env.PORT ||= "8090";
await import("./index.js");
