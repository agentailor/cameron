import {
  findStartupProblems,
  formatStartupProblems,
  mustCheckStartup,
} from "./lib/config/startupCheck";
import { tracingEnabled } from "./lib/tracing/config";
import { findSignInProblems, signInMode } from "./lib/auth/config";

/** Exits before anything starts if production is misconfigured. See docs/DEPLOYING.md. */
export function refuseMisconfiguredProduction() {
  if (!mustCheckStartup(process.env)) return;
  const problems = findStartupProblems(process.env);
  if (problems.length === 0) return;
  console.error(formatStartupProblems(problems));
  process.exit(1);
}

/** One line at startup saying who can use this server. See docs/SIGN_IN.md. */
export function announceSignIn() {
  const mode = signInMode(process.env);
  if (mode === "local") {
    console.warn(
      "[sign-in] Off: development with no CAMERON_OIDC_* settings, so only this machine can use " +
        "Cameron. To require sign-in, set them (docs/SIGN_IN.md).",
    );
  } else if (mode === "misconfigured") {
    const variables = findSignInProblems(process.env).map((p) => p.variable);
    console.error(
      `[sign-in] Not set up (${variables.join(", ")}): nobody can sign in. See docs/SIGN_IN.md.`,
    );
  }
}

export async function startTracing() {
  if (!tracingEnabled()) return;

  const { NodeSDK } = await import("@opentelemetry/sdk-node");
  const { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-proto");

  // Endpoint and headers come from the standard OTEL_EXPORTER_OTLP_* variables.
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME ?? "cameron",
    traceExporter: new OTLPTraceExporter(),
  });
  sdk.start();
  process.once("SIGTERM", () => void sdk.shutdown());
}

/** The scheduled-task loop. Tasks are off until the owner enables one, so this runs nothing by default. */
export async function startTasks() {
  const { STOP_GRACE_MS, startScheduler, stopScheduler } = await import("./lib/tasks/scheduler");
  startScheduler();

  // Next exits on SIGTERM by itself unless told not to; the Docker image sets this so runs get a
  // grace period and stop cleanly. See docs/TASKS.md. Email runs stop the same way, in parallel.
  if (process.env.NEXT_MANUAL_SIG_HANDLE === "true") {
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      process.once(signal, () => {
        const stopEmail = import("./lib/channels/inbox").then(async ({ stopInbox }) => {
          const { stopNotifier } = await import("./lib/channels/notifier");
          stopNotifier();
          await stopInbox(STOP_GRACE_MS);
        });
        Promise.allSettled([stopScheduler(), stopEmail])
          .then((results) => {
            for (const r of results) {
              if (r.status === "rejected") console.error("[shutdown] Stopping failed:", r.reason);
            }
          })
          .finally(() => process.exit(0));
      });
    }
  }
}

/** The email outbox and inbox. Email is off until the owner turns it on, so neither does anything by default. */
export async function startChannels() {
  const { startNotifier } = await import("./lib/channels/notifier");
  const { failInterruptedChannelRuns } = await import("./lib/repositories/taskRepository");
  // A channel run runs in this process; one still running at startup lost it (the scheduler
  // recovers task runs only). Not awaited: `register()` holds every request until it returns, so
  // a database that is slow to answer must not keep the server (and /api/health) from serving.
  // `before` is fixed now, so a run started meanwhile is never failed by it.
  failInterruptedChannelRuns(
    new Date(),
    "Interrupted: Cameron restarted while this run was working.",
  )
    .then((failed) => {
      if (failed > 0) console.warn(`[channels] Marked ${failed} interrupted email run(s) failed.`);
    })
    .catch((error) => console.error("[channels] Failing interrupted runs failed:", error));
  startNotifier();
  const { startInbox } = await import("./lib/channels/inbox");
  startInbox();
}
