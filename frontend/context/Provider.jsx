"use client";
import { AuthProvider } from "./Authcontext";
import { BillingProvider } from "./BillingContext";
import { ToastProvider } from "@/components/ui/Toast";

export default function Providers({ children }) {
  return (
    <AuthProvider>
      <BillingProvider>
        <ToastProvider>{children}</ToastProvider>
      </BillingProvider>
    </AuthProvider>
  );
}
