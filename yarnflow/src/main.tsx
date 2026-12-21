import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/dm-sans";
import LiveApp from "./LiveApp";
// The portals load their code only on #/supplier and #/buyer; their CSS stays here, in its old place (vite-screen-styles.ts).
import "./SupplierPortal?styles";
import "./BuyerPortal?styles";
import { lazyScreen } from './shared/lazy-screen';
import { ScreenBoundary } from './shared/render-boundary';
import { useEffect, useState } from 'react';
import { LanguageProvider } from "./shared/i18n";
import "./yarnflow.css";
import "./warm-home.css";
import "./warm-pages.css";
import "./polish.css";
import "./desktop.css";
import { applyStoredTheme } from "./AppSettings";
// The supplier and buyer portals (#/supplier, #/buyer) are separate apps for outside users: load their code only there.
const SupplierPortal = lazyScreen(() => import("./SupplierPortal"));
const BuyerPortal = lazyScreen(() => import("./BuyerPortal"));
applyStoredTheme();
// crypto.randomUUID exists only on HTTPS and localhost; phones testing over the LAN use plain
// HTTP. getRandomValues works everywhere, so build the same random v4 UUID from it.
if (typeof crypto.randomUUID !== "function")
  crypto.randomUUID = () =>
    "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
      (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16),
    ) as ReturnType<Crypto["randomUUID"]>;
// '#/buyer' or '#/buyer/…' opens the external buyer portal; the staff '#/buyers' section must stay in the staff app.
const portalRoute = () => location.hash.startsWith('#/supplier') ? 'supplier' : /^#\/buyer(\/|$)/.test(location.hash) ? 'buyer' : 'staff';
function Application() {
  const [route, setRoute] = useState(portalRoute);
  useEffect(() => { const update = () => { setRoute(portalRoute()); }; addEventListener('hashchange', update); return () => removeEventListener('hashchange', update); }, []);
  // Last resort: if a whole app (its bars included) throws while drawing, it says so instead of a blank page. Pages
  // inside the staff app have their own boundary under the top bar (LiveApp), so this one is rarely reached.
  return <ScreenBoundary resetKey={route} home={route === 'staff' ? '#/dashboard' : `#/${route}`} name={`${route} app`}>
    {route === 'supplier' ? <SupplierPortal /> : route === 'buyer' ? <BuyerPortal /> : <LiveApp />}
  </ScreenBoundary>;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider><Application /></LanguageProvider>
  </React.StrictMode>,
);
if ("serviceWorker" in navigator && import.meta.env.PROD)
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js").catch(() => {}),
  );
