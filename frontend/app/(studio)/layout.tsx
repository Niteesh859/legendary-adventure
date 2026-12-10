import { Suspense } from "react";
import Studio from "@/components/Studio";

// Every route of the app is drawn by <Studio>, which stays mounted while the URL changes. Pages keep their state
// (an unsaved script, a running job, a playing clip) when you move between them, as in the original app.
export default function StudioLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense>
      <Studio />
      {children}
    </Suspense>
  );
}
