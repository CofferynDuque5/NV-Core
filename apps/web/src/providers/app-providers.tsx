
import * as React from "react";
import { Toaster } from "sonner";

import { TooltipProvider } from "@/components/ui/tooltip";
import { initServices } from "@/services/configure-services";
import { QueryProvider } from "./query-provider";
import { ConfirmProvider } from "./confirm-provider";
import { ThemeProvider } from "./theme-provider";

// Point the service registry at the backend when VITE_API_URL is set;
// otherwise the app keeps using the empty adapters (skeletons / empty states).
initServices();

/**
 * Pop-ups: on a phone they drop from the top (the bottom has the menu and the
 * reply box); on a computer they stay bottom-right. At most 3 at once.
 */
function ResponsiveToaster() {
  const [phone, setPhone] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia?.("(max-width: 639px)").matches,
  );
  React.useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 639px)");
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return (
    <Toaster
      position={phone ? "top-center" : "bottom-right"}
      theme="system"
      richColors
      closeButton
      visibleToasts={3}
      offset={phone ? 12 : 24}
      toastOptions={{ className: "nv-toast" }}
    />
  );
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <QueryProvider>
        <TooltipProvider delayDuration={200}>
          <ConfirmProvider>{children}</ConfirmProvider>
        </TooltipProvider>
        <ResponsiveToaster />
      </QueryProvider>
    </ThemeProvider>
  );
}
