import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AccountInfo } from "@azure/msal-browser";
import App from "./App";
import { initAuth, signIn } from "./auth";
import "./admin.css";

function Root() {
  const [state, setState] = useState<{ loading: boolean; account: AccountInfo | null; error?: string }>({ loading: true, account: null });
  useEffect(() => {
    initAuth()
      .then((account) => setState({ loading: false, account }))
      .catch((e: Error) => setState({ loading: false, account: null, error: e.message }));
  }, []);
  if (state.loading) return <p className="center muted">Loading…</p>;
  if (!state.account)
    return (
      <div className="center">
        <h1>Kabinet admin</h1>
        <p className="muted">Sign in with the Microsoft account that owns this deployment.</p>
        {state.error && <p className="err">{state.error}</p>}
        <button className="primary big" onClick={() => signIn()}>Sign in with Microsoft</button>
      </div>
    );
  return <App name={state.account.name ?? state.account.username} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
