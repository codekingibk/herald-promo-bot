import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in — Herald" };

export default async function LoginPage() {
  if (await isAuthed()) redirect("/");
  return <LoginForm configured={Boolean(process.env.DASHBOARD_PASSWORD)} />;
}
