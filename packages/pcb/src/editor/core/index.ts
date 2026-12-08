/**
 * The editor core without UI: board document, edits with author and history, factory limits, live
 * checks, the walkaround router, pour refill and board options. Runs in the browser, in web workers
 * and in Node.
 */
export { EditorCore, type ApplyResult, type Author, type CoreEvent, type CoreServices, type EditOp, type EditorCoreOptions, type NetRules, type PadRef, type Version } from "./editor";
export { LiveChecker, neededGap, type LiveViolation } from "./live-checks";
export { Router, bend, type RoutePoint, type RouteRequest, type RouteResult } from "./router";
export { refillPours, poursOfZone, type RefillRequest, type RefillResult } from "./refill";
export { changeOptions, FINISH_LABELS, lookFromOptions, optionChoices, resolveOptions, silkFor, withResolvedLook, type OptionChoices } from "./options";
export * from "./shapes";
