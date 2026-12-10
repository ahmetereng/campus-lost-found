import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initAnalytics } from "./analytics";
import { initAuth } from "./auth";
import App from "./App";
import "./index.css";

initAnalytics();

const root = createRoot(document.getElementById("root")!);

initAuth()
  .then((account) =>
    root.render(
      <StrictMode>
        <App account={account} />
      </StrictMode>,
    ),
  )
  .catch((err) => {
    console.error(err);
    root.render(<p className="error center">Sign-in failed: {String(err?.message ?? err)}</p>);
  });
