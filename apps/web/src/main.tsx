import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";

import "./index.css";
import App from "./App.tsx";
import { FeedbackProvider } from "./components/feedback/FeedbackProvider";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FeedbackProvider>
      <App />
    </FeedbackProvider>

    <Toaster
      position="top-right"
      duration={3500}
      visibleToasts={4}
      closeButton
      theme="light"
      toastOptions={{
        classNames: {
          toast: "border border-slate-200 shadow-lg rounded-xl font-sans",
          title: "text-sm font-semibold text-[#071B2B]",
          description: "text-xs text-slate-500",
          success: "border-l-4 border-l-[#167D8D]",
          error: "border-l-4 border-l-red-500",
        },
      }}
    />
  </StrictMode>,
);
