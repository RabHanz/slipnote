import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

// This instance is a private tool, so the root goes straight to work: the
// dashboard when signed in, the sign-in page otherwise.
export default async function Home() {
  const session = await auth();
  redirect(session?.user ? "/dashboard" : "/login");
}
