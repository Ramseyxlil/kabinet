import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AccountInfo } from "@azure/msal-browser";
import App from "./App";
import { initAuth, signIn } from "./auth";
import "./admin.css";
import { Button } from "./components/ui/button";
import { Doodle, Failed, Loading } from "./ui";

function Root() {
  const [state, setState] = useState<{ loading: boolean; account: AccountInfo | null; error?: string }>({ loading: true, account: null });
  useEffect(() => {
    initAuth()
      .then((account) => setState({ loading: false, account }))
      .catch((e: Error) => setState({ loading: false, account: null, error: e.message }));
  }, []);
  if (state.loading)
    return (
      <div className="mx-auto max-w-[1120px] px-4 py-20">
        <Loading />
      </div>
    );
  if (!state.account)
    return (
      <main className="grid min-h-screen place-items-center px-4">
        <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-8 text-center shadow-sm">
          <div className="mb-3 flex justify-center"><Doodle kind="pill" size={40} /></div>
          <h1 className="mb-1 text-xl font-semibold">Kabinet Mission control</h1>
          <p className="mb-6 text-sm text-muted">Sign in with the Microsoft account that owns this deployment.</p>
          {state.error && <div className="mb-4 text-left"><Failed error={state.error} /></div>}
          <Button size="lg" className="w-full" onClick={() => signIn()}>Sign in with Microsoft</Button>
        </div>
      </main>
    );
  return <App name={state.account.name ?? state.account.username} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
