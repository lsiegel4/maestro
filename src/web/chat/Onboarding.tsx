// First-run screens: waiting for the local server, and connecting Claude Code.

import { Fragment, useEffect, useState } from "react";
import type { ProviderStatus } from "../../shared/protocol";
import { connection } from "../lib/socket";
import { refreshProviders, signIn } from "../store/actions";
import { useStore } from "../store/store";
import { CheckIcon, CopyIcon } from "./icons";

export function Connecting() {
  const everOpen = useStore((s) => s.conn.everOpen);
  const attempts = useStore((s) => s.conn.attempts);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    // Avoid flashing a loading screen on a fast local connection.
    const t = setTimeout(() => setVisible(true), 400);
    return () => clearTimeout(t);
  }, []);
  if (!visible) return <div className="screen" aria-busy="true" />;

  const failing = !everOpen && attempts >= 3;
  return (
    <main className="screen">
      <div className="screen-inner">
        <span className="wordmark">Maestro</span>
        {failing ? (
          <>
            <h1 className="screen-title">Can't reach Maestro</h1>
            <p className="screen-lead">
              The page is open, but Maestro itself isn't answering. Check that it's still running in your terminal. This page
              connects on its own as soon as it is.
            </p>
            <button type="button" className="button" onClick={() => connection.retryNow()}>
              Try now
            </button>
          </>
        ) : (
          <p className="screen-lead" role="status">
            Connecting…
          </p>
        )}
      </div>
    </main>
  );
}

/** Split the server's `problem` text into lines of prose and `backticked` commands. */
export function parseProblem(problem: string): { parts: { text: string; code: boolean }[] }[] {
  return problem
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      // "$ cmd" lines are commands too.
      if (line.startsWith("$ ")) return { parts: [{ text: line.slice(2), code: true }] };
      const parts = line.split(/`([^`]+)`/).map((text, i) => ({ text, code: i % 2 === 1 }));
      return { parts: parts.filter((p) => p.text !== "") };
    });
}

function fallbackProblem(p: ProviderStatus): string {
  if (!p.installed) return "Install Claude Code: run `curl -fsSL https://claude.ai/install.sh | bash` in a terminal, then log in with `claude auth login`.";
  return "Sign in: run `claude auth login` in a terminal.";
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="command">
      <code>{command}</code>
      <button
        type="button"
        className="icon-button tiny"
        aria-label={copied ? "Copied" : `Copy ${command}`}
        onClick={() => {
          navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </span>
  );
}

/** Installed but signed out: one button runs Claude Code's own sign-in in the browser. */
function SignIn({ provider }: { provider: ProviderStatus }) {
  const checking = useStore((s) => s.checkingProviders);
  const lines = parseProblem(provider.problem?.trim() || "Or sign in from a terminal: run `claude auth login`, then press Check again.");
  return (
    <main className="screen">
      <div className="screen-inner">
        <span className="wordmark">Maestro</span>
        <h1 className="screen-title">Sign in with Claude</h1>
        <p className="screen-lead">Maestro teaches through your own Claude plan, so there's no separate account or API key.</p>
        {provider.signingIn ? (
          <>
            <p className="screen-status" role="status">
              Finish signing in on the Claude page in your browser. This screen moves on by itself.
            </p>
            {provider.signInUrl && (
              <p className="screen-hint">
                No page opened?{" "}
                <a href={provider.signInUrl} target="_blank" rel="noreferrer">
                  Open the Claude sign-in page
                </a>
              </p>
            )}
          </>
        ) : (
          <>
            <div className="screen-actions">
              <button type="button" className="button primary" onClick={signIn}>
                Sign in with Claude
              </button>
              <span className="screen-hint">Opens Claude's sign-in page in your browser.</span>
            </div>
            <ol className="steps">
              {lines.map((line, i) => (
                <li key={i}>
                  {line.parts.map((p, j) => (
                    <Fragment key={j}>{p.code ? <CopyCommand command={p.text} /> : p.text}</Fragment>
                  ))}
                </li>
              ))}
            </ol>
            <div className="screen-actions">
              <button type="button" className="button" onClick={refreshProviders} disabled={checking}>
                {checking ? "Checking…" : "Check again"}
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export function Onboarding({ provider }: { provider: ProviderStatus | undefined }) {
  const checking = useStore((s) => s.checkingProviders);
  if (provider?.installed && !provider.loggedIn) return <SignIn provider={provider} />;
  const lines = parseProblem(provider?.problem?.trim() || (provider ? fallbackProblem(provider) : "Claude Code wasn't found on this computer."));
  const status = !provider?.installed
    ? "Claude Code isn't installed on this computer yet."
    : `Claude Code${provider.version ? ` ${provider.version}` : ""} is installed but not logged in.`;

  return (
    <main className="screen">
      <div className="screen-inner">
        <span className="wordmark">Maestro</span>
        <h1 className="screen-title">Connect Claude Code</h1>
        <p className="screen-lead">Maestro teaches through your own Claude Code login, so there's no separate account or API key.</p>
        <p className="screen-status">{status}</p>
        <ol className="steps">
          {lines.map((line, i) => (
            <li key={i}>
              {line.parts.map((p, j) => (
                <Fragment key={j}>{p.code ? <CopyCommand command={p.text} /> : p.text}</Fragment>
              ))}
            </li>
          ))}
        </ol>
        <div className="screen-actions">
          <button type="button" className="button primary" onClick={refreshProviders} disabled={checking}>
            {checking ? "Checking…" : "Check again"}
          </button>
          <span className="screen-hint" role="status">
            {checking ? "" : "Done? Check again and you're in."}
          </span>
        </div>
      </div>
    </main>
  );
}
