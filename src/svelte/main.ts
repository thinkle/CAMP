import "./app.css";
import App from "./App.svelte";

const start = () =>
  new App({
    target: document.getElementById("app"),
  });

// The mock API (and the local student-data dump it reads) must never be bundled
// into production: load it only in the dev server, where Vite drops this branch
// from the build entirely.
let app: Promise<App>;
if (import.meta.env.DEV) {
  app = Promise.all([
    import("./mock/mockApi"),
    import("google-apps-script-run-ts-mocks"),
  ]).then(([mockApi, { GoogleMock }]) => {
    globalThis.google = new GoogleMock(mockApi);
    return start();
  });
} else {
  app = Promise.resolve(start());
}

export default app;
