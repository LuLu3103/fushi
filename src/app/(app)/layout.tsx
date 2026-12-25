import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import { createClient } from "@/lib/supabase/server";
import { readyPublicSupabaseEnv } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  if (!readyPublicSupabaseEnv()) redirect("/login?setup=1");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  return <AppShell userEmail={user.email || "个人学习者"}>{children}</AppShell>;
}
