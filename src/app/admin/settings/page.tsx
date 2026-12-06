import { redirect } from "next/navigation";

export default async function SettingsPage() {
  // The annotators page checks the admin itself; checking here too would only add a query.
  redirect("/admin/annotators");
}
