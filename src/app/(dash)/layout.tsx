import { redirect } from "next/navigation";
import { Shell } from "@/components/Shell";
import { isAuthed } from "@/lib/auth";

export default async function DashLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAuthed())) redirect("/login");
  return <Shell>{children}</Shell>;
}
