// Browser bundle for the UI harness (scripts/ui-harness.mjs): the fake canvas, then the plugin's real main thread on it.
export { Node, fakeFigma } from "../helpers/fakeFigma";
export const main = () => import("../../src/main");
